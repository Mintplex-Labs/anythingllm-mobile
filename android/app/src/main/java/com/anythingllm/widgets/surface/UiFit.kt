package com.anythingllm.widgets.surface

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/*
 * Fitting a layout tree to the copy it is drawn in. RemoteViews cannot measure or scale a view
 * tree, and the launcher does the real layout, so the host never learns how big the content turned
 * out. Every size in a tree is explicit, though, so the host estimates the content's size before
 * drawing and multiplies every size by one factor when it would not fit (or would look lost).
 * Pure Kotlin, no Android types. The in-app preview fits with a copy of these rules in
 * src/components/WidgetPreview/uiFit.ts: change both together, and the cases both are tested
 * against (src/test/resources/widgets/fit-cases.json).
 */

/** An estimated size in dp. */
data class UiSize(val width: Float, val height: Float)

/** A tree ready to draw at one size: scaled, with the root padding and placement that go with it. */
class FittedTree(
    val root: UiNode,
    /** The root padding after scaling; the root's own `padding` (or the default) times [factor]. */
    val rootPadding: Int,
    val factor: Float,
    /** Centre the content block in the widget instead of packing it at the top start. */
    val centre: Boolean,
    /** Content would not fit even at [UiFit.MIN_FACTOR]; it is drawn at that factor and may clip. */
    val clipped: Boolean,
) {
    companion object {
        /** The tree as the script returned it, placed as before fitting existed. */
        fun unscaled(root: UiNode) = FittedTree(root, UiFit.rootPadding(root), 1f, centre = false, clipped = false)
    }
}

/**
 * Advance widths of Roboto (the platform's default sans), in em. The same table as `WIDTHS` in
 * CanvasRecorder's script, which gives scripts `measureText`, so both agree on how wide text is.
 */
object UiTextMetrics {
    /** One line's height per em of font size: Roboto's ascent plus descent (1.17) rounded up. */
    const val LINE_HEIGHT = 1.2f

    /** TextView's default font padding adds the font's top and bottom overshoot once per block. */
    const val FONT_PADDING = 0.15f

    /** Launcher fonts (One UI's in particular) run a little wider than Roboto. */
    const val WIDTH_SLACK = 1.05f

    const val BOLD_WIDTH = 1.06f
    const val MEDIUM_WIDTH = 1.03f
    const val MONO_WIDTH = 0.6f
    const val WIDE_WIDTH = 1f
    const val EMOJI_WIDTH = 1.2f
    const val DEFAULT_WIDTH = 0.56f

    private val WIDTHS: Map<Char, Float> = mapOf(
        ' ' to 0.25f, '!' to 0.26f, '"' to 0.32f, '#' to 0.62f, '%' to 0.73f, '&' to 0.62f, '\'' to 0.17f, '(' to 0.34f,
        ')' to 0.34f, '*' to 0.43f, '+' to 0.57f, ',' to 0.2f, '-' to 0.28f, '.' to 0.26f, '/' to 0.41f, ':' to 0.24f,
        ';' to 0.21f, '<' to 0.51f, '=' to 0.55f, '>' to 0.51f, '?' to 0.47f, '@' to 0.9f, '[' to 0.27f, ']' to 0.27f,
        '_' to 0.45f, '|' to 0.24f,
        'A' to 0.65f, 'B' to 0.62f, 'C' to 0.65f, 'D' to 0.66f, 'E' to 0.57f, 'F' to 0.56f, 'G' to 0.68f, 'H' to 0.71f,
        'I' to 0.27f, 'J' to 0.55f, 'K' to 0.63f, 'L' to 0.54f, 'M' to 0.87f, 'N' to 0.71f, 'O' to 0.69f, 'P' to 0.63f,
        'Q' to 0.69f, 'R' to 0.62f, 'S' to 0.59f, 'T' to 0.6f, 'U' to 0.65f, 'V' to 0.64f, 'W' to 0.89f, 'X' to 0.63f,
        'Y' to 0.6f, 'Z' to 0.6f,
        'a' to 0.54f, 'b' to 0.56f, 'c' to 0.52f, 'd' to 0.56f, 'e' to 0.53f, 'f' to 0.35f, 'g' to 0.56f, 'h' to 0.55f,
        'i' to 0.24f, 'j' to 0.24f, 'k' to 0.51f, 'l' to 0.24f, 'm' to 0.88f, 'n' to 0.55f, 'o' to 0.57f, 'p' to 0.56f,
        'q' to 0.57f, 'r' to 0.34f, 's' to 0.52f, 't' to 0.33f, 'u' to 0.55f, 'v' to 0.48f, 'w' to 0.75f, 'x' to 0.5f,
        'y' to 0.47f, 'z' to 0.5f,
    )

