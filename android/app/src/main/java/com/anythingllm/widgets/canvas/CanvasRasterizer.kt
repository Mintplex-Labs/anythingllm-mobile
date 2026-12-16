package com.anythingllm.widgets.canvas

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.SweepGradient
import android.graphics.Typeface
import android.os.Build
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.ceil
import kotlin.math.max

/**
 * Replays one recorded frame (see CanvasCommands) onto an android.graphics.Canvas. The only drawing
 * implementation: the home screen and the in-app preview both call it.
 *
 * Paths are built in device pixels, each point mapped through the transform current when it was
 * added, as the Canvas 2D spec defines paths. Fills and strokes are drawn in the user space of the
 * transform current at draw time (the path is mapped back and the transform applied to the canvas),
 * so line widths, dashes and gradients follow that transform like in a browser. Shadows are not
 * transformed in a browser, so their offset and blur are converted into that user space first.
 */
object CanvasRasterizer {
    private val typefaces = ConcurrentHashMap<CanvasFontSpec, Typeface>()

    /**
     * Draws [frame] for a canvas of [widthDp] × [heightDp] at [pxPerDp] pixels per dp into a new
     * transparent bitmap. Callers keep [pxPerDp] within their pixel budget.
     */
    fun render(frame: List<CanvasCommand>, widthDp: Float, heightDp: Float, pxPerDp: Float, palette: CanvasPalette): Bitmap {
        val w = max(1, ceil(widthDp * pxPerDp).toInt())
        val h = max(1, ceil(heightDp * pxPerDp).toInt())
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        Replay(Canvas(bitmap), pxPerDp.toDouble(), palette).run(frame)
        return bitmap
    }

    private class State(
        var fill: CanvasPaintStyle = BLACK,
        var stroke: CanvasPaintStyle = BLACK,
        var lineWidth: Float = 1f,
        var cap: Paint.Cap = Paint.Cap.BUTT,
        var join: Paint.Join = Paint.Join.MITER,
        var miter: Float = 10f,
        var dash: FloatArray = CanvasCommand.EMPTY,
        var dashOffset: Float = 0f,
        var alpha: Float = 1f,
        var font: CanvasFontSpec = CanvasFontSpec.DEFAULT,
        var align: String = "start",
        var baseline: String = "alphabetic",
        var shadowColor: String = "rgba(0,0,0,0)",
        var shadowBlur: Float = 0f,
        var shadowX: Float = 0f,
        var shadowY: Float = 0f,
        var matrix: Affine = Affine.IDENTITY,
    ) {
        fun copy() = State(
            fill, stroke, lineWidth, cap, join, miter, dash, dashOffset, alpha, font, align, baseline,
            shadowColor, shadowBlur, shadowX, shadowY, matrix,
        )
    }

    private class Replay(private val canvas: Canvas, scale: Double, private val palette: CanvasPalette) {
        private val base = Affine(a = scale, d = scale)
        private var state = State()
        private val stack = ArrayList<State>()
        private val path = Path()
        private var hasPoint = false
        private var curX = 0.0
        private var curY = 0.0
        private var startX = 0.0
        private var startY = 0.0

        private val device: Affine get() = base.times(state.matrix)

        fun run(frame: List<CanvasCommand>) {
            for (c in frame) {
                try {
                    apply(c)
                } catch (e: RuntimeException) {
                    // A degenerate value must cost one command, not the whole drawing.
                    android.util.Log.w("CanvasRasterizer", "Skipped ${c.op.canvasName}", e)
                }
            }
        }

