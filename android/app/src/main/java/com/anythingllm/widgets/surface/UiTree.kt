package com.anythingllm.widgets.surface

import android.util.Log
import com.anythingllm.widgets.WIDGET_ICON_NAMES
import com.anythingllm.widgets.WidgetLimits
import com.anythingllm.widgets.canvas.CanvasCommand
import com.anythingllm.widgets.canvas.CanvasCommands
import com.anythingllm.widgets.runtime.WidgetLinks
import org.json.JSONArray
import org.json.JSONObject

/*
 * The saved layout tree, read into plain Kotlin before anything is composed. Compose cannot catch
 * an exception thrown while drawing a node, so every check that could fail happens here instead: a
 * node that does not parse is dropped and its siblings still draw. The trees were validated when
 * they were saved, so dropping should only ever hit trees written by an older validator.
 *
 * The in-app preview reads trees with a copy of these rules, src/components/WidgetPreview/uiTree.ts.
 */

enum class UiAlign { START, CENTER, END }

sealed class UiNode {
    /** Takes a share of the leftover main-axis space of its parent row or column. */
    open val fills: Boolean get() = false

    data class Stack(
        val kind: Kind,
        val children: List<UiNode>,
        val gap: Int,
        val align: UiAlign,
        /** Null when the node sets none; the root then gets [UiDefaults.ROOT_PADDING]. */
        val padding: Int?,
        val bg: String?,
        val radius: Int,
        val fill: Boolean,
        /** Whether the script set `align`: centring a root stack leaves an explicit choice alone. */
        val alignSet: Boolean = false,
        val tap: UiTap? = null,
        /** Root only: a drawing that covers the whole widget behind the content, outside the padding and the fit. */
        val backdrop: Canvas? = null,
    ) : UiNode() {
        enum class Kind { VERTICAL, HORIZONTAL, LAYERED }
        override val fills get() = fill
    }

    data class ListNode(val children: List<UiNode>, val gap: Int) : UiNode()

    data class Spacer(val size: Int, val fill: Boolean) : UiNode() {
        override val fills get() = fill
    }

    data class Text(
        val value: String,
        val size: Float,
        val weight: Weight,
        val mono: Boolean,
        val color: String?,
        val maxLines: Int?,
        val align: UiAlign?,
        val tap: UiTap? = null,
    ) : UiNode() {
        enum class Weight { NORMAL, MEDIUM, BOLD }
    }

    data class Icon(val name: String, val size: Int, val color: String?, val tap: UiTap? = null) : UiNode()

    /** [scale] multiplies the bar's fixed thickness; set only by [UiFit]. */
    data class Progress(val value: Float, val color: String?, val trackColor: String?, val scale: Float = 1f) : UiNode()

    data class Button(
        val label: String?,
        val icon: String?,
        val tap: UiTap,
        val bg: String?,
        val color: String?,
        val radius: Int,
        /** Multiplies the button's built-in padding, icon and label sizes; set only by [UiFit]. */
        val scale: Float = 1f,
    ) : UiNode()

    data class Timer(
        val countDown: Boolean,
        val at: Long,
        val running: Boolean,
        val pausedMs: Long,
        val size: Float,
        val color: String?,
    ) : UiNode()

    /**
     * A recorded drawing. [frames] are decoded commands; [frameKeys] identify each frame's content
     * for the bitmap cache. Identity matters: the snapshot maps each instance to its bitmaps.
     */
    class Canvas(
        val widthDp: Float,
        val heightDp: Float,
        val frames: List<List<CanvasCommand>>,
        val frameKeys: List<String>,
        /** Set only when the node animates and has more than one frame. */
        val durationMs: Int?,
        val fill: Boolean,
        val tap: UiTap?,
        /**
         * Shown at [widthDp] × [heightDp] times this. The drawing's own coordinates stay in the
         * unscaled size, so only the displayed size changes; set only by [UiFit].
         */
        val scale: Float = 1f,
        /** The parsed node this is a scaled copy of. Bitmaps are made for, and looked up by, that one. */
        private val origin: Canvas? = null,
    ) : UiNode() {
        override val fills get() = fill
        val animated: Boolean get() = durationMs != null && frames.size > 1
        val frameMs: Int get() = durationMs?.let { CanvasCommands.frameMs(it.toDouble(), frames.size) } ?: 0
        val source: Canvas get() = origin ?: this

        fun scaled(factor: Float) = Canvas(widthDp, heightDp, frames, frameKeys, durationMs, fill, tap, scale * factor, source)
    }

