package com.anythingllm.widgets.canvas

import com.anythingllm.widgets.WidgetLimits
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/*
 * The recorded drawing format. The sandbox prelude (CanvasRecorder) writes it, TreeValidator checks
 * it and CanvasRasterizer replays it; nothing on the JS side of the bridge reads it.
 *
 * A frame is a JSON array of commands; a command is `[op, ...args]` with a short op code. Style
 * state (fillStyle, lineWidth, font, ...) is not written on assignment: the recorder writes only the
 * keys that differ from what the replayer already has, just before the draw call that needs them.
 * save/restore cover both the matrix and that style state, as in the Canvas 2D spec.
 *
 * Pure Kotlin over org.json, so the validator and these helpers stay unit-testable.
 */

/** How a command's arguments are shaped. */
enum class CanvasArgs { NUMBERS, STYLE, COLOR, KEYWORD, FONT, TEXT, DASH }

enum class CanvasOp(
    val code: String,
    val args: CanvasArgs,
    /** Allowed argument counts (numbers, or numbers after the text for [CanvasArgs.TEXT]). */
    val counts: Set<Int> = setOf(0),
    /** Allowed values for [CanvasArgs.KEYWORD]. */
    val keywords: Set<String> = emptySet(),
    /** The Canvas 2D name, for error messages. */
    val canvasName: String,
) {
    SAVE("sv", CanvasArgs.NUMBERS, canvasName = "save()"),
    RESTORE("rs", CanvasArgs.NUMBERS, canvasName = "restore()"),
    TRANSLATE("t", CanvasArgs.NUMBERS, setOf(2), canvasName = "translate()"),
    ROTATE("r", CanvasArgs.NUMBERS, setOf(1), canvasName = "rotate()"),
    SCALE("s", CanvasArgs.NUMBERS, setOf(2), canvasName = "scale()"),
    TRANSFORM("tf", CanvasArgs.NUMBERS, setOf(6), canvasName = "transform()"),
    SET_TRANSFORM("st", CanvasArgs.NUMBERS, setOf(6), canvasName = "setTransform()"),
    BEGIN_PATH("bp", CanvasArgs.NUMBERS, canvasName = "beginPath()"),
    CLOSE_PATH("cp", CanvasArgs.NUMBERS, canvasName = "closePath()"),
    MOVE_TO("m", CanvasArgs.NUMBERS, setOf(2), canvasName = "moveTo()"),
    LINE_TO("l", CanvasArgs.NUMBERS, setOf(2), canvasName = "lineTo()"),
    QUAD_TO("q", CanvasArgs.NUMBERS, setOf(4), canvasName = "quadraticCurveTo()"),
    CUBIC_TO("c", CanvasArgs.NUMBERS, setOf(6), canvasName = "bezierCurveTo()"),
    ARC("a", CanvasArgs.NUMBERS, setOf(5, 6), canvasName = "arc()"),
    ARC_TO("at", CanvasArgs.NUMBERS, setOf(5), canvasName = "arcTo()"),
    ELLIPSE("e", CanvasArgs.NUMBERS, setOf(7, 8), canvasName = "ellipse()"),
    RECT("re", CanvasArgs.NUMBERS, setOf(4), canvasName = "rect()"),

    /** x, y, w, h, then one radius or eight (rx, ry for top-left, top-right, bottom-right, bottom-left). */
    ROUND_RECT("rr", CanvasArgs.NUMBERS, setOf(5, 12), canvasName = "roundRect()"),

    /** Optional 1 = evenodd. */
    FILL("fi", CanvasArgs.NUMBERS, setOf(0, 1), canvasName = "fill()"),
    STROKE("sk", CanvasArgs.NUMBERS, canvasName = "stroke()"),
    CLIP("cl", CanvasArgs.NUMBERS, setOf(0, 1), canvasName = "clip()"),
    FILL_RECT("fr", CanvasArgs.NUMBERS, setOf(4), canvasName = "fillRect()"),
    STROKE_RECT("sr", CanvasArgs.NUMBERS, setOf(4), canvasName = "strokeRect()"),
    CLEAR_RECT("cr", CanvasArgs.NUMBERS, setOf(4), canvasName = "clearRect()"),
    FILL_TEXT("ft", CanvasArgs.TEXT, setOf(2, 3), canvasName = "fillText()"),
    STROKE_TEXT("stx", CanvasArgs.TEXT, setOf(2, 3), canvasName = "strokeText()"),

    FILL_STYLE("fs", CanvasArgs.STYLE, canvasName = "fillStyle"),
    STROKE_STYLE("ss", CanvasArgs.STYLE, canvasName = "strokeStyle"),
    LINE_WIDTH("lw", CanvasArgs.NUMBERS, setOf(1), canvasName = "lineWidth"),
    LINE_CAP("lc", CanvasArgs.KEYWORD, keywords = setOf("butt", "round", "square"), canvasName = "lineCap"),
    LINE_JOIN("lj", CanvasArgs.KEYWORD, keywords = setOf("miter", "round", "bevel"), canvasName = "lineJoin"),
    MITER_LIMIT("ml", CanvasArgs.NUMBERS, setOf(1), canvasName = "miterLimit"),
    LINE_DASH("ld", CanvasArgs.DASH, canvasName = "setLineDash()"),
    LINE_DASH_OFFSET("lo", CanvasArgs.NUMBERS, setOf(1), canvasName = "lineDashOffset"),
    GLOBAL_ALPHA("ga", CanvasArgs.NUMBERS, setOf(1), canvasName = "globalAlpha"),
    FONT("f", CanvasArgs.FONT, canvasName = "font"),
    TEXT_ALIGN("ta", CanvasArgs.KEYWORD, keywords = setOf("start", "end", "left", "right", "center"), canvasName = "textAlign"),
    TEXT_BASELINE(
        "tb", CanvasArgs.KEYWORD,
        keywords = setOf("top", "hanging", "middle", "alphabetic", "ideographic", "bottom"), canvasName = "textBaseline",
    ),
    SHADOW_COLOR("sc", CanvasArgs.COLOR, canvasName = "shadowColor"),
    SHADOW_BLUR("sb", CanvasArgs.NUMBERS, setOf(1), canvasName = "shadowBlur"),
    SHADOW_X("sx", CanvasArgs.NUMBERS, setOf(1), canvasName = "shadowOffsetX"),
    SHADOW_Y("sy", CanvasArgs.NUMBERS, setOf(1), canvasName = "shadowOffsetY");

    companion object {
        private val BY_CODE = entries.associateBy { it.code }
        fun of(code: String): CanvasOp? = BY_CODE[code]
    }
}