        private fun apply(c: CanvasCommand) {
            val n = c.n
            val s = state
            when (c.op) {
                CanvasOp.SAVE -> {
                    if (stack.size < MAX_STACK) {
                        stack.add(s.copy())
                        canvas.save()
                    }
                }
                CanvasOp.RESTORE -> if (stack.isNotEmpty()) {
                    state = stack.removeAt(stack.size - 1)
                    canvas.restore()
                }
                CanvasOp.TRANSLATE -> s.matrix = s.matrix.translate(n[0].toDouble(), n[1].toDouble())
                CanvasOp.ROTATE -> s.matrix = s.matrix.rotate(n[0].toDouble())
                CanvasOp.SCALE -> s.matrix = s.matrix.scale(n[0].toDouble(), n[1].toDouble())
                CanvasOp.TRANSFORM -> s.matrix = s.matrix.times(affine(n))
                CanvasOp.SET_TRANSFORM -> s.matrix = affine(n)
                CanvasOp.BEGIN_PATH -> {
                    path.reset()
                    hasPoint = false
                }
                CanvasOp.CLOSE_PATH -> if (hasPoint) {
                    path.close()
                    curX = startX
                    curY = startY
                }
                CanvasOp.MOVE_TO -> moveTo(n[0].toDouble(), n[1].toDouble())
                CanvasOp.LINE_TO -> lineTo(n[0].toDouble(), n[1].toDouble())
                CanvasOp.QUAD_TO -> {
                    if (!hasPoint) moveTo(n[0].toDouble(), n[1].toDouble())
                    val m = device
                    val x = m.mapX(n[2].toDouble(), n[3].toDouble())
                    val y = m.mapY(n[2].toDouble(), n[3].toDouble())
                    path.quadTo(
                        m.mapX(n[0].toDouble(), n[1].toDouble()).toFloat(), m.mapY(n[0].toDouble(), n[1].toDouble()).toFloat(),
                        x.toFloat(), y.toFloat(),
                    )
                    curX = x
                    curY = y
                }
                CanvasOp.CUBIC_TO -> {
                    if (!hasPoint) moveTo(n[0].toDouble(), n[1].toDouble())
                    cubic(device, Cubic(n[0].toDouble(), n[1].toDouble(), n[2].toDouble(), n[3].toDouble(), n[4].toDouble(), n[5].toDouble()))
                }
                CanvasOp.ARC -> arc(
                    CanvasGeometry.ellipse(
                        n[0].toDouble(), n[1].toDouble(), n[2].toDouble(), n[2].toDouble(), 0.0,
                        n[3].toDouble(), n[4].toDouble(), n.size > 5 && n[5] != 0f,
                    ),
                )
                CanvasOp.ELLIPSE -> arc(
                    CanvasGeometry.ellipse(
                        n[0].toDouble(), n[1].toDouble(), n[2].toDouble(), n[3].toDouble(), n[4].toDouble(),
                        n[5].toDouble(), n[6].toDouble(), n.size > 7 && n[7] != 0f,
                    ),
                )
                CanvasOp.ARC_TO -> arcTo(n)
                CanvasOp.RECT -> rect(n[0].toDouble(), n[1].toDouble(), n[2].toDouble(), n[3].toDouble())
                CanvasOp.ROUND_RECT -> roundRect(n)
                CanvasOp.FILL -> {
                    path.fillType = if (n.isNotEmpty() && n[0] != 0f) Path.FillType.EVEN_ODD else Path.FillType.WINDING
                    draw(path, fill = true)
                }
                CanvasOp.STROKE -> draw(path, fill = false)
                CanvasOp.CLIP -> {
                    path.fillType = if (n.isNotEmpty() && n[0] != 0f) Path.FillType.EVEN_ODD else Path.FillType.WINDING
                    canvas.clipPath(path)
                }
                CanvasOp.FILL_RECT -> draw(rectPath(n), fill = true)
                CanvasOp.STROKE_RECT -> draw(rectPath(n), fill = false)
                CanvasOp.CLEAR_RECT -> canvas.drawPath(rectPath(n), CLEAR)
                CanvasOp.FILL_TEXT -> text(c.text.orEmpty(), n, fill = true)
                CanvasOp.STROKE_TEXT -> text(c.text.orEmpty(), n, fill = false)
                CanvasOp.FILL_STYLE -> c.style?.let { s.fill = it }
                CanvasOp.STROKE_STYLE -> c.style?.let { s.stroke = it }
                CanvasOp.LINE_WIDTH -> if (n[0] > 0) s.lineWidth = n[0]
                CanvasOp.LINE_CAP -> s.cap = when (c.text) {
                    "round" -> Paint.Cap.ROUND
                    "square" -> Paint.Cap.SQUARE
                    else -> Paint.Cap.BUTT
                }
                CanvasOp.LINE_JOIN -> s.join = when (c.text) {
                    "round" -> Paint.Join.ROUND
                    "bevel" -> Paint.Join.BEVEL
                    else -> Paint.Join.MITER
                }
                CanvasOp.MITER_LIMIT -> if (n[0] > 0) s.miter = n[0]
                CanvasOp.LINE_DASH -> s.dash = if (n.size % 2 == 1) n + n else n
                CanvasOp.LINE_DASH_OFFSET -> s.dashOffset = n[0]
                CanvasOp.GLOBAL_ALPHA -> if (n[0] in 0f..1f) s.alpha = n[0]
                CanvasOp.FONT -> c.text?.let { CanvasFontSpec.parse(it) }?.let { s.font = it }
                CanvasOp.TEXT_ALIGN -> s.align = c.text ?: s.align
                CanvasOp.TEXT_BASELINE -> s.baseline = c.text ?: s.baseline
                CanvasOp.SHADOW_COLOR -> s.shadowColor = c.text ?: s.shadowColor
                CanvasOp.SHADOW_BLUR -> if (n[0] >= 0) s.shadowBlur = n[0]
                CanvasOp.SHADOW_X -> s.shadowX = n[0]
                CanvasOp.SHADOW_Y -> s.shadowY = n[0]
            }
        }