    /** Space between two children of a stack with `gap`. Not a tree node. */
    data class Gap(val size: Int) : UiNode()

    /**
     * Part of a row or column that had to be split because Glance draws at most
     * [UiLayout.MAX_CHILDREN] children per container. Same direction as its parent.
     */
    data class Group(val vertical: Boolean, val children: List<UiNode>, val align: UiAlign) : UiNode() {
        override val fills get() = children.any { it.fills }
    }
}

/**
 * A tap: open [url], or run the script's onAction with [actionId] and the payload ([payloadJson], as
 * JSON text, null when there is none).
 */
data class UiTap(val actionId: String?, val payloadJson: String?, val url: String?)

/** Defaults from the contract's "Layout tree" section, shared with the in-app preview. */
object UiDefaults {
    const val TEXT_SIZE = 14f
    const val ICON_SIZE = 20
    const val BUTTON_RADIUS = 12
    const val ROOT_PADDING = 12
}

object UiTree {
    private const val TAG = "WidgetUiTree"
    private val ICONS = WIDGET_ICON_NAMES.toSet()

    /** Parses saved tree JSON. Null when the root itself cannot be read. */
    fun parse(json: String?): UiNode? {
        if (json.isNullOrBlank()) return null
        return try {
            node(JSONObject(json))
        } catch (e: Exception) {
            Log.w(TAG, "Saved tree could not be read", e)
            null
        }
    }

    fun node(o: JSONObject): UiNode? = try {
        when (o.optString("type")) {
            "vstack" -> stack(o, UiNode.Stack.Kind.VERTICAL)
            "hstack" -> stack(o, UiNode.Stack.Kind.HORIZONTAL)
            "zstack" -> stack(o, UiNode.Stack.Kind.LAYERED)
            "list" -> UiNode.ListNode(children(o), dp(o, "gap"))
            "spacer" -> UiNode.Spacer(dp(o, "size"), o.optBoolean("fill", false))
            "text" -> text(o)
            "icon" -> icon(o)
            "progress" -> UiNode.Progress(
                (number(o, "value") ?: 0.0).toFloat().coerceIn(0f, 1f),
                color(o, "color"),
                color(o, "trackColor"),
            )
            "button" -> button(o)
            "timer" -> timer(o)
            "canvas" -> canvas(o)
            else -> null
        }
    } catch (e: Exception) {
        // One bad node must not take the rest of the widget down with it.
        Log.w(TAG, "Skipped a node that could not be read", e)
        null
    }

    private fun stack(o: JSONObject, kind: UiNode.Stack.Kind) = UiNode.Stack(
        kind = kind,
        children = children(o),
        gap = if (kind == UiNode.Stack.Kind.LAYERED) 0 else dp(o, "gap"),
        align = align(o) ?: UiAlign.START,
        padding = number(o, "padding")?.toInt()?.coerceIn(0, 1000),
        bg = color(o, "bg"),
        radius = dp(o, "radius"),
        fill = o.optBoolean("fill", false),
        alignSet = align(o) != null,
        tap = tap(o),
        backdrop = (o.opt("backdrop") as? JSONObject)?.let(::canvas),
    )