    /** Width in dp of one line of [text] at [sizeDp] (already in dp, font scale applied). */
    fun width(text: String, sizeDp: Float, weight: UiNode.Text.Weight, mono: Boolean): Float {
        var em = 0f
        var i = 0
        while (i < text.length) {
            val ch = text[i]
            when {
                ch.isHighSurrogate() -> {
                    em += EMOJI_WIDTH
                    i++
                }
                ch.code >= 0x2E80 -> em += WIDE_WIDTH
                mono -> em += MONO_WIDTH
                else -> em += WIDTHS[ch] ?: DEFAULT_WIDTH
            }
            i++
        }
        if (!mono) {
            em *= when (weight) {
                UiNode.Text.Weight.BOLD -> BOLD_WIDTH
                UiNode.Text.Weight.MEDIUM -> MEDIUM_WIDTH
                UiNode.Text.Weight.NORMAL -> 1f
            }
        }
        return em * sizeDp * WIDTH_SLACK
    }

    /** Height in dp of [lines] lines at [sizeDp]. */
    fun height(lines: Int, sizeDp: Float): Float = sizeDp * (LINE_HEIGHT * lines + FONT_PADDING)

    /**
     * Lines [text] takes when wrapped at [wrapDp]: greedy word wrap per paragraph, and a word wider
     * than a line breaks across lines, as TextView does.
     */
    fun lines(text: String, sizeDp: Float, weight: UiNode.Text.Weight, mono: Boolean, wrapDp: Float): Int {
        val space = width(" ", sizeDp, weight, mono)
        var total = 0
        for (paragraph in text.split('\n')) {
            var lines = 1
            var used = 0f
            for (word in paragraph.split(' ')) {
                if (word.isEmpty()) {
                    used += space
                    continue
                }
                val w = width(word, sizeDp, weight, mono)
                if (used > 0f && used + space + w <= wrapDp) {
                    used += space + w
                    continue
                }
                if (used > 0f) lines++
                var rest = w
                while (rest > wrapDp) {
                    lines++
                    rest -= wrapDp
                }
                used = rest
            }
            total += lines
        }
        return total
    }
}

/** Which way the parent lays out a node, for the choices that depend on it (as in [TreeRenderer]). */
enum class UiAxis { ROW, COLUMN, NONE }

/**
 * Estimates the natural size of a tree, following the rules [TreeRenderer] draws with. Sizes in a
 * tree are dp, text sizes sp; [fontScale] turns sp into dp. Errs large: an estimate that is too big
 * only shrinks content a little, one that is too small lets it clip.
 */
class UiMeasure(private val fontScale: Float, private val nowMs: Long) {
    /** Lines each text took in the last [root] call, in measuring order. */
    val lineCounts: List<Int> get() = counts
    private val counts = ArrayList<Int>()

    /** The whole widget content, root padding included, laid out in [widthDp]. */
    fun root(node: UiNode, widthDp: Float): UiSize {
        counts.clear()
        val pad = UiFit.rootPadding(node).toFloat()
        val inner = max(0f, widthDp - 2 * pad)
        val content = when (node) {
            is UiNode.Stack -> stackContent(node, inner)
            // Root canvases are centred; a filling one scales into whatever is left.
            is UiNode.Canvas -> if (node.fill) UiSize(FILL_MIN_DP, FILL_MIN_DP) else measure(node, inner, UiAxis.NONE)
            else -> measure(node, inner, UiAxis.NONE)
        }
        return UiSize(content.width + 2 * pad, content.height + 2 * pad)
    }

