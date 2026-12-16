package com.anythingllm.widgets.surface

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.glance.action.ActionParameters
import com.anythingllm.MainActivity
import com.anythingllm.widgets.WidgetEvents

/**
 * Invisible trampoline for "open this widget in the app". The pending open request has to be set
 * in our own process (JS reads it on start or from the event), which a launch of MainActivity
 * straight from the launcher cannot do. Brings the existing app task forward rather than starting a
 * second one: MainActivity is singleTask and this activity has no task of its own to keep.
 */
class WidgetOpenActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        intent?.getStringExtra(WIDGET_ID.name)?.takeIf { it.isNotEmpty() }?.let { open(this, it) }
            ?: openApp(this)
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }

    companion object {
        val WIDGET_ID = ActionParameters.Key<String>("com.anythingllm.widgets.OPEN_WIDGET_ID")

        /** Asks the app to open [widgetId]'s edit page and brings the app forward. */
        fun open(context: Context, widgetId: String) {
            WidgetEvents.requestOpen(context, widgetId)
            context.startActivity(mainIntent(context))
        }

        /** Brings the app forward without asking it to open anything. */
        fun openApp(context: Context) = context.startActivity(mainIntent(context))

        /** Same flags the Quick Actions card uses to bring the app forward. */
        private fun mainIntent(context: Context) = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    }
}
