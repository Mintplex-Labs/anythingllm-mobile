package com.anythingllm.widgets.surface

import android.content.Context
import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.util.LruCache
import android.widget.RemoteViews
import com.anythingllm.R
import com.anythingllm.widgets.canvas.CanvasBudget
import com.anythingllm.widgets.canvas.CanvasCommands
import com.anythingllm.widgets.canvas.CanvasPalette
import com.anythingllm.widgets.canvas.CanvasRasterizer
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.IdentityHashMap
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** Bitmaps for one canvas node, ready to put in RemoteViews. */
sealed class CanvasArt {
    /** The resting image. [night] is set only when the drawing uses a token that differs in dark mode. */
    class Still(val day: Bitmap, val night: Bitmap?) : CanvasArt()

    /** Frames to play once; [variant] alternates per play so each play inflates a fresh flipper. */
    class Animated(val frames: List<Bitmap>, val frameMs: Int, val variant: Int) : CanvasArt()
}

/**
 * Turns the canvas nodes of a copy's tree into bitmaps. Runs while the snapshot loads, on an IO
 * thread: Glance composes on the main thread, so composition only wraps bitmaps made here.
 */
object CanvasArtwork {
    private const val TAG = "CanvasArtwork"

    /**
     * Bitmaps by content, size and palette. RemoteViews keeps one copy per Bitmap object, so
     * handing out the same object for an unchanged frame also keeps updates small. Never recycled:
     * a bitmap may still be referenced by a RemoteViews in flight when it is evicted.
     */
    private val cache = object : LruCache<String, Bitmap>(CACHE_BYTES) {
        override fun sizeOf(key: String, value: Bitmap) = value.allocationByteCount
    }
    private const val CACHE_BYTES = 24 * 1024 * 1024

    /**
     * Prepares every canvas in [tree] for a copy of [widthDp] × [heightDp]. The animated canvas
     * plays only when [CanvasPlays] says this draw follows a tap on this copy.
     *
     * [tree] is the parsed, unscaled tree; the map is keyed by its nodes, which scaled copies find
     * through [UiNode.Canvas.source]. [contentScale] is the largest fit factor ([UiFit]) the copy is
     * drawn at, so a canvas grown to fit is drawn at its grown size instead of being stretched.
     */
    fun prepare(
        context: Context,
        appWidgetId: Int,
        tree: UiNode,
        widthDp: Int,
        heightDp: Int,
        mayAnimate: Boolean,
        contentScale: Float = 1f,
    ): Map<UiNode.Canvas, CanvasArt> {
        val placed = ArrayList<Pair<UiNode.Canvas, Float>>()
        collect(tree, null, widthDp.toFloat(), heightDp.toFloat(), contentScale, placed)
        if (placed.isEmpty()) return emptyMap()
        val (day, night) = WidgetColors.canvasPalettes(context)
        val metrics = Resources.getSystem().displayMetrics
        val density = context.resources.displayMetrics.density
        val screenPx = metrics.widthPixels.toLong() * metrics.heightPixels

        val playing = placed.firstOrNull { it.first.animated }?.first?.takeIf { mayAnimate }?.let { node ->
            CanvasPlays.current(context, appWidgetId, node)?.let { node to it }
        }
        val themed = placed.associate { (node, _) -> node to dependsOnTheme(node, day, night) }
        val stills = placed.filter { it.first !== playing?.first }.map { (node, _) -> if (themed[node] == true) 2 else 1 }.sum()
        val uniqueFrames = playing?.first?.frameKeys?.toSet()?.size ?: 0
        val plan = CanvasBudget.plan(screenPx, stills, uniqueFrames)

        val out = IdentityHashMap<UiNode.Canvas, CanvasArt>()
        for ((node, displayScale) in placed) {
            try {
                if (playing != null && node === playing.first) {
                    val scale = CanvasBudget.pxPerDp(node.widthDp * displayScale, node.heightDp * displayScale, density, plan.perFramePx) * displayScale
                    out[node] = CanvasArt.Animated(node.frames.indices.map { bitmap(node, it, scale, day) }, node.frameMs, playing.second)
                } else {
                    val scale = CanvasBudget.pxPerDp(node.widthDp * displayScale, node.heightDp * displayScale, density, plan.perStillPx) * displayScale
                    val last = node.frames.lastIndex
                    out[node] = CanvasArt.Still(bitmap(node, last, scale, day), if (themed[node] == true) bitmap(node, last, scale, night) else null)
                }
            } catch (e: Exception) {
                Log.w(TAG, "Could not draw a canvas of widget copy $appWidgetId", e)
            }
        }
        return out
    }

