package com.anythingllm.widgets

import android.content.Context
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.concurrent.atomic.AtomicReference

/**
 * Events to JS and the pending "open this widget" slot. Safe to call from any thread and from
 * background work: events are dropped when no React instance is running (JS reloads the list when
 * it starts).
 */
object WidgetEvents {
    private val pendingOpen = AtomicReference<String?>(null)

    /** Tells JS a widget row changed (refresh, tap, edit, pin, removal). Payload `{ id }`. */
    fun emitChanged(context: Context, widgetId: String) = emit(context, WIDGETS_CHANGED_EVENT, widgetId)

    /**
     * The home screen asked to open [widgetId]'s edit page. Stores it for [consumePendingOpen]
     * (the app may be starting cold) and also emits `WidgetsOpenRequest` `{ id }` when JS is
     * already running. JS should consume the pending id when it handles the event so the same
     * request is not handled twice.
     */
    fun requestOpen(context: Context, widgetId: String) {
        pendingOpen.set(widgetId)
        emit(context, WIDGETS_OPEN_EVENT, widgetId)
    }

    /** Sets the pending open request without emitting, e.g. before launching the activity. */
    fun setPendingOpen(widgetId: String?) {
        pendingOpen.set(widgetId)
    }

    /** Returns and clears the pending open request. */
    fun consumePendingOpen(): String? = pendingOpen.getAndSet(null)

    private fun emit(context: Context, event: String, widgetId: String) {
        val react = reactContext(context) ?: return
        if (!react.hasActiveReactInstance()) return
        try {
            val payload = Arguments.createMap().apply { putString("id", widgetId) }
            react.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(event, payload)
        } catch (_: Exception) {
            // The instance can be tearing down between the check and the emit; JS re-reads on start.
        }
    }

    private fun reactContext(context: Context): ReactContext? {
        if (context is ReactContext) return context
        val app = context.applicationContext as? ReactApplication ?: return null
        return try {
            app.reactHost?.currentReactContext
        } catch (_: Exception) {
            null
        }
    }
}
