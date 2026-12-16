package com.anythingllm.widgets.surface

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.SizeF
import com.anythingllm.widgets.WidgetSize
import com.anythingllm.widgets.runtime.WidgetRunner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.util.concurrent.ConcurrentHashMap

/** What one pinned copy shows. Read from the database only; drawing never runs a script. */
sealed class WidgetSnapshot {
    abstract val appWidgetId: Int

    /** No `widget_instances` row: the launcher placed a copy that was never assigned a widget. */
    data class Unassigned(override val appWidgetId: Int) : WidgetSnapshot()

    /** The row's widget was deleted. */
    data class Removed(override val appWidgetId: Int) : WidgetSnapshot()

    data class Ready(
        override val appWidgetId: Int,
        val widgetId: String,
        val name: String,
        /** Null while the first render has not produced a tree yet. */
        val tree: UiNode?,
        val needsSetup: Boolean,
        val hasHosts: Boolean,
        val hasError: Boolean,
        val widthDp: Int,
        val heightDp: Int,
        /** Bitmaps for the tree's canvas nodes, by node instance. Missing entries draw nothing. */
        val art: Map<UiNode.Canvas, CanvasArt> = emptyMap(),
    ) : WidgetSnapshot()

    companion object {
        private const val TAG = "WidgetSnapshot"

        /** Last tree that parsed per copy, shown if a later saved tree cannot be read. */
        private val lastGoodTree = ConcurrentHashMap<Int, UiNode>()

        suspend fun load(context: Context, appWidgetId: Int): WidgetSnapshot = try {
            val runner = WidgetRunner.get(context)
            val instance = runner.instance(appWidgetId)
            val widgetId = instance?.widgetId
            val record = widgetId?.let { runner.record(it) }
            when {
                instance == null -> Unassigned(appWidgetId)
                widgetId == null || record == null -> Removed(appWidgetId)
                else -> {
                    val parsed = UiTree.parse(instance.treeJson)
                    if (parsed != null) lastGoodTree[appWidgetId] = parsed
                    val tree = parsed ?: lastGoodTree[appWidgetId]
                    val hasError = !record.isNull("lastError")
                    Ready(
                        appWidgetId = appWidgetId,
                        widgetId = widgetId,
                        name = record.optString("name"),
                        tree = tree,
                        needsSetup = record.optBoolean("needsSetup", false),
                        hasHosts = (record.optJSONArray("hosts")?.length() ?: 0) > 0,
                        hasError = hasError,
                        widthDp = instance.widthDp,
                        heightDp = instance.heightDp,
                        art = tree?.let {
                            val scale = WidgetFitting.largestFactor(context, appWidgetId, widgetId, it, instance.widthDp, instance.heightDp)
                            art(context, appWidgetId, it, instance.widthDp, instance.heightDp, !hasError, scale)
                        }.orEmpty(),
                    )
                }
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.e(TAG, "Could not read widget $appWidgetId", e)
            lastGoodTree[appWidgetId]?.let { tree ->
                val (w, h) = WidgetPlacement.sizeOf(context, appWidgetId) ?: (WidgetSize.MEDIUM.widthDp to WidgetSize.MEDIUM.heightDp)
                Ready(
                    appWidgetId, "", "", tree, needsSetup = false, hasHosts = false, hasError = true, widthDp = 0, heightDp = 0,
                    art = art(context, appWidgetId, tree, w, h, mayAnimate = false, WidgetFitting.largestFactor(context, appWidgetId, "", tree, w, h)),
                )
            } ?: Unassigned(appWidgetId)
        }

        /** Drawing failures must not cost the rest of the widget: they leave the canvas empty. */
        private fun art(context: Context, appWidgetId: Int, tree: UiNode, w: Int, h: Int, mayAnimate: Boolean, contentScale: Float): Map<UiNode.Canvas, CanvasArt> = try {
            CanvasArtwork.prepare(context, appWidgetId, tree, w, h, mayAnimate, contentScale)
        } catch (e: Exception) {
            Log.e(TAG, "Could not draw the canvases of widget $appWidgetId", e)
            emptyMap()
        }

        fun forget(appWidgetId: Int) {
            lastGoodTree.remove(appWidgetId)
            CanvasPlays.forget(appWidgetId)
        }
    }
}

/**
 * Bumped whenever saved trees change. A Glance session keeps composing for a while after it starts
 * and `update()` does not rerun `provideGlance` while it is running, so running sessions watch this
 * and re-read their row.
 */
object WidgetDrawSignal {
    private val state = MutableStateFlow(0L)
    val ticks: StateFlow<Long> = state.asStateFlow()

