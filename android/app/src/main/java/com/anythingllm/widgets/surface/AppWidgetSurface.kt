package com.anythingllm.widgets.surface

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.appwidget.GlanceAppWidgetManager
import com.anythingllm.widgets.WidgetSize
import com.anythingllm.widgets.runtime.WidgetRunner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch

/**
 * The home screen half of widgets, as [WidgetRunner] and the native module use it: draws pinned
 * copies with Glance, pins, and keeps background refresh in step. Safe to call from a background
 * thread, also for a widget with no pinned copies.
 */
object AppWidgetSurface {
    private const val TAG = "AppWidgetSurface"
    private val widget = DynamicWidget()

    /** Redraws every pinned copy of [widgetId] from the trees saved in `widget_instances`. */
    suspend fun redraw(context: Context, widgetId: String) {
        val ids = WidgetRunner.get(context).instances(widgetId).map { it.appWidgetId }
        updateCopies(context, ids)
    }

    /** A tap on [appWidgetId] ran and its new tree is saved: play its canvas animation on the next redraw. */
    fun onActionRendered(appWidgetId: Int) {
        CanvasPlays.request(appWidgetId)
    }

    /** Whether the launcher supports pinning from inside the app. */
    fun isPinSupported(context: Context): Boolean =
        AppWidgetManager.getInstance(context).isRequestPinAppWidgetSupported

    /**
     * Asks the launcher to pin a copy of [widgetId] at [size]. True when the system dialog was shown;
     * [WidgetPinReceiver] creates the `widget_instances` row once the launcher confirms.
     */
    suspend fun requestPin(context: Context, widgetId: String, size: WidgetSize): Boolean {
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

    /** Schedules, changes or cancels [widgetId]'s background refresh to match its interval, hosts and pinned copies. */
    fun syncRefreshSchedule(context: Context, widgetId: String) {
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