    private fun children(o: JSONObject): List<UiNode> {
        val arr = o.optJSONArray("children") ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i -> (arr.opt(i) as? JSONObject)?.let(::node) }
    }

    private fun text(o: JSONObject): UiNode? {
        val value = when (val v = o.opt("value")) {
            is String -> v
            is Number -> v.toString()
            else -> return null
        }
        return UiNode.Text(
            value = value,
            size = (number(o, "size") ?: UiDefaults.TEXT_SIZE.toDouble()).toFloat().coerceIn(1f, 200f),
            weight = when (o.optString("weight")) {
                "bold" -> UiNode.Text.Weight.BOLD
                "medium" -> UiNode.Text.Weight.MEDIUM
                else -> UiNode.Text.Weight.NORMAL
            },
            mono = o.optBoolean("mono", false),
            color = color(o, "color"),
            maxLines = number(o, "maxLines")?.toInt()?.takeIf { it > 0 },
            align = align(o),
            tap = tap(o),
        )
    }

    private fun icon(o: JSONObject): UiNode? {
        val name = o.optString("name").takeIf { it in ICONS } ?: return null
        return UiNode.Icon(name, number(o, "size")?.toInt()?.coerceIn(1, 400) ?: UiDefaults.ICON_SIZE, color(o, "color"), tap(o))
    }

    private fun button(o: JSONObject): UiNode? {
        val tap = tap(o) ?: return null
        val label = (o.opt("label") as? String)?.takeIf { it.isNotEmpty() }
        val icon = (o.opt("icon") as? String)?.takeIf { it in ICONS }
        if (label == null && icon == null) return null
        return UiNode.Button(label, icon, tap, color(o, "bg"), color(o, "color"), number(o, "radius")?.toInt()?.coerceAtLeast(0) ?: UiDefaults.BUTTON_RADIUS)
    }

    private fun canvas(o: JSONObject): UiNode.Canvas? {
        val w = number(o, "width")?.toFloat()?.coerceIn(1f, WidgetLimits.CANVAS_MAX_DP.toFloat()) ?: return null
        val h = number(o, "height")?.toFloat()?.coerceIn(1f, WidgetLimits.CANVAS_MAX_DP.toFloat()) ?: return null
        val raw = CanvasCommands.frames(o)?.takeIf { it.isNotEmpty() } ?: return null
        val duration = (o.opt("animate") as? JSONObject)?.let { number(it, "durationMs") }?.toInt()?.coerceIn(1, 10_000)
        return UiNode.Canvas(
            widthDp = w,
            heightDp = h,
            frames = raw.map { CanvasCommands.decodeFrame(it) },
            frameKeys = raw.map { contentKey(it.toString()) },
            durationMs = duration?.takeIf { raw.size > 1 },
            fill = o.optBoolean("fill", false),
            tap = tap(o),
        )
    }

    /** 64-bit FNV-1a of [s], as hex: a cache key for a frame's content. */
    fun contentKey(s: String): String {
        var h = -0x340d631b7bdddcdbL
        for (ch in s) {
            h = h xor ch.code.toLong()
            h *= 0x100000001b3L
        }
        return java.lang.Long.toHexString(h)
    }

    /** What tapping [o] does, or null when it is not tappable. A link wins over an action. */
    private fun tap(o: JSONObject): UiTap? {
        val url = (o.opt("url") as? String)?.let(WidgetLinks::parse)
        val actionId = (o.opt("actionId") as? String)?.takeIf { it.isNotEmpty() }
        return when {
            url != null -> UiTap(null, null, url)
            actionId != null -> UiTap(actionId, payload(o.opt("payload")), null)
            else -> null
        }
    }

    private fun payload(p: Any?): String? = when (p) {
        null -> null
        JSONObject.NULL -> "null"
        is String -> JSONObject.quote(p)
        is JSONObject, is JSONArray, is Number, is Boolean -> p.toString()
        else -> null
    }

    private fun timer(o: JSONObject): UiNode? {
        val at = number(o, "at")?.toLong() ?: return null
        return UiNode.Timer(
            countDown = o.optString("mode") == "down",
            at = at,
            running = o.optBoolean("running", false),
            pausedMs = number(o, "pausedMs")?.toLong() ?: 0L,
            size = (number(o, "size") ?: UiDefaults.TEXT_SIZE.toDouble()).toFloat().coerceIn(1f, 200f),
            color = color(o, "color"),
        )
    }

    private fun number(o: JSONObject, key: String): Double? = (o.opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() }

    private fun dp(o: JSONObject, key: String): Int = number(o, key)?.toInt()?.coerceIn(0, 1000) ?: 0

    private fun color(o: JSONObject, key: String): String? = o.opt(key) as? String

    private fun align(o: JSONObject): UiAlign? = when (o.optString("align")) {
        "start" -> UiAlign.START
        "center" -> UiAlign.CENTER
        "end" -> UiAlign.END
        else -> null
    }
}