/** A colour stop of a gradient. [color] is unparsed CSS or a token. */
data class CanvasStop(val offset: Float, val color: String)

/** A fillStyle or strokeStyle value. Gradient geometry is in user space at the time of the draw. */
sealed class CanvasPaintStyle {
    data class Solid(val color: String) : CanvasPaintStyle()
    data class Linear(val x0: Float, val y0: Float, val x1: Float, val y1: Float, val stops: List<CanvasStop>) : CanvasPaintStyle()
    data class Radial(
        val x0: Float, val y0: Float, val r0: Float,
        val x1: Float, val y1: Float, val r1: Float,
        val stops: List<CanvasStop>,
    ) : CanvasPaintStyle()
    data class Conic(val angle: Float, val x: Float, val y: Float, val stops: List<CanvasStop>) : CanvasPaintStyle()
}

/** One decoded command. Only the fields its [op]'s argument shape uses are set. */
class CanvasCommand(
    val op: CanvasOp,
    val n: FloatArray = EMPTY,
    val text: String? = null,
    val style: CanvasPaintStyle? = null,
) {
    companion object {
        val EMPTY = FloatArray(0)
    }
}

object CanvasCommands {
    /** Longest string the recorder writes for text; longer text is refused when recording. */
    const val MAX_TEXT = 500
    private const val MAX_STRING = 100
    private const val MAX_STOPS = 16
    private const val MAX_DASH = 16