        private fun affine(n: FloatArray) =
            Affine(n[0].toDouble(), n[1].toDouble(), n[2].toDouble(), n[3].toDouble(), n[4].toDouble(), n[5].toDouble())

        // ------------------------------------------------------------------ path building

        private fun moveTo(x: Double, y: Double) {
            val m = device
            curX = m.mapX(x, y)
            curY = m.mapY(x, y)
            path.moveTo(curX.toFloat(), curY.toFloat())
            startX = curX
            startY = curY
            hasPoint = true
        }

        private fun lineTo(x: Double, y: Double) {
            if (!hasPoint) return moveTo(x, y)
            val m = device
            curX = m.mapX(x, y)
            curY = m.mapY(x, y)
            path.lineTo(curX.toFloat(), curY.toFloat())
        }

        private fun cubic(m: Affine, c: Cubic) {
            curX = m.mapX(c.x, c.y)
            curY = m.mapY(c.x, c.y)
            path.cubicTo(
                m.mapX(c.c1x, c.c1y).toFloat(), m.mapY(c.c1x, c.c1y).toFloat(),
                m.mapX(c.c2x, c.c2y).toFloat(), m.mapY(c.c2x, c.c2y).toFloat(),
                curX.toFloat(), curY.toFloat(),
            )
        }

        /** Joins the arc to the current subpath with a line, as arc() and ellipse() do. */
        private fun arc(curves: ArcCurves) {
            lineTo(curves.startX, curves.startY)
            val m = device
            curves.segments.forEach { cubic(m, it) }
        }

        private fun arcTo(n: FloatArray) {
            val x1 = n[0].toDouble()
            val y1 = n[1].toDouble()
            if (!hasPoint) return moveTo(x1, y1)
            val inv = device.inverse() ?: return lineTo(x1, y1)
            val x0 = inv.mapX(curX, curY)
            val y0 = inv.mapY(curX, curY)
            when (val a = CanvasGeometry.arcTo(x0, y0, x1, y1, n[2].toDouble(), n[3].toDouble(), n[4].toDouble())) {
                is CanvasGeometry.ArcTo.Line -> lineTo(a.x, a.y)
                is CanvasGeometry.ArcTo.Arc -> arc(CanvasGeometry.ellipse(a.cx, a.cy, a.r, a.r, 0.0, a.start, a.end, a.anticlockwise))
            }
        }

        private fun rect(x: Double, y: Double, w: Double, h: Double) {
            moveTo(x, y)
            lineTo(x + w, y)
            lineTo(x + w, y + h)
            lineTo(x, y + h)
            path.close()
            moveTo(x, y)
        }

        private fun roundRect(n: FloatArray) {
            var x = n[0].toDouble()
            var y = n[1].toDouble()
            var w = n[2].toDouble()
            var h = n[3].toDouble()
            if (w < 0) { x += w; w = -w }
            if (h < 0) { y += h; h = -h }
            val r = CanvasGeometry.roundRectRadii(w, h, DoubleArray(n.size - 4) { n[it + 4].toDouble() })
            val pi = Math.PI
            moveTo(x + r[0], y)
            lineTo(x + w - r[2], y)
            arc(CanvasGeometry.ellipse(x + w - r[2], y + r[3], r[2], r[3], 0.0, -pi / 2, 0.0, false))
            lineTo(x + w, y + h - r[5])
            arc(CanvasGeometry.ellipse(x + w - r[4], y + h - r[5], r[4], r[5], 0.0, 0.0, pi / 2, false))
            lineTo(x + r[6], y + h)
            arc(CanvasGeometry.ellipse(x + r[6], y + h - r[7], r[6], r[7], 0.0, pi / 2, pi, false))
            lineTo(x, y + r[1])
            arc(CanvasGeometry.ellipse(x + r[0], y + r[1], r[0], r[1], 0.0, pi, 1.5 * pi, false))
            path.close()
            moveTo(n[0].toDouble(), n[1].toDouble())
        }

