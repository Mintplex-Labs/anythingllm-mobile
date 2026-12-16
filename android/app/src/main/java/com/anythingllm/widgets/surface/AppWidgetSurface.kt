package com.anythingllm.widgets.surface

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.annotation.Keep
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.appwidget.GlanceAppWidgetManager
import com.anythingllm.widgets.WIDGETS_MIN_ANDROID_API
import com.anythingllm.widgets.WidgetSize
import com.anythingllm.widgets.WidgetSurface
import com.anythingllm.widgets.runtime.WidgetRunner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch

/**
 * The home screen half of widgets: draws pinned copies with Glance, pins, and keeps background
 * refresh in step. Found by [com.anythingllm.widgets.WidgetSurfaces] through reflection, so it must
 * stay a `@Keep` object at this name.
 */
@Keep
object AppWidgetSurface : WidgetSurface {
    private const val TAG = "AppWidgetSurface"
    private val widget = DynamicWidget()

    override suspend fun redraw(context: Context, widgetId: String) {
        val ids = WidgetRunner.get(context).instances(widgetId).map { it.appWidgetId }
        updateCopies(context, ids)
    }

    override suspend fun onWidgetRemoved(context: Context, widgetId: String, appWidgetIds: List<Int>) {
        // The rows now have no widget, so these copies redraw as the "removed" card.
        updateCopies(context, appWidgetIds)
    }

    override fun onActionRendered(context: Context, appWidgetId: Int) {
        CanvasPlays.request(appWidgetId)
    }

    override fun isPinSupported(context: Context): Boolean =
        Build.VERSION.SDK_INT >= WIDGETS_MIN_ANDROID_API &&
            AppWidgetManager.getInstance(context).isRequestPinAppWidgetSupported

    override suspend fun requestPin(context: Context, widgetId: String, size: WidgetSize): Boolean {
        if (!isPinSupported(context)) return false
        val runner = WidgetRunner.get(context)
        val name = runner.widget(widgetId)?.name ?: return false

        // The system fills in EXTRA_APPWIDGET_ID when it sends this, so it has to be mutable; it is
        // explicit (our own receiver), which Android 14 requires of mutable PendingIntents.
        val callback = PendingIntent.getBroadcast(
            context,
            widgetId.hashCode(),
            Intent(context, WidgetPinReceiver::class.java)
                .putExtra(WidgetPinReceiver.EXTRA_WIDGET_ID, widgetId)
                .putExtra(WidgetPinReceiver.EXTRA_SIZE, size.key),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
        )
        val glanceManager = GlanceAppWidgetManager(context)
        val preview = try {
            val tree = runner.renderAt(widgetId, size.widthDp, size.heightDp, refresh = false).tree?.let { UiTree.parse(it.toString()) }
            val art = tree?.let {
                withContext(Dispatchers.Default) {
                    val scale = WidgetFitting.fit(context, widgetId, it, size.widthDp.toFloat(), size.heightDp.toFloat()).factor
                    CanvasArtwork.prepareStill(context, it, size.widthDp, size.heightDp, scale)
                }
            }
            PinPreviewWidget(name, tree, art.orEmpty(), size)
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            Log.w(TAG, "No pin preview for $widgetId", e)
            null
        }
        val previewSize = DpSize(size.widthDp.dp, size.heightDp.dp)
        // The launcher places the copy at the provider's target cells, so the size picks the receiver.
        val receiver = DynamicWidgetProviders.receiverFor(size)
        return try {
            glanceManager.requestPinGlanceAppWidget(receiver, preview, previewSize, null, callback)
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            // A preview that fails to compose must not stop the pin itself.
            Log.w(TAG, "Pin with preview failed, retrying without", e)
            glanceManager.requestPinGlanceAppWidget(receiver, null, null, null, callback)
        }
    }

    override fun syncRefreshSchedule(context: Context, widgetId: String) {
        val app = context.applicationContext
        surfaceScope.launch {
            try {
                WidgetRefresh.sync(app, widgetId)
            } catch (e: Exception) {
                Log.e(TAG, "Could not sync the refresh schedule of $widgetId", e)
            }
        }
    }

    /** Redraws these copies from their saved rows. Copies the launcher no longer has are skipped. */
    suspend fun updateCopies(context: Context, appWidgetIds: List<Int>) {
        WidgetDrawSignal.bump()
        if (appWidgetIds.isEmpty()) return
        val known = try {
            DynamicWidgetProviders.placedIds(context)
        } catch (e: Exception) {
            Log.w(TAG, "Could not list widget copies", e)
            return
        }
        val glanceManager = GlanceAppWidgetManager(context)
        for (id in appWidgetIds.distinct()) {
            if (id !in known) continue
            try {
                widget.update(context, glanceManager.getGlanceIdBy(id))
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                Log.w(TAG, "Could not redraw widget copy $id", e)
            }
        }
    }
}
