package com.anythingllm.widgets.surface

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.LocalAppWidgetOptions
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.appWidgetBackground
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import com.anythingllm.R
import com.anythingllm.widgets.WidgetSize
import com.anythingllm.widgets.runtime.WidgetRunner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs

/**
 * The one home screen widget. Every pinned copy, whichever widget it shows and whichever size
 * receiver placed it ([DynamicWidgetProviders]), is an instance of this; the `widget_instances` row
 * for its appWidgetId says which widget and holds the tree.
 */
class DynamicWidget : GlanceAppWidget() {
    override val sizeMode: SizeMode = SizeMode.Exact

    // Everything lives in widgets.db; no per-copy Glance DataStore file.
    override val stateDefinition = null

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val appWidgetId = GlanceAppWidgetManager(context).getAppWidgetId(id)
        val initial = withContext(Dispatchers.IO) { WidgetSnapshot.load(context, appWidgetId) }
        provideContent {
            val tick by WidgetDrawSignal.ticks.collectAsState()
            val snapshot by produceState(initial, tick) {
                value = withContext(Dispatchers.IO) { WidgetSnapshot.load(context, appWidgetId) }
            }
            val options = LocalAppWidgetOptions.current
            val ready = snapshot as? WidgetSnapshot.Ready
            if (ready != null) {
                LaunchedEffect(ready.widgetId, ready.widthDp, ready.heightDp, options) {
                    WidgetResize.check(context, ready, options)
                }
            }
            GlanceTheme(colors = WidgetColors.scheme) { WidgetContent(snapshot) }
        }
    }

    override suspend fun onDelete(context: Context, glanceId: GlanceId) {
        val appWidgetId = GlanceAppWidgetManager(context).getAppWidgetId(glanceId)
        try {
            // Also re-syncs (and usually cancels) the refresh schedule of the widget it showed.
            WidgetRunner.get(context).detachInstances(listOf(appWidgetId))
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            Log.e(TAG, "Could not detach widget copy $appWidgetId", e)
        } finally {
            WidgetSnapshot.forget(appWidgetId)
        }
    }

    override fun onCompositionError(context: Context, glanceId: GlanceId, appWidgetId: Int, throwable: Throwable) {
        Log.e(TAG, "Widget copy $appWidgetId failed to draw", throwable)
        // Glance also lands here when the launcher refuses an update (e.g. too much bitmap memory):
        // if that was an animation, draw the still image instead.
        if (CanvasPlays.fail(appWidgetId)) {
            val app = context.applicationContext
            surfaceScope.launch {
                try {
                    AppWidgetSurface.updateCopies(app, listOf(appWidgetId))
                } catch (e: Exception) {
                    Log.w(TAG, "Could not redraw widget copy $appWidgetId without its animation", e)
                }
            }
        }
        super.onCompositionError(context, glanceId, appWidgetId, throwable)
    }

    private companion object {
        const val TAG = "DynamicWidget"
    }
}

/**
 * One receiver per [WidgetSize], because the pin API places a copy at its provider's target cells
 * and offers no way to ask for another size. All three draw through [DynamicWidget], which Glance
 * supports (its manager maps one widget class to a list of receivers), and every copy can be
 * resized freely afterwards, so the receiver only decides the starting size.
 */
object DynamicWidgetProviders {
    /** Medium is [DynamicWidgetReceiver], the class every copy placed before sizes existed is bound to. */
    fun receiverFor(size: WidgetSize): Class<out GlanceAppWidgetReceiver> = when (size) {
        WidgetSize.SMALL -> SmallWidgetReceiver::class.java
        WidgetSize.MEDIUM -> DynamicWidgetReceiver::class.java
        WidgetSize.LARGE -> LargeWidgetReceiver::class.java
    }

    fun components(context: Context): Set<ComponentName> =
        WidgetSize.entries.map { ComponentName(context, receiverFor(it)) }.toSet()

    /** Every copy on the home screen, whichever size it was placed at. */
    fun placedIds(context: Context, appWidgetManager: AppWidgetManager = AppWidgetManager.getInstance(context)): Set<Int> =
        components(context).flatMap { appWidgetManager.getAppWidgetIds(it).asList() }.toSet()
}

/** Medium (4x2). Keeps its name: copies placed before the size receivers existed are bound to it. */
class DynamicWidgetReceiver : SizedWidgetReceiver()

/** Small (2x2), see res/xml/dynamic_widget_small_info.xml. */
class SmallWidgetReceiver : SizedWidgetReceiver()

