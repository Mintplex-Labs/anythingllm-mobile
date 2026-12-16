package com.anythingllm.widgets.canvas

/**
 * Pixel caps for drawings sent to the launcher.
 *
 * AppWidgetManager.updateAppWidget documents that the bitmaps of one RemoteViews may use at most
 * screen width × height × 4 bytes × 1.5 (AppWidgetServiceImpl rejects larger updates). Bitmaps are
 * ARGB_8888, so that is 1.5 screens of pixels. We plan for half of it, which leaves room for the
 * day and night copies of still images and for launchers that measure the screen differently.
 * RemoteViews stores one copy of a Bitmap object however often it is used, so padding frames that
 * reuse the last frame's Bitmap cost nothing.
 */
object CanvasBudget {
    /** One still image, about 1000 × 1000. Enough for a 400 dp canvas at 2.5x density. */
    const val STILL_MAX_PX = 1_000_000

    /** One animation frame, about 500 × 500: frames are many and on screen for a fraction of a second. */
    const val FRAME_MAX_PX = 250_000

    /** Share of the budget an animation gets when still images share the update. */
    private const val ANIMATION_SHARE = 2.0 / 3.0

    data class Plan(val perStillPx: Int, val perFramePx: Int)

    /** Total pixels we allow ourselves in one update for a screen of [screenPx] pixels. */
    fun budgetPx(screenPx: Long): Long = screenPx * 3 / 4

    /**
     * Per-image caps for an update holding [stillImages] still bitmaps (day and night counted
     * separately) and [uniqueFrames] distinct animation frames (0 when nothing animates).
     */
    fun plan(screenPx: Long, stillImages: Int, uniqueFrames: Int): Plan {
        val budget = budgetPx(screenPx.coerceAtLeast(MIN_SCREEN_PX)).toDouble()
        val animShare = if (uniqueFrames > 0) budget * (if (stillImages > 0) ANIMATION_SHARE else 1.0) else 0.0
        val stillShare = budget - animShare
        val perStill = if (stillImages > 0) minOf(STILL_MAX_PX.toDouble(), stillShare / stillImages) else STILL_MAX_PX.toDouble()
        val perFrame = if (uniqueFrames > 0) minOf(FRAME_MAX_PX.toDouble(), animShare / uniqueFrames) else FRAME_MAX_PX.toDouble()
        return Plan(perStill.toInt(), perFrame.toInt())
    }

    /**
     * Pixels per dp for a drawing shown at [widthDp] × [heightDp] on a [density] screen, lowered
     * uniformly so the bitmap stays within [maxPx].
     */
    fun pxPerDp(widthDp: Float, heightDp: Float, density: Float, maxPx: Int): Float {
        val fit = CanvasGeometry.fitScale(widthDp.toDouble() * density, heightDp.toDouble() * density, maxPx.toDouble())
        return (density * fit).toFloat().coerceAtLeast(0.05f)
    }

    /** Guards against a launcher or test reporting no screen at all. */
    private const val MIN_SCREEN_PX = 720L * 1280L
}
