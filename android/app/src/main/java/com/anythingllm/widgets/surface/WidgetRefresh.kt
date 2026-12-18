package com.anythingllm.widgets.surface

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.anythingllm.widgets.WidgetLimits
import com.anythingllm.widgets.runtime.WidgetRunner
import com.anythingllm.widgets.runtime.WidgetUserError
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Background refresh of widgets that fetch data.
 *
 * WorkManager for the same reasons as the scheduled jobs (see ScheduledJobsScheduler): no exact
 * alarm permission, survives reboots, plays by Doze. One unique periodic request per widget, only
 * while the widget is on the home screen and declares a host: a widget with nothing to fetch costs
 * nothing while idle.
 */
object WidgetRefresh {
    private const val TAG = "WidgetRefresh"
    /** On every widget request, so all of them can be found in WorkManager's tables when debugging. */
    const val TAG_WIDGET_WORK = "anythingllm-widget"
    private const val TAG_INTERVAL_PREFIX = "widget-interval:"
    private const val REFRESH_NOW_MIN_GAP_MS = 10_000L

    private val syncLocks = ConcurrentHashMap<String, Mutex>()
    private val lastRefreshNow = ConcurrentHashMap<String, Long>()

    fun periodicName(widgetId: String) = "widget_refresh_$widgetId"
    fun refreshNowName(widgetId: String) = "widget_refresh_now_$widgetId"

    /**
     * Schedules, updates or cancels the periodic refresh of [widgetId]. Re-enqueueing with the same
     * interval would restart the period, so an existing request with the same interval is kept.
     */
    suspend fun sync(context: Context, widgetId: String) = syncLocks.computeIfAbsent(widgetId) { Mutex() }.withLock {
        val runner = WidgetRunner.get(context)
        val workManager = WorkManager.getInstance(context)
        val name = periodicName(widgetId)
        val record = runner.record(widgetId)
        val pinned = record != null && runner.instances(widgetId).isNotEmpty()
        val hasHosts = (record?.optJSONArray("hosts")?.length() ?: 0) > 0
        if (record == null || !pinned || !hasHosts) {
            workManager.cancelUniqueWork(name)
            if (record == null) syncLocks.remove(widgetId)
            return@withLock
        }

        val interval = record.optInt("refreshIntervalMins", WidgetLimits.DEFAULT_REFRESH_MINS).coerceAtLeast(WidgetLimits.MIN_REFRESH_MINS)
        val intervalTag = "$TAG_INTERVAL_PREFIX$interval"
        val pending = workManager.getWorkInfosForUniqueWork(name).get().filter { !it.state.isFinished }
        if (pending.any { intervalTag in it.tags }) return@withLock

        val request = PeriodicWorkRequestBuilder<WidgetRefreshWorker>(interval.toLong(), TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setInputData(workDataOf(WidgetRefreshWorker.KEY_WIDGET_ID to widgetId))
            .addTag(TAG_WIDGET_WORK)
            .addTag(intervalTag)
            .build()
        val policy = if (pending.isEmpty()) ExistingPeriodicWorkPolicy.KEEP else ExistingPeriodicWorkPolicy.UPDATE
        workManager.enqueueUniquePeriodicWork(name, policy, request)
        Log.d(TAG, "Widget $widgetId refreshes every $interval min ($policy)")
    }

    /**
     * Refreshes [widgetId] as soon as possible, for the configure sheet.
     * Returns the request id, or null when the widget was refreshed this way under 10 s ago.
     * Not tied to the network: offline, the script still renders its error state, which is what
     * someone pressing reload should see.
     */
    fun refreshNow(context: Context, widgetId: String): UUID? {
        val now = System.currentTimeMillis()
        val last = lastRefreshNow[widgetId]
        if (last != null && now - last < REFRESH_NOW_MIN_GAP_MS) return null
        lastRefreshNow[widgetId] = now
        val request = OneTimeWorkRequestBuilder<WidgetRefreshWorker>()
            .setInputData(workDataOf(WidgetRefreshWorker.KEY_WIDGET_ID to widgetId))
            .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            .addTag(TAG_WIDGET_WORK)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(refreshNowName(widgetId), ExistingWorkPolicy.KEEP, request)
        return request.id
    }

    /** Whether request [id] has finished (or is unknown). Blocking: call off the main thread. */
    fun isFinished(context: Context, id: UUID): Boolean {
        val info: WorkInfo? = WorkManager.getInstance(context).getWorkInfoById(id).get()
        return info == null || info.state.isFinished
    }
}

/** One refresh of one widget: load(), fetch, render every pinned copy, redraw. */
class WidgetRefreshWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val widgetId = inputData.getString(KEY_WIDGET_ID) ?: return Result.success()
        val runner = WidgetRunner.get(applicationContext)
        return try {
            runner.refresh(widgetId)
            Result.success()
        } catch (e: WidgetUserError) {
            Log.w(TAG, "Refresh of $widgetId skipped: ${e.message}")
            // Stop the schedule only when the widget is gone. Anything else (the script engine being
            // unavailable while WebView updates, say) is worth another try at the next interval.
            if (runner.widget(widgetId) == null) {
                WorkManager.getInstance(applicationContext).cancelUniqueWork(WidgetRefresh.periodicName(widgetId))
            }
            Result.success()
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            // The runner records script and network failures on the widget itself; anything else is
            // unexpected and retrying on the next period is enough.
            Log.e(TAG, "Refresh of $widgetId failed", e)
            Result.success()
        }
    }

    companion object {
        private const val TAG = "WidgetRefreshWorker"
        const val KEY_WIDGET_ID = "widgetId"
    }
}