    fun bump() = state.update { it + 1 }
}

/** Work started by the surface that must outlive the broadcast or session that started it. */
internal val surfaceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

/** Sizes of a placed copy, from the launcher's widget options. */
object WidgetPlacement {
    /**
     * The copy's size in portrait (minimum width, maximum height, the usual launcher convention),
     * or null when the launcher has not reported one yet.
     */
    fun sizeOf(options: Bundle?): Pair<Int, Int>? {
        if (options == null) return null
        val w = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
        val h = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
        return if (w > 0 && h > 0) w to h else null
    }

    fun sizeOf(context: Context, appWidgetId: Int): Pair<Int, Int>? = try {
        sizeOf(AppWidgetManager.getInstance(context).getAppWidgetOptions(appWidgetId))
    } catch (e: Exception) {
        null
    }

    /**
     * The sizes Glance composes a copy at in exact size mode, the same way Glance picks them: the
     * launcher's size list (API 31+), else portrait (minimum width, maximum height) and landscape
     * (maximum width, minimum height). Empty when the launcher has reported nothing yet.
     */
    fun composedSizes(options: Bundle?): List<Pair<Float, Float>> {
        if (options == null) return emptyList()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            @Suppress("DEPRECATION")
            val listed = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)
            if (!listed.isNullOrEmpty()) return listed.filter { it.width > 0f && it.height > 0f }.map { it.width to it.height }
        }
        val minW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
        val maxW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0)
        val minH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)
        val maxH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
        return listOf(minW to maxH, maxW to minH).filter { it.first > 0 && it.second > 0 }.map { it.first.toFloat() to it.second.toFloat() }
    }

    fun composedSizes(context: Context, appWidgetId: Int): List<Pair<Float, Float>> = try {
        composedSizes(AppWidgetManager.getInstance(context).getAppWidgetOptions(appWidgetId))
    } catch (e: Exception) {
        emptyList()
    }

    /** Real size when known, else the nominal size of [fallback]; the copy is re-rendered once the launcher reports its size. */
    fun sizeOrDefault(context: Context, appWidgetId: Int, fallback: WidgetSize): Pair<Int, Int> =
        sizeOf(context, appWidgetId) ?: (fallback.widthDp to fallback.heightDp)
}

/**
 * [UiFit] for drawing: never throws, and says once per copy size when content had to clip.
 * Fitting is a draw-time step only; the saved tree and the script's `ctx.size` stay unscaled.
 */
internal object WidgetFitting {
    private const val TAG = "WidgetFitting"
    private val logged: MutableSet<String> = ConcurrentHashMap.newKeySet()

    fun fit(context: Context, widgetId: String, tree: UiNode, widthDp: Float, heightDp: Float): FittedTree = try {
        val fontScale = context.resources.configuration.fontScale
        UiFit.fit(tree, widthDp, heightDp, fontScale, System.currentTimeMillis()).also {
            if (it.clipped && logged.add("$widgetId@${widthDp.toInt()}x${heightDp.toInt()}")) {
                Log.d(TAG, "Widget $widgetId does not fit ${widthDp.toInt()}x${heightDp.toInt()} dp even at ${UiFit.MIN_FACTOR}x; it may clip")
            }
        }
    } catch (e: Exception) {
        // An odd tree must not cost the launcher its widget: draw it as the script returned it.
        if (logged.add("$widgetId!")) Log.w(TAG, "Could not fit widget $widgetId, drawing it unscaled", e)
        FittedTree.unscaled(tree)
    }

    /**
     * The largest factor any composed size of the copy draws [tree] at, for canvas bitmaps: one set
     * of bitmaps serves every size, and one made for the largest stays sharp at the others.
     */
    fun largestFactor(context: Context, appWidgetId: Int, widgetId: String, tree: UiNode, widthDp: Int, heightDp: Int): Float {
        val sizes = WidgetPlacement.composedSizes(context, appWidgetId).ifEmpty { listOf(widthDp.toFloat() to heightDp.toFloat()) }
        return sizes.maxOf { (w, h) -> fit(context, widgetId, tree, w, h).factor }
    }
}