    /** Still images for a tree outside any copy (the pin dialog preview). */
    fun prepareStill(context: Context, tree: UiNode, widthDp: Int, heightDp: Int, contentScale: Float = 1f): Map<UiNode.Canvas, CanvasArt> =
        prepare(context, appWidgetId = -1, tree, widthDp, heightDp, mayAnimate = false, contentScale)

    /**
     * Canvas nodes with the scale they are shown at relative to their own size: the fit factor, or
     * the fit into the copy for a `fill` canvas in a row, column or at the root. In a zstack `fill`
     * has no size to fill (the preview then uses the node's own size), so it is the fit factor too.
     */
    private fun collect(node: UiNode, parent: UiNode?, w: Float, h: Float, contentScale: Float, out: MutableList<Pair<UiNode.Canvas, Float>>) {
        when (node) {
            is UiNode.Canvas -> {
                val canFill = node.fill && (parent == null || (parent is UiNode.Stack && parent.kind != UiNode.Stack.Kind.LAYERED) || parent is UiNode.Group)
                val scale = if (canFill) min(w / node.widthDp, h / node.heightDp).coerceIn(0.25f, 4f) else contentScale
                out.add(node to scale)
            }
            is UiNode.Stack -> {
                // Covers the widget, so it is drawn at the larger of the two fits.
                node.backdrop?.let { out.add(it to max(w / it.widthDp, h / it.heightDp).coerceIn(0.25f, 4f)) }
                node.children.forEach { collect(it, node, w, h, contentScale, out) }
            }
            is UiNode.ListNode -> node.children.forEach { collect(it, node, w, h, contentScale, out) }
            is UiNode.Group -> node.children.forEach { collect(it, node, w, h, contentScale, out) }
            else -> Unit
        }
    }

    private fun dependsOnTheme(node: UiNode.Canvas, day: CanvasPalette, night: CanvasPalette): Boolean {
        val frame = node.frames.lastOrNull() ?: return false
        return CanvasCommands.colors(frame).any { day.resolve(it) != night.resolve(it) }
    }

    private fun bitmap(node: UiNode.Canvas, index: Int, pxPerDp: Float, palette: CanvasPalette): Bitmap {
        val w = max(1, ceil(node.widthDp * pxPerDp).toInt())
        val h = max(1, ceil(node.heightDp * pxPerDp).toInt())
        val key = "${node.frameKeys[index]}:$w:$h:${palette.hashCode()}"
        cache.get(key)?.let { return it }
        val drawn = CanvasRasterizer.render(node.frames[index], node.widthDp, node.heightDp, w / node.widthDp, palette)
        // RemoteViews copies a mutable bitmap into shared memory every time it is sent; do it once.
        val shared = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) drawn.asShared() else drawn
        cache.put(key, shared)
        return shared
    }
}

/**
 * Which copy plays its animation, and when. A tap's render marks the copy ([request]); the next
 * snapshot whose tree has an animated canvas starts a play and schedules the redraw that settles
 * it on the static last frame. Every snapshot during the play gets the same frames and variant, so
 * a recomposition mid-play reapplies the same flipper instead of restarting it.
 */
object CanvasPlays {
    private const val TAG = "CanvasPlays"

    /** A tap's render must reach a snapshot within this long, or it is not the one to animate. */
    private const val REQUEST_TTL_MS = 15_000L

    /** Compositions this long past the end still get the flipper (the launcher applies updates late). */
    private const val ACTIVE_GRACE_MS = 300L

    /** The settling redraw comes after the grace, so it always draws the still image. */
    private const val SETTLE_DELAY_MS = 700L

    private class Play(val treeKey: String, val startedAt: Long, val durationMs: Int, val variant: Int)

    private val requests = HashMap<Int, Long>()
    private val plays = HashMap<Int, Play>()
    private val failed = HashMap<Int, String>()
    private var variants = 0

    /** A tap on [appWidgetId] rendered successfully: its next draw may animate. */
    @Synchronized
    fun request(appWidgetId: Int) {
        requests[appWidgetId] = SystemClock.elapsedRealtime()
        failed.remove(appWidgetId)
    }

    /** The variant of the play to draw for [node] now, or null to draw the still image. */
    fun current(context: Context, appWidgetId: Int, node: UiNode.Canvas): Int? {
        val now = SystemClock.elapsedRealtime()
        val duration = node.durationMs ?: return null
        val key = node.frameKeys.joinToString(",")
        val started = synchronized(this) {
            if (failed[appWidgetId] == key) return null
            plays[appWidgetId]?.let { p ->
                if (p.treeKey == key && now < p.startedAt + p.durationMs + ACTIVE_GRACE_MS) return p.variant
            }
            val requestedAt = requests.remove(appWidgetId) ?: return null
            if (now - requestedAt > REQUEST_TTL_MS) return null
            Play(key, now, duration, ++variants).also { plays[appWidgetId] = it }
        }
        val app = context.applicationContext
        surfaceScope.launch {
            delay(started.durationMs + SETTLE_DELAY_MS)
            try {
                AppWidgetSurface.updateCopies(app, listOf(appWidgetId))
            } catch (e: Exception) {
                Log.w(TAG, "Could not settle the animation of widget copy $appWidgetId", e)
            }
        }
        return started.variant
    }