    fun measure(node: UiNode, availW: Float, parent: UiAxis): UiSize = when (node) {
        is UiNode.Stack -> {
            val pad = (node.padding ?: 0).toFloat()
            val content = stackContent(node, max(0f, availW - 2 * pad))
            UiSize(content.width + 2 * pad, content.height + 2 * pad)
        }
        is UiNode.Group -> linear(node.vertical, node.children, 0, availW)
        is UiNode.ListNode -> {
            // A list scrolls within whatever height it gets; it needs room for one row, not all.
            val rows = node.children.map { measure(it, availW, UiAxis.COLUMN) }
            UiSize(rows.maxOfOrNull { it.width } ?: 0f, rows.firstOrNull()?.height ?: 0f)
        }
        is UiNode.Spacer -> {
            val s = node.size.toFloat()
            when {
                node.fill && parent != UiAxis.NONE -> UiSize(0f, 0f)
                parent == UiAxis.ROW -> UiSize(s, 0f)
                parent == UiAxis.COLUMN -> UiSize(0f, s)
                else -> UiSize(s, s)
            }
        }
        is UiNode.Gap -> if (parent == UiAxis.ROW) UiSize(node.size.toFloat(), 0f) else UiSize(0f, node.size.toFloat())
        is UiNode.Text -> text(node.value, node.size * fontScale, node.weight, node.mono, node.maxLines, availW)
        is UiNode.Icon -> UiSize(node.size.toFloat(), node.size.toFloat())
        is UiNode.Progress -> {
            val h = PROGRESS_HEIGHT_DP * node.scale
            // In a row the bar takes the leftover width; elsewhere it spans its column.
            if (parent == UiAxis.ROW) UiSize(FILL_MIN_DP, h) else UiSize(0f, h)
        }
        is UiNode.Button -> button(node)
        is UiNode.Timer -> {
            val ms = if (node.running) abs(nowMs - node.at) else node.pausedMs
            text(formatTimerMs(ms), node.size * fontScale, UiNode.Text.Weight.NORMAL, false, 1, Float.MAX_VALUE)
        }
        is UiNode.Canvas -> {
            if (node.fill && parent != UiAxis.NONE) UiSize(FILL_MIN_DP, FILL_MIN_DP)
            else UiSize(node.widthDp * node.scale, node.heightDp * node.scale)
        }
    }

    private fun stackContent(node: UiNode.Stack, innerW: Float): UiSize = when (node.kind) {
        UiNode.Stack.Kind.VERTICAL -> linear(true, node.children, node.gap, innerW)
        UiNode.Stack.Kind.HORIZONTAL -> linear(false, node.children, node.gap, innerW)
        UiNode.Stack.Kind.LAYERED -> {
            val sizes = node.children.take(UiLayout.MAX_CHILDREN).map { measure(it, innerW, UiAxis.NONE) }
            UiSize(sizes.maxOfOrNull { it.width } ?: 0f, sizes.maxOfOrNull { it.height } ?: 0f)
        }
    }

    /**
     * A row or column. Weighted children ([UiLayout.weighted]) share the leftover main axis equally, so
     * the container needs room for each of them at the size of the largest. A row hands its fixed
     * children what is left of its width in order, as LinearLayout does, then splits the rest.
     */
    private fun linear(vertical: Boolean, children: List<UiNode>, gap: Int, innerW: Float): UiSize {
        if (children.isEmpty()) return UiSize(0f, 0f)
        val gaps = if (gap > 0 && children.size > 1) gap.toFloat() * (children.size - 1) else 0f
        val axis = if (vertical) UiAxis.COLUMN else UiAxis.ROW
        val (flexible, fixed) = children.partition { UiLayout.weighted(it, axis) }
        if (vertical) {
            var height = gaps
            var width = 0f
            for (child in fixed) {
                val s = measure(child, innerW, axis)
                height += s.height
                width = max(width, s.width)
            }
            var share = 0f
            for (child in flexible) {
                val s = measure(child, innerW, axis)
                share = max(share, s.height)
                width = max(width, s.width)
            }
            return UiSize(width, height + share * flexible.size)
        }
        var used = 0f
        var height = 0f
        for (child in fixed) {
            val s = measure(child, max(0f, innerW - used - gaps), axis)
            used += s.width
            height = max(height, s.height)
        }
        var share = 0f
        if (flexible.isNotEmpty()) {
            val each = max(0f, innerW - used - gaps) / flexible.size
            for (child in flexible) {
                val s = measure(child, each, axis)
                share = max(share, s.width)
                height = max(height, s.height)
            }
        }
        return UiSize(used + gaps + share * flexible.size, height)
    }

    private fun text(value: String, sizeDp: Float, weight: UiNode.Text.Weight, mono: Boolean, maxLines: Int?, availW: Float): UiSize {
        val natural = value.split('\n').maxOf { UiTextMetrics.width(it, sizeDp, weight, mono) }
        // No narrower than one em: a squeezed TextView still shows a character per line.
        val wrap = max(availW, sizeDp)
        val lines = if (natural <= wrap) value.count { it == '\n' } + 1 else UiTextMetrics.lines(value, sizeDp, weight, mono, wrap)
        val shown = if (maxLines != null) min(lines, maxLines) else lines
        counts.add(lines)
        return UiSize(min(natural, wrap), UiTextMetrics.height(shown, sizeDp))
    }