    /** Coordinates beyond this are almost certainly a bug; the rasteriser clamps them anyway. */
    private const val MAX_ABS = 1_000_000.0

    /** Frames for an `animate` spec, exactly as the sandbox computes them. */
    fun frameCount(durationMs: Double, fps: Double): Int =
        min(WidgetLimits.CANVAS_FRAMES, max(2, (durationMs / 1000.0 * fps).roundToJs()))

    /** `t` passed to draw() for frame [index] of [frames]. */
    fun frameT(index: Int, frames: Int): Double = if (frames <= 1) 1.0 else index.toDouble() / (frames - 1)

    /** How long each frame is shown so the frames together last [durationMs]. */
    fun frameMs(durationMs: Double, frames: Int): Int = (durationMs / frames).roundToInt().coerceAtLeast(1)

    /** JS Math.round: halves round up, also for negatives. */
    private fun Double.roundToJs(): Int = kotlin.math.floor(this + 0.5).toInt()

    sealed class Decoded {
        data class Ok(val command: CanvasCommand) : Decoded()
        data class Bad(val reason: String) : Decoded()
    }

    /** Decodes one recorded command, or says why it is not one. */
    fun decode(raw: Any?): Decoded {
        if (raw !is JSONArray || raw.length() == 0) return Decoded.Bad("a command must be a non-empty array")
        val code = raw.opt(0)
        if (code !is String) return Decoded.Bad("a command must start with its name")
        val op = CanvasOp.of(code) ?: return Decoded.Bad("'$code' is not a drawing command")
        val argc = raw.length() - 1
        return when (op.args) {
            CanvasArgs.NUMBERS -> {
                if (argc !in op.counts) return bad(op, "takes ${op.counts.sorted().joinToString(" or ")} values, got $argc")
                numbers(raw, 1, argc, op)?.let { Decoded.Ok(CanvasCommand(op, it)) } ?: bad(op, "needs finite numbers")
            }
            CanvasArgs.STYLE -> {
                if (argc != 1) return bad(op, "takes one value")
                style(raw.opt(1))?.let { Decoded.Ok(CanvasCommand(op, style = it)) }
                    ?: bad(op, "must be a colour string or a gradient")
            }
            CanvasArgs.COLOR, CanvasArgs.FONT -> {
                val v = raw.opt(1)
                if (argc != 1 || v !is String || v.length > MAX_STRING) return bad(op, "takes one short string")
                Decoded.Ok(CanvasCommand(op, text = v))
            }
            CanvasArgs.KEYWORD -> {
                val v = raw.opt(1)
                if (argc != 1 || v !is String || v !in op.keywords) {
                    return bad(op, "must be one of ${op.keywords.joinToString(", ") { "'$it'" }}")
                }
                Decoded.Ok(CanvasCommand(op, text = v))
            }
            CanvasArgs.TEXT -> {
                val text = raw.opt(1)
                if (text !is String || text.length > MAX_TEXT) return bad(op, "needs text of at most $MAX_TEXT characters")
                val count = argc - 1
                if (count !in op.counts) return bad(op, "takes text, x, y and an optional maxWidth")
                numbers(raw, 2, count, op)?.let { Decoded.Ok(CanvasCommand(op, it, text = text)) } ?: bad(op, "needs finite numbers")
            }
            CanvasArgs.DASH -> {
                val list = raw.opt(1)
                if (argc != 1 || list !is JSONArray || list.length() > MAX_DASH) return bad(op, "takes one array of up to $MAX_DASH lengths")
                val n = numbers(list, 0, list.length(), op) ?: return bad(op, "needs finite lengths")
                if (n.any { it < 0 }) return bad(op, "lengths must not be negative")
                Decoded.Ok(CanvasCommand(op, n))
            }
        }
    }

    private fun bad(op: CanvasOp, what: String) = Decoded.Bad("${op.canvasName} $what")