/** How a row or column's children are laid out once gaps are added. */
object UiLayout {
    /** Glance truncates a Row, Column or Box beyond this many children (logged, not thrown). */
    const val MAX_CHILDREN = 10

    /**
     * Children that take a share of the leftover main axis instead of their own size. Besides
     * `fill`, lists, and progress bars in a row, that is anything that would otherwise stretch along
     * the main axis: Glance turns a container around a stretching child into a full-size one, and
     * an unweighted full-size child pushes every sibling after it out of the widget.
     */
    fun weighted(node: UiNode, axis: UiAxis): Boolean = when {
        axis == UiAxis.NONE -> false
        node is UiNode.Group -> node.children.any { weighted(it, axis) }
        node.fills || hasFillCanvas(node) -> true
        axis == UiAxis.COLUMN -> node is UiNode.ListNode
        else -> node is UiNode.Progress || stretchesWidth(node)
    }

    /** Spans the width of a column it is in: aligned text, a progress bar, a row that [spreads], or a stack around one. */
    fun stretchesWidth(node: UiNode): Boolean = when (node) {
        is UiNode.Progress -> true
        is UiNode.Text -> node.align != null && node.align != UiAlign.START
        // Aligned text inside a row only shares out the row's own width; it does not widen the row.
        is UiNode.Stack -> if (node.kind == UiNode.Stack.Kind.HORIZONTAL) spreads(node) else node.children.any(::stretchesWidth)
        is UiNode.Group -> node.vertical
        else -> false
    }

    /**
     * A row whose children ask for leftover width (`fill`, a progress bar), or a stack around one.
     * Sized to its content such a row has nothing left over to hand out, and its children bunch up at
     * the start, so it must take the full width.
     */
    fun spreads(node: UiNode): Boolean = when (node) {
        is UiNode.Progress -> true
        is UiNode.Stack -> node.children.any { (node.kind == UiNode.Stack.Kind.HORIZONTAL && it.fills) || spreads(it) }
        else -> false
    }

    /**
     * A `fill` canvas somewhere inside. Its image has no size of its own to fall back on, so every
     * container down to it must have a definite size. In a zstack `fill` does nothing.
     */
    fun hasFillCanvas(node: UiNode): Boolean = when (node) {
        is UiNode.Stack -> node.children.any { (it is UiNode.Canvas && it.fill && node.kind != UiNode.Stack.Kind.LAYERED) || hasFillCanvas(it) }
        is UiNode.Group -> node.children.any { (it is UiNode.Canvas && it.fill) || hasFillCanvas(it) }
        else -> false
    }

    /**
     * The children of a row or column with gap spacers between them. When that is more than
     * [MAX_CHILDREN], each spacer is grouped with the child after it instead, which brings the count
     * back to the number of children (the validator allows at most [MAX_CHILDREN]). One child per
     * group also keeps `fill` fair: every filling child still gets one equal share of the space.
     */
    fun mainAxisItems(children: List<UiNode>, gap: Int, vertical: Boolean, align: UiAlign): List<UiNode> {
        if (gap <= 0 || children.size < 2) return children
        if (children.size * 2 - 1 <= MAX_CHILDREN) {
            return children.flatMapIndexed { i, child -> if (i > 0) listOf(UiNode.Gap(gap), child) else listOf(child) }
        }
        return children.mapIndexed { i, child -> if (i > 0) UiNode.Group(vertical, listOf(UiNode.Gap(gap), child), align) else child }
    }
}

/** `m:ss`, or `h:mm:ss` from an hour up: the same text as `formatTimerMs` in the in-app preview. */
fun formatTimerMs(ms: Long): String {
    val totalSeconds = (ms / 1000).coerceAtLeast(0)
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    val ss = seconds.toString().padStart(2, '0')
    return if (hours > 0) "$hours:${minutes.toString().padStart(2, '0')}:$ss" else "$minutes:$ss"
}