/** Large (4x4), see res/xml/dynamic_widget_large_info.xml. */
class LargeWidgetReceiver : SizedWidgetReceiver()

abstract class SizedWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = DynamicWidget()

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        super.onUpdate(context, appWidgetManager, appWidgetIds)
        // Runs at boot and after app updates: drop rows for copies the launcher no longer has (removed
        // while the app was not running to hear about it), so pinned counts and schedules stay right.
        // Copies of all three sizes count: each receiver gets this and must not prune the others'.
        val known = try {
            DynamicWidgetProviders.placedIds(context, appWidgetManager)
        } catch (e: Exception) {
            return
        }
        surfaceScope.launch {
            try {
                val runner = WidgetRunner.get(context)
                val cutoff = System.currentTimeMillis() - STALE_GRACE_MS
                val stale = runner.allInstances().filter { it.appWidgetId !in known && it.pinnedAt < cutoff }.map { it.appWidgetId }
                if (stale.isNotEmpty()) runner.detachInstances(stale)
            } catch (e: Exception) {
                Log.w(TAG, "Could not prune widget copies", e)
            }
        }
    }

    private companion object {
        const val TAG = "SizedWidgetReceiver"
        /** A copy just confirmed by the pin callback may not be listed yet. */
        const val STALE_GRACE_MS = 60_000L
    }
}

/**
 * Re-renders a copy when the launcher reports a size that differs from the one its tree was made
 * for, so the script can lay out for the new size bucket. Each size is asked for once: if the render
 * fails or the size keeps being reported, this does not loop.
 */
internal object WidgetResize {
    private const val TOLERANCE_DP = 4
    private val requested = ConcurrentHashMap<Int, Pair<Int, Int>>()

    fun check(context: Context, snapshot: WidgetSnapshot.Ready, options: Bundle) {
        val size = WidgetPlacement.sizeOf(options) ?: return
        val id = snapshot.appWidgetId
        if (abs(size.first - snapshot.widthDp) <= TOLERANCE_DP && abs(size.second - snapshot.heightDp) <= TOLERANCE_DP) {
            requested.remove(id)
            return
        }
        // Exact size mode composes once per orientation, so two calls can arrive together.
        if (requested.put(id, size) == size) return
        surfaceScope.launch {
            try {
                WidgetRunner.get(context).resizeInstance(id, size.first, size.second)
                AppWidgetSurface.updateCopies(context, listOf(id))
            } catch (e: Exception) {
                Log.w("WidgetResize", "Could not re-render widget copy $id at ${size.first}x${size.second}", e)
            }
        }
    }
}

/** Opens the app on [widgetId]'s edit page (see [WidgetOpenActivity]). */
internal fun openAppAction(widgetId: String): Action =
    actionStartActivity<WidgetOpenActivity>(actionParametersOf(WidgetOpenActivity.WIDGET_ID to widgetId))

/** Opens the configure sheet for this copy. */
internal fun openConfigAction(appWidgetId: Int): Action =
    actionStartActivity<WidgetConfigActivity>(actionParametersOf(ActionParameters.Key<Int>(AppWidgetManager.EXTRA_APPWIDGET_ID) to appWidgetId))

@Composable
private fun WidgetContent(snapshot: WidgetSnapshot) {
    val context = LocalContext.current
    when (snapshot) {
        is WidgetSnapshot.Unassigned -> WidgetFrame(null, openConfigAction(snapshot.appWidgetId)) {
            MessageCard(context.getString(R.string.widget_choose_title), null)
        }
        is WidgetSnapshot.Removed -> WidgetFrame(null, openConfigAction(snapshot.appWidgetId)) {
            MessageCard(context.getString(R.string.widget_removed_title), context.getString(R.string.widget_removed_hint))
        }
        is WidgetSnapshot.Ready -> {
            val open = openAppAction(snapshot.widgetId)
            val tree = snapshot.tree
            when {
                snapshot.needsSetup -> WidgetFrame(null, open) {
                    MessageCard(snapshot.name, context.getString(R.string.widget_needs_setup))
                }
                tree == null -> WidgetFrame(null, open) {
                    val line = if (snapshot.hasError) R.string.widget_load_failed else R.string.widget_loading
                    MessageCard(snapshot.name, context.getString(line))
                    HostControls(snapshot)
                }
                else -> WidgetFrame((tree as? UiNode.Stack)?.bg, open) {
                    val (w, h) = composedSize(snapshot.widthDp, snapshot.heightDp)
                    TreeRenderer(snapshot.widgetId, open, snapshot.art).Root(WidgetFitting.fit(context, snapshot.widgetId, tree, w, h))
                    HostControls(snapshot)
                }
            }
        }
    }
}