        /** A rectangle for fillRect/strokeRect/clearRect, in device pixels, apart from the current path. */
        private fun rectPath(n: FloatArray): Path {
            val m = device
            val x = n[0].toDouble()
            val y = n[1].toDouble()
            val w = n[2].toDouble()
            val h = n[3].toDouble()
            return Path().apply {
                moveTo(m.mapX(x, y).toFloat(), m.mapY(x, y).toFloat())
                lineTo(m.mapX(x + w, y).toFloat(), m.mapY(x + w, y).toFloat())
                lineTo(m.mapX(x + w, y + h).toFloat(), m.mapY(x + w, y + h).toFloat())
                lineTo(m.mapX(x, y + h).toFloat(), m.mapY(x, y + h).toFloat())
                close()
            }
        }

        // ------------------------------------------------------------------ drawing

        private fun draw(devicePath: Path, fill: Boolean) {
            val m = device
            val inv = m.inverse() ?: return
            val local = Path(devicePath).apply { transform(matrix(inv)) }
            val paint = paint(if (fill) state.fill else state.stroke, fill, m) ?: return
            canvas.save()
            canvas.concat(matrix(m))
            canvas.drawPath(local, paint)
            canvas.restore()
        }

        private fun text(value: String, n: FloatArray, fill: Boolean) {
            if (value.isEmpty()) return
            val m = device
            m.inverse() ?: return
            val s = state
            val paint = paint(if (fill) s.fill else s.stroke, fill, m) ?: return
            paint.typeface = typeface(s.font)
            paint.textSize = s.font.sizePx
            paint.textAlign = when (s.align) {
                "center" -> Paint.Align.CENTER
                "right", "end" -> Paint.Align.RIGHT
                else -> Paint.Align.LEFT
            }
            if (n.size > 2) {
                val width = paint.measureText(value)
                if (width > n[2] && width > 0) paint.textScaleX = n[2] / width
            }
            val fm = paint.fontMetrics
            val y = n[1] + TextMetrics.baselineShift(s.baseline, fm.ascent, fm.descent)
            canvas.save()
            canvas.concat(matrix(m))
            canvas.drawText(value, n[0], y, paint)
            canvas.restore()
        }

        /** A paint for drawing in the user space of [m]; null when the style paints nothing. */
        private fun paint(style: CanvasPaintStyle, fill: Boolean, m: Affine): Paint? {
            val s = state
            val p = Paint(Paint.ANTI_ALIAS_FLAG)
            p.style = if (fill) Paint.Style.FILL else Paint.Style.STROKE
            if (!fill) {
                p.strokeWidth = s.lineWidth
                p.strokeCap = s.cap
                p.strokeJoin = s.join
                p.strokeMiter = s.miter
                if (s.dash.isNotEmpty() && s.dash.sum() > 0f) p.pathEffect = DashPathEffect(s.dash, s.dashOffset)
            }
            when (style) {
                is CanvasPaintStyle.Solid -> {
                    val color = palette.resolve(style.color)
                    p.color = color
                    p.alpha = (Color.alpha(color) * s.alpha).toInt().coerceIn(0, 255)
                    if (p.alpha == 0 && !hasShadow()) return null
                }
                else -> {
                    p.shader = shader(style) ?: return null
                    p.alpha = (255 * s.alpha).toInt().coerceIn(0, 255)
                }
            }
            if (hasShadow()) {
                val color = palette.resolve(s.shadowColor)
                val shadow = Color.argb((Color.alpha(color) * s.alpha).toInt().coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))
                // Shadow offsets and blur are in canvas pixels and ignore the transform.
                val inv = m.inverse() ?: return p
                val scale = base.a
                val (dx, dy) = inv.mapVector(s.shadowX * scale, s.shadowY * scale)
                val sigma = s.shadowBlur * scale / 2
                val radius = (if (sigma > 0.5) (sigma - 0.5) / 0.57735 else sigma) / m.meanScale.coerceAtLeast(1e-6)
                p.setShadowLayer(radius.toFloat().coerceAtLeast(0.01f), dx.toFloat(), dy.toFloat(), shadow)
            }
            return p
        }