    /** The same metrics [TreeRenderer] draws a button with: padding, 18 dp icon, 6 dp gap, 14 sp label. */
    private fun button(node: UiNode.Button): UiSize {
        val s = node.scale
        val padH = (if (node.label != null) BUTTON_PAD_LABEL_DP else BUTTON_PAD_ICON_DP) * s
        val padV = BUTTON_PAD_V_DP * s
        val icon = if (node.icon != null) BUTTON_ICON_DP * s else 0f
        val spacing = if (node.icon != null && node.label != null) BUTTON_ICON_GAP_DP * s else 0f
        val labelSize = BUTTON_TEXT_SP * s * fontScale
        val labelW = node.label?.let { UiTextMetrics.width(it, labelSize, UiNode.Text.Weight.MEDIUM, false) } ?: 0f
        val labelH = if (node.label != null) UiTextMetrics.height(1, labelSize) else 0f
        return UiSize(2 * padH + icon + spacing + labelW, 2 * padV + max(icon, labelH))
    }

    companion object {
        /** Main-axis room assumed for a filling canvas or a progress bar in a row: they take what is left. */
        const val FILL_MIN_DP = 24f

        const val PROGRESS_HEIGHT_DP = 6f
        const val BUTTON_PAD_LABEL_DP = 12f
        const val BUTTON_PAD_ICON_DP = 8f
        const val BUTTON_PAD_V_DP = 8f
        const val BUTTON_ICON_DP = 18f
        const val BUTTON_ICON_GAP_DP = 6f
        const val BUTTON_TEXT_SP = 14f
    }
}

object UiFit {
    /** Fit into this share of the copy, for what the estimate gets wrong. */
    const val MARGIN = 0.94f

    /**
     * The smallest factor, a judgement call: 14 sp body text becomes 10.5 sp and a 12 sp caption
     * 9 sp, which is about as small as a glance at a home screen can take. Past this it may clip.
     */
    const val MIN_FACTOR = 0.75f

    /** Content is grown only when it could grow at least this much: below that, centring is enough. */
    const val GROW_THRESHOLD = 1.15f

    /** The most content is grown: 14 sp to 18 sp, 40 sp to 52 sp. More and it reads as a different design. */
    const val MAX_FACTOR = 1.3f

    private const val SEARCH_STEPS = 16

    fun rootPadding(root: UiNode): Int = (root as? UiNode.Stack)?.padding ?: UiDefaults.ROOT_PADDING

    /**
     * Fits [tree] into a copy of [widthDp] × [heightDp]. Throws only on a tree the estimator cannot
     * handle; callers draw [FittedTree.unscaled] then.
     */
    fun fit(tree: UiNode, widthDp: Float, heightDp: Float, fontScale: Float, nowMs: Long): FittedTree {
        if (!(widthDp > 0f && heightDp > 0f && fontScale > 0f)) return FittedTree.unscaled(tree)
        val factor = factor(tree, widthDp, heightDp, fontScale, nowMs)
        val claims = claimsSpace(tree)
        return FittedTree(
            root = if (factor.value == 1f) tree else scale(tree, factor.value),
            rootPadding = scaled(rootPadding(tree), factor.value),
            factor = factor.value,
            // Centred content that overflows clips at both ends; at the start, at least the top shows.
            centre = tree is UiNode.Stack && !claims && !factor.clipped,
            clipped = factor.clipped,
        )
    }

    data class Factor(val value: Float, val clipped: Boolean)

    /**
     * Says what does not fit when [tree] overflows a widget of [widthDp] × [heightDp] even at
     * [MIN_FACTOR], for a dry run to pass on to the model; null when it fits. Forgives a small
     * overflow, because the estimate errs large.
     */
    fun overflow(tree: UiNode, widthDp: Int, heightDp: Int, nowMs: Long): String? {
        val room = heightDp - UiWatermark.reserve(tree)
        if (!factor(tree, widthDp.toFloat(), room.toFloat(), 1f, nowMs).clipped) return null
        val need = UiMeasure(1f, nowMs).root(tree, widthDp / MIN_FACTOR)
        val h = need.height * MIN_FACTOR
        val w = need.width * MIN_FACTOR
        return when {
            h > room * OVERFLOW_SLACK -> "the content is too tall and will be cut off: shrunk as far as it can be it needs about ${h.roundToInt()} dp and has $room"
            w > widthDp * OVERFLOW_SLACK -> "the content is too wide and will be cut off: shrunk as far as it can be it needs about ${w.roundToInt()} dp and has $widthDp"
            else -> null
        }
    }

