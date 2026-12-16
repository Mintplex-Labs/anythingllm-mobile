package com.anythingllm.widgets

import android.content.Context
import android.util.Log

/**
 * What the widget runtime needs from the home screen layer. The runtime decides when something
 * changed; the surface draws, pins and schedules. Everything here must be safe to call from a
 * background thread and must not throw for a widget that has no pinned copies.
 */
interface WidgetSurface {
    /**
     * Redraws every pinned copy of [widgetId] from the trees saved in `widget_instances`. Called
     * after a refresh, an action, an edit, or a host/secret change.
     */
    suspend fun redraw(context: Context, widgetId: String)

    /**
     * [widgetId] was deleted. [appWidgetIds] are the copies that showed it; their rows still exist
     * with `widget_id` null so they can show a "removed" card.
     */
    suspend fun onWidgetRemoved(context: Context, widgetId: String, appWidgetIds: List<Int>)

    /** Whether the launcher supports pinning from inside the app. */
    fun isPinSupported(context: Context): Boolean

    /**
     * Asks the launcher to pin a copy of [widgetId] at [size]. Returns true when the system dialog
     * was shown. The surface creates the `widget_instances` row once the launcher confirms (see
     * [com.anythingllm.widgets.runtime.WidgetRunner.attachInstance]).
     */
    suspend fun requestPin(context: Context, widgetId: String, size: WidgetSize): Boolean

    /**
     * Brings the background refresh schedule for [widgetId] in line with its current interval,
     * hosts and pinned copies: schedule it, change it, or cancel it when the widget is gone or has
     * nothing to refresh.
     */
    fun syncRefreshSchedule(context: Context, widgetId: String)

    /**
     * A tap on the copy [appWidgetId] ran and its new tree is saved, just before the redraw. The
     * surface plays that copy's canvas animation on the redraw that follows.
     */
    fun onActionRendered(context: Context, appWidgetId: Int) = Unit
}

/** Default surface used until the home screen layer is present: draws nothing, cannot pin. */
object NoopWidgetSurface : WidgetSurface {
    override suspend fun redraw(context: Context, widgetId: String) = Unit
    override suspend fun onWidgetRemoved(context: Context, widgetId: String, appWidgetIds: List<Int>) = Unit
    override fun isPinSupported(context: Context): Boolean = false
    override suspend fun requestPin(context: Context, widgetId: String, size: WidgetSize): Boolean = false
    override fun syncRefreshSchedule(context: Context, widgetId: String) = Unit
}

/**
 * Holds the active [WidgetSurface].
 *
 * The home screen layer can register itself with [install]. If nothing was installed, the first
 * access looks for a Kotlin `object` named [IMPLEMENTATION_CLASS] implementing [WidgetSurface];
 * this lets the runtime find it in any process start (app, widget receiver, background worker)
 * without the application class having to know about it. That object must be annotated
 * `@androidx.annotation.Keep` so release builds keep it.
 */
object WidgetSurfaces {
    const val IMPLEMENTATION_CLASS = "com.anythingllm.widgets.surface.AppWidgetSurface"
    private const val TAG = "WidgetSurfaces"

    @Volatile
    private var installed: WidgetSurface? = null

    fun install(surface: WidgetSurface) {
        installed = surface
    }

    val current: WidgetSurface
        get() = installed ?: synchronized(this) {
            installed ?: discover().also { installed = it }
        }

    private fun discover(): WidgetSurface = try {
        val cls = Class.forName(IMPLEMENTATION_CLASS)
        (cls.getField("INSTANCE").get(null) as? WidgetSurface) ?: NoopWidgetSurface
    } catch (e: ClassNotFoundException) {
        NoopWidgetSurface
    } catch (e: Exception) {
        Log.w(TAG, "Could not load the widget surface", e)
        NoopWidgetSurface
    }
}