    private fun numbers(arr: JSONArray, from: Int, count: Int, op: CanvasOp): FloatArray? {
        val out = FloatArray(count)
        for (i in 0 until count) {
            val v = arr.opt(from + i)
            val d = when (v) {
                is Number -> v.toDouble()
                is Boolean -> if (op == CanvasOp.ARC || op == CanvasOp.ELLIPSE) (if (v) 1.0 else 0.0) else return null
                else -> return null
            }
            if (!d.isFinite() || kotlin.math.abs(d) > MAX_ABS) return null
            out[i] = d.toFloat()
        }
        return out
    }

    /** A recorded fillStyle/strokeStyle: a string, or `["lg"|"rg"|"cg", ...numbers, [offset, colour, ...]]`. */
    fun style(v: Any?): CanvasPaintStyle? {
        if (v is String) return if (v.length <= MAX_STRING) CanvasPaintStyle.Solid(v) else null
        if (v !is JSONArray || v.length() < 2) return null
        val kind = v.opt(0) as? String ?: return null
        val count = when (kind) {
            "lg" -> 4
            "rg" -> 6
            "cg" -> 3
            else -> return null
        }
        if (v.length() != count + 2) return null
        val n = FloatArray(count)
        for (i in 0 until count) {
            val d = (v.opt(i + 1) as? Number)?.toDouble() ?: return null
            if (!d.isFinite() || kotlin.math.abs(d) > MAX_ABS) return null
            n[i] = d.toFloat()
        }
        val rawStops = v.opt(count + 1) as? JSONArray ?: return null
        if (rawStops.length() % 2 != 0 || rawStops.length() > MAX_STOPS * 2) return null
        val stops = ArrayList<CanvasStop>(rawStops.length() / 2)
        for (i in 0 until rawStops.length() step 2) {
            val offset = (rawStops.opt(i) as? Number)?.toDouble() ?: return null
            val color = rawStops.opt(i + 1) as? String ?: return null
            if (!offset.isFinite() || offset < 0 || offset > 1 || color.length > MAX_STRING) return null
            stops.add(CanvasStop(offset.toFloat(), color))
        }
        return when (kind) {
            "lg" -> CanvasPaintStyle.Linear(n[0], n[1], n[2], n[3], stops)
            "rg" -> if (n[2] < 0 || n[5] < 0) null else CanvasPaintStyle.Radial(n[0], n[1], n[2], n[3], n[4], n[5], stops)
            else -> CanvasPaintStyle.Conic(n[0], n[1], n[2], stops)
        }
    }

    /** Decodes a whole frame, skipping anything malformed (validated trees have none). */
    fun decodeFrame(frame: JSONArray): List<CanvasCommand> {
        val out = ArrayList<CanvasCommand>(frame.length())
        for (i in 0 until frame.length()) {
            (decode(frame.opt(i)) as? Decoded.Ok)?.let { out.add(it.command) }
        }
        return out
    }

    /** Every colour string a frame mentions, to tell whether it depends on the theme. */
    fun colors(frame: List<CanvasCommand>): Set<String> {
        val out = HashSet<String>()
        frame.forEach { c ->
            if (c.op == CanvasOp.SHADOW_COLOR) c.text?.let(out::add)
            when (val s = c.style) {
                is CanvasPaintStyle.Solid -> out.add(s.color)
                is CanvasPaintStyle.Linear -> s.stops.forEach { out.add(it.color) }
                is CanvasPaintStyle.Radial -> s.stops.forEach { out.add(it.color) }
                is CanvasPaintStyle.Conic -> s.stops.forEach { out.add(it.color) }
                null -> Unit
            }
        }
        return out
    }

    /** The `frames` array of a canvas node, or null when it is not an array of arrays. */
    fun frames(node: JSONObject): List<JSONArray>? {
        val arr = node.opt("frames") as? JSONArray ?: return null
        return (0 until arr.length()).map { arr.opt(it) as? JSONArray ?: return null }
    }
}