    private const val OVERFLOW_SLACK = 1.04f

    fun factor(tree: UiNode, widthDp: Float, heightDp: Float, fontScale: Float, nowMs: Long): Factor {
        val measure = UiMeasure(fontScale, nowMs)
        // Scaling everything by f and laying out in W is the same as laying out unscaled in W / f.
        fun fits(f: Float): Boolean {
            val s = measure.root(tree, widthDp * MARGIN / f)
            return s.width * f <= widthDp * MARGIN && s.height * f <= heightDp * MARGIN
        }
        if (fits(1f)) {
            if (claimsSpace(tree)) return Factor(1f, false)
            val unscaled = measure.lineCounts.toList()
            // A label on one line must stay on one line: growing until the second of two columns
            // wraps its caption "fits", but reads worse than the size the script chose.
            fun grows(f: Float) = fits(f) && measure.lineCounts.withIndex().none { (i, n) -> n > 1 && unscaled[i] == 1 }
            if (!grows(GROW_THRESHOLD)) return Factor(1f, false)
            if (grows(MAX_FACTOR)) return Factor(MAX_FACTOR, false)
            return Factor(largest(GROW_THRESHOLD, MAX_FACTOR, ::grows), false)
        }
        if (!fits(MIN_FACTOR)) return Factor(MIN_FACTOR, true)
        return Factor(largest(MIN_FACTOR, 1f, ::fits), false)
    }

    /** The largest factor in [lo, hi] that fits, given that [lo] does; rounded down to a hundredth. */
    private fun largest(lo: Float, hi: Float, fits: (Float) -> Boolean): Float {
        var good = lo
        var bad = hi
        repeat(SEARCH_STEPS) {
            val mid = (good + bad) / 2
            if (fits(mid)) good = mid else bad = mid
        }
        // Rounding keeps a copy from redrawing at a slightly different size for the same input.
        return max(lo, floor(good * 100) / 100)
    }

    /**
     * Whether the script already made the content take the space: a filling root, a root list, a
     * direct child of the root that fills or is a list (or a progress bar in a root row), or a
     * filling canvas at any depth. Those trees are never grown or centred.
     */
    fun claimsSpace(root: UiNode): Boolean = when (root) {
        is UiNode.ListNode -> true
        is UiNode.Stack -> root.fill || UiLayout.hasFillCanvas(root) || when (root.kind) {
            UiNode.Stack.Kind.VERTICAL -> root.children.any { it.fills || it is UiNode.ListNode }
            UiNode.Stack.Kind.HORIZONTAL -> root.children.any { it.fills || it is UiNode.ListNode || it is UiNode.Progress }
            UiNode.Stack.Kind.LAYERED -> root.children.any { it.fills || it is UiNode.ListNode }
        }
        else -> root.fills
    }

    /** Every size in [node] times [f]. The root padding is not part of the node; see [FittedTree.rootPadding]. */
    fun scale(node: UiNode, f: Float): UiNode = when (node) {
        is UiNode.Stack -> node.copy(
            children = node.children.map { scale(it, f) },
            gap = scaled(node.gap, f),
            padding = node.padding?.let { scaled(it, f) },
            radius = scaled(node.radius, f),
        )
        is UiNode.ListNode -> node.copy(children = node.children.map { scale(it, f) }, gap = scaled(node.gap, f))
        is UiNode.Spacer -> node.copy(size = scaled(node.size, f))
        is UiNode.Text -> node.copy(size = node.size * f)
        is UiNode.Icon -> node.copy(size = scaled(node.size, f))
        is UiNode.Progress -> node.copy(scale = node.scale * f)
        is UiNode.Button -> node.copy(radius = scaled(node.radius, f), scale = node.scale * f)
        is UiNode.Timer -> node.copy(size = node.size * f)
        is UiNode.Canvas -> node.scaled(f)
        is UiNode.Gap -> node.copy(size = scaled(node.size, f))
        is UiNode.Group -> node.copy(children = node.children.map { scale(it, f) })
    }

    /** A dp size times [f], kept at 1 or more when it was set, so a thin rule does not vanish. */
    private fun scaled(dp: Int, f: Float): Int = if (dp <= 0) dp else max(1, (dp * f).roundToInt())
}