    /**
     * Drawing the copy failed. When it was mid-play, the play is dropped for this tree and true is
     * returned so the caller redraws the still image.
     */
    @Synchronized
    fun fail(appWidgetId: Int): Boolean {
        val play = plays.remove(appWidgetId) ?: return false
        failed[appWidgetId] = play.treeKey
        return SystemClock.elapsedRealtime() < play.startedAt + play.durationMs + ACTIVE_GRACE_MS
    }

    @Synchronized
    fun forget(appWidgetId: Int) {
        requests.remove(appWidgetId)
        plays.remove(appWidgetId)
        failed.remove(appWidgetId)
    }
}

/**
 * RemoteViews for canvas art. An animation is a ViewFlipper of frames, which the launcher flips on
 * its own clock: a home screen widget has no per-frame callback, and pushing one update per frame
 * from our process is jittery and leaves a mid-animation frame up if the process dies.
 *
 * Verified in the platform sources (API 35): ViewFlipper is a @RemoteView; android:autoStart starts
 * it when attached; setFlipInterval is @RemotableViewMethod; with no in/out animation set,
 * ViewAnimator.showOnly just swaps visibility, so frames change cleanly. A ViewFlipper always loops
 * (AdapterViewFlipper forces mLoopViews = true too), so the play is wrapped: an outer flipper
 * switches from the inner frame flipper to copies of the last frame half a frame after the last
 * frame comes up (the inner flipper holds two extra copies of it, which absorbs drift between the
 * two timers), and its many last-frame children push any loop back by about half a minute.
 * [CanvasPlays] redraws the still image soon after the play, so the loop is only ever seen if our
 * process dies in that second. RemoteViews.addStableView reapplies a recomposition mid-play onto
 * the running flipper (same layout id), and alternating two identical layouts per play forces a
 * new inflation, so a new tap always starts from frame one.
 */
internal object CanvasViews {
    private const val INNER_PAD = 2
    private const val LOOP_TARGET_MS = 30_000
    private const val MIN_OUTER_PAD = 4
    private const val MAX_OUTER_PAD = 40

    fun still(context: Context, art: CanvasArt.Still, layout: Int = R.layout.widget_canvas_image): RemoteViews {
        val views = RemoteViews(context.packageName, layout)
        if (art.night != null) {
            // Picked by the launcher for its own night mode at apply time (API 31+).
            views.setIcon(R.id.widget_canvas_image, "setImageIcon", Icon.createWithBitmap(art.day), Icon.createWithBitmap(art.night))
        } else {
            views.setImageViewBitmap(R.id.widget_canvas_image, art.day)
        }
        return views
    }

    fun animated(context: Context, art: CanvasArt.Animated): RemoteViews {
        val pkg = context.packageName
        val frameMs = art.frameMs.coerceAtLeast(16)
        val last = art.frames.last()
        val inner = RemoteViews(pkg, R.layout.widget_canvas_frames)
        inner.setInt(R.id.widget_canvas_frames, "setFlipInterval", frameMs)
        inner.removeAllViews(R.id.widget_canvas_frames)
        (art.frames + List(INNER_PAD) { last }).forEachIndexed { i, bitmap ->
            inner.addStableView(R.id.widget_canvas_frames, image(pkg, bitmap), i)
        }
        val outerMs = art.frames.size * frameMs + frameMs / 2
        val pads = (LOOP_TARGET_MS / outerMs).coerceIn(MIN_OUTER_PAD, MAX_OUTER_PAD)
        val layout = if (art.variant % 2 == 0) R.layout.widget_canvas_anim_a else R.layout.widget_canvas_anim_b
        val outer = RemoteViews(pkg, layout)
        outer.setInt(R.id.widget_canvas_outer, "setFlipInterval", outerMs)
        outer.removeAllViews(R.id.widget_canvas_outer)
        outer.addStableView(R.id.widget_canvas_outer, inner, 0)
        repeat(pads) { outer.addStableView(R.id.widget_canvas_outer, image(pkg, last), it + 1) }
        return outer
    }

    private fun image(pkg: String, bitmap: Bitmap) = RemoteViews(pkg, R.layout.widget_canvas_image).apply {
        setImageViewBitmap(R.id.widget_canvas_image, bitmap)
    }
}
