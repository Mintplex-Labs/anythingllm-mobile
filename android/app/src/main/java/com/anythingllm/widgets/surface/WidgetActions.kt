package com.anythingllm.widgets.surface

import android.content.Context
import android.util.Log
import androidx.glance.GlanceId
import androidx.glance.action.ActionParameters
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.action.ActionCallback
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.anythingllm.widgets.runtime.WidgetRunner
import com.anythingllm.widgets.runtime.WidgetUserError
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A button on a pinned widget was tapped. The callback runs inside a broadcast's short time budget,
 * so it only queues the work: the script runs in [WidgetActionWorker].
 */
class WidgetActionCallback : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        try {
            val widgetId = parameters[WIDGET_ID] ?: return
            val actionId = parameters[ACTION_ID] ?: return
            val appWidgetId = GlanceAppWidgetManager(context).getAppWidgetId(glanceId)
            WidgetActionWorker.enqueue(context, widgetId, actionId, parameters[PAYLOAD], appWidgetId)
        } catch (e: Exception) {
            Log.e(TAG, "Could not queue a widget tap", e)
        }
    }

    companion object {
        private const val TAG = "WidgetActionCallback"
        val WIDGET_ID = ActionParameters.Key<String>("widgetId")
        val ACTION_ID = ActionParameters.Key<String>("actionId")
        val PAYLOAD = ActionParameters.Key<String>("payload")
    }
}

/** The host-drawn reload button: refresh now, rate limited (see [WidgetRefresh.refreshNow]). */
class WidgetReloadCallback : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        try {
            val widgetId = parameters[WidgetActionCallback.WIDGET_ID] ?: return
            WidgetRefresh.refreshNow(context, widgetId)
        } catch (e: Exception) {
            Log.e(TAG, "Could not queue a widget reload", e)
        }
    }

    private companion object {
        const val TAG = "WidgetReloadCallback"
    }
}

/**
 * Runs one tap through the widget's script. Taps on the same widget go into one unique work chain
 * with APPEND, so five quick taps run five times, in order, and never overlap. Every run reports
 * success, even when the script fails, so a broken tap does not cancel the taps queued behind it.
 *
 * Expedited so a tap shows its result in about a second. On Android 12+ that is a JobScheduler
 * expedited job and needs no foreground notification ([getForegroundInfo] is only called below 12,
 * where widgets are disabled, see res/values-v34/widget_bools.xml). Out of quota it runs as normal
 * work instead of being dropped.
 */
class WidgetActionWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val widgetId = inputData.getString(KEY_WIDGET_ID) ?: return Result.success()
        val actionId = inputData.getString(KEY_ACTION_ID) ?: return Result.success()
        val appWidgetId = inputData.getInt(KEY_APP_WIDGET_ID, -1).takeIf { it != -1 }
        val action = JSONObject().put("id", actionId)
        inputData.getString(KEY_PAYLOAD)?.let { json ->
            try {
                action.put("payload", JSONTokener(json).nextValue())
            } catch (e: Exception) {
                Log.w(TAG, "Dropped an unreadable action payload", e)
            }
        }
        try {
            // The runner saves the new state and trees, then asks the surface to redraw.
            WidgetRunner.get(applicationContext).runAction(widgetId, action, appWidgetId = appWidgetId)
        } catch (e: WidgetUserError) {
            Log.w(TAG, "Widget tap not run: ${e.message}")
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.e(TAG, "Widget tap failed", e)
        }
        return Result.success()
    }

    companion object {
        private const val TAG = "WidgetActionWorker"
        private const val KEY_WIDGET_ID = "widgetId"
        private const val KEY_ACTION_ID = "actionId"
        private const val KEY_PAYLOAD = "payload"
        private const val KEY_APP_WIDGET_ID = "appWidgetId"

        fun workName(widgetId: String) = "widget_action_$widgetId"

        fun enqueue(context: Context, widgetId: String, actionId: String, payloadJson: String?, appWidgetId: Int) {
            val data = Data.Builder()
                .putString(KEY_WIDGET_ID, widgetId)
                .putString(KEY_ACTION_ID, actionId)
                .putInt(KEY_APP_WIDGET_ID, appWidgetId)
                .apply { if (payloadJson != null) putString(KEY_PAYLOAD, payloadJson) }
                .build()
            val request = OneTimeWorkRequestBuilder<WidgetActionWorker>()
                .setInputData(data)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .addTag(WidgetRefresh.TAG_WIDGET_WORK)
                .build()
            // APPEND_OR_REPLACE rather than APPEND: a chain whose last link was cancelled would
            // otherwise cancel every tap appended after it.
            WorkManager.getInstance(context).enqueueUniqueWork(workName(widgetId), ExistingWorkPolicy.APPEND_OR_REPLACE, request)
        }
    }
}