/**
 * The size being composed. Exact size mode composes once per size the launcher lists (portrait and
 * landscape can differ), so content is fitted to this, not to the size stored for the copy.
 */
@Composable
private fun composedSize(fallbackW: Int, fallbackH: Int): Pair<Float, Float> {
    val size = LocalSize.current
    return if (size.width.value > 0f && size.height.value > 0f) size.width.value to size.height.value
    else fallbackW.toFloat() to fallbackH.toFloat()
}

/**
 * The widget's outer container: fills the widget, takes the root's background (or `surface`) and
 * the launcher's corner radius, and opens [onTap] when nothing more specific was tapped.
 */
@Composable
internal fun WidgetFrame(bg: String?, onTap: Action?, content: @Composable () -> Unit) {
    var modifier = GlanceModifier
        .fillMaxSize()
        .appWidgetBackground()
        .background(WidgetColors.resolve(bg, GlanceTheme.colors.surface))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        modifier = modifier.cornerRadius(android.R.dimen.system_app_widget_background_radius)
    }
    if (onTap != null) modifier = modifier.clickable(onTap)
    Box(modifier, contentAlignment = Alignment.TopEnd) { content() }
}

/** Name plus one muted line, the same placeholder the in-app preview shows without a tree. */
@Composable
private fun MessageCard(title: String, line: String?) {
    Column(GlanceModifier.fillMaxSize().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            title,
            style = TextStyle(color = GlanceTheme.colors.onSurface, fontSize = 16.sp, fontWeight = FontWeight.Medium),
            maxLines = 2,
        )
        if (line != null) {
            Spacer(GlanceModifier.height(4.dp))
            Text(line, style = TextStyle(color = GlanceTheme.colors.onSurfaceVariant, fontSize = 14.sp), maxLines = 2)
        }
    }
}

/** Reload button and error dot, drawn by the host over the top end corner, never by the script. */
@Composable
private fun HostControls(snapshot: WidgetSnapshot.Ready) {
    if (!snapshot.hasHosts && !snapshot.hasError) return
    val context = LocalContext.current
    Row(GlanceModifier.padding(if (snapshot.hasHosts) 4.dp else 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (snapshot.hasError) {
            Box(GlanceModifier.size(6.dp).cornerRadius(3.dp).background(WidgetColors.warning)) {}
        }
        if (snapshot.hasHosts) {
            if (snapshot.hasError) Spacer(GlanceModifier.width(2.dp))
            val reload = actionRunCallback<WidgetReloadCallback>(actionParametersOf(WidgetActionCallback.WIDGET_ID to snapshot.widgetId))
            Box(GlanceModifier.size(28.dp).cornerRadius(14.dp).clickable(reload), contentAlignment = Alignment.Center) {
                Image(
                    provider = ImageProvider(R.drawable.ic_widget_arrows_clockwise),
                    contentDescription = context.getString(R.string.widget_reload),
                    modifier = GlanceModifier.size(14.dp),
                    colorFilter = ColorFilter.tint(GlanceTheme.colors.onSurfaceVariant),
                )
            }
        }
    }
}

/** What the launcher's pin dialog shows: the widget at the requested size, without host controls. */
internal class PinPreviewWidget(
    private val name: String,
    private val tree: UiNode?,
    private val art: Map<UiNode.Canvas, CanvasArt> = emptyMap(),
    private val size: WidgetSize,
) : GlanceAppWidget() {
    override val stateDefinition = null

    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            GlanceTheme(colors = WidgetColors.scheme) {
                val tree = tree
                if (tree == null) {
                    WidgetFrame(null, null) { MessageCard(name, null) }
                } else {
                    WidgetFrame((tree as? UiNode.Stack)?.bg, null) {
                        val (w, h) = composedSize(size.widthDp, size.heightDp)
                        TreeRenderer("", NO_OP, art).Root(WidgetFitting.fit(LocalContext.current, "", tree, w, h))
                    }
                }
            }
        }
    }

    private companion object {
        /** Buttons in a preview bitmap cannot be tapped; any action will do. */
        val NO_OP: Action = actionStartActivity<WidgetOpenActivity>()
    }
}
