package com.anythingllm.widgets

import android.content.Context
import android.os.Bundle
import android.util.Log
import com.google.firebase.analytics.FirebaseAnalytics

/**
 * Anonymous usage counts for what happens on the home screen, where JS is usually not running. The
 * names are documented with the rest in src/utils/Telemetry/index.ts, and the same opt-out applies:
 * Firebase stores `setAnalyticsCollectionEnabled(false)` natively and then drops every event.
 *
 * Never add a widget's name, content, links or hosts here: they say what someone uses it for.
 */
object WidgetTelemetry {
    private const val TAG = "WidgetTelemetry"

    /** A copy was added to the home screen, from the app's button or the launcher's widget list. */
    fun placed(context: Context, size: WidgetSize, fromApp: Boolean) =
        log(context, "widget_placed", "size" to size.key, "source" to if (fromApp) "app" else "launcher")

    /** Something tappable on a placed widget was tapped. */
    fun tapped(context: Context, isLink: Boolean) = log(context, "widget_tapped", "kind" to if (isLink) "link" else "action")

    private fun log(context: Context, event: String, vararg params: Pair<String, String>) {
        try {
            val bundle = Bundle().apply { params.forEach { (key, value) -> putString(key, value) } }
            FirebaseAnalytics.getInstance(context.applicationContext).logEvent(event, bundle)
        } catch (e: Exception) {
            // Counting must never cost the tap or the placement.
            Log.w(TAG, "Could not record $event", e)
        }
    }
}