        private fun hasShadow(): Boolean {
            val s = state
            if (s.shadowBlur <= 0f && s.shadowX == 0f && s.shadowY == 0f) return false
            return Color.alpha(palette.resolve(s.shadowColor)) > 0
        }

        private fun shader(style: CanvasPaintStyle): Shader? {
            val stops = when (style) {
                is CanvasPaintStyle.Linear -> style.stops
                is CanvasPaintStyle.Radial -> style.stops
                is CanvasPaintStyle.Conic -> style.stops
                is CanvasPaintStyle.Solid -> return null
            }.sortedBy { it.offset }
            if (stops.isEmpty()) return null
            val colors = IntArray(max(2, stops.size)) { palette.resolve(stops[it.coerceAtMost(stops.size - 1)].color) }
            val positions = FloatArray(colors.size) { if (stops.size == 1) it.toFloat() else stops[it].offset }
            return when (style) {
                is CanvasPaintStyle.Linear -> {
                    if (style.x0 == style.x1 && style.y0 == style.y1) return null
                    LinearGradient(style.x0, style.y0, style.x1, style.y1, colors, positions, Shader.TileMode.CLAMP)
                }
                is CanvasPaintStyle.Radial -> radial(style, colors, positions)
                is CanvasPaintStyle.Conic -> SweepGradient(style.x, style.y, colors, positions).apply {
                    setLocalMatrix(Matrix().apply { setRotate(Math.toDegrees(style.angle.toDouble()).toFloat(), style.x, style.y) })
                }
                is CanvasPaintStyle.Solid -> null
            }
        }

        private fun radial(g: CanvasPaintStyle.Radial, colors: IntArray, positions: FloatArray): Shader? {
            if (g.r1 <= 0f && g.r0 <= 0f) return null
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val longs = LongArray(colors.size) { Color.pack(colors[it]) }
                return RadialGradient(g.x0, g.y0, g.r0, g.x1, g.y1, g.r1, longs, positions, Shader.TileMode.CLAMP)
            }
            // Before Android 12 only one circle is available: approximate with the outer one.
            val r1 = max(g.r1, 0.01f)
            val remapped = FloatArray(positions.size) { ((g.r0 + positions[it] * (g.r1 - g.r0)) / r1).coerceIn(0f, 1f) }
            return RadialGradient(g.x1, g.y1, r1, colors, remapped, Shader.TileMode.CLAMP)
        }

        private fun matrix(a: Affine) = Matrix().apply { setValues(a.toMatrixValues()) }
    }

    private fun typeface(font: CanvasFontSpec): Typeface = typefaces.getOrPut(font) {
        val family = when (font.family) {
            CanvasFontSpec.Family.SERIF -> Typeface.SERIF
            CanvasFontSpec.Family.MONO -> Typeface.MONOSPACE
            CanvasFontSpec.Family.SANS -> Typeface.SANS_SERIF
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            Typeface.create(family, font.weight.coerceIn(1, 1000), font.italic)
        } else {
            val style = when {
                font.weight >= 600 && font.italic -> Typeface.BOLD_ITALIC
                font.weight >= 600 -> Typeface.BOLD
                font.italic -> Typeface.ITALIC
                else -> Typeface.NORMAL
            }
            Typeface.create(family, style)
        }
    }

    private const val MAX_STACK = 64
    private val BLACK = CanvasPaintStyle.Solid("#000000")
    private val CLEAR = Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR) }
}

/** Text placement rules, kept apart from Paint so they can be unit tested. */
object TextMetrics {
    /**
     * How far below the requested y the alphabetic baseline sits for a canvas `textBaseline`, given
     * the font's ascent (negative) and descent (positive) in pixels.
     */
    fun baselineShift(baseline: String, ascent: Float, descent: Float): Float = when (baseline) {
        "top" -> -ascent
        "hanging" -> -ascent * 0.8f
        "middle" -> -(ascent + descent) / 2
        "bottom", "ideographic" -> -descent
        else -> 0f
    }
}
