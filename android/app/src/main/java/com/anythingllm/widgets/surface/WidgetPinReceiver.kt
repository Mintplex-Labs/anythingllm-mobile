package com.anythingllm.widgets.surface

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.anythingllm.widgets.WidgetSize
import com.anythingllm.widgets.runtime.WidgetRunner
import kotlinx.coroutines.launch

/**
 * The launcher placed a copy requested with [AppWidgetSurface.requestPin]. Launchers do not open the
 * configure activity for pinned copies, so this is where the copy gets its widget.
 */
class WidgetPinReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val appWidgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val widgetId = intent.getStringExtra(EXTRA_WIDGET_ID)
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID || widgetId == null) return
        val requested = WidgetSize.fromKey(intent.getStringExtra(EXTRA_SIZE)) ?: WidgetSize.MEDIUM
        val app = context.applicationContext
        val pending = goAsync()
        surfaceScope.launch {
            try {
                val (w, h) = WidgetPlacement.sizeOrDefault(app, appWidgetId, requested)
                WidgetRunner.get(app).attachInstance(appWidgetId, widgetId, w, h, fromApp = true)
                AppWidgetSurface.updateCopies(app, listOf(appWidgetId))
            } catch (e: Exception) {
                // The copy shows "Choose a widget" and can still be assigned from there.
                Log.e(TAG, "Could not attach pinned copy $appWidgetId to $widgetId", e)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        private const val TAG = "WidgetPinReceiver"
        const val EXTRA_WIDGET_ID = "com.anythingllm.widgets.WIDGET_ID"
        const val EXTRA_SIZE = "com.anythingllm.widgets.SIZE"
    }
}
