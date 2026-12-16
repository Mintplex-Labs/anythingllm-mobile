package com.anythingllm.widgets.canvas

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/** A 2D affine matrix in canvas order: x' = a x + c y + e, y' = b x + d y + f. */
data class Affine(
    val a: Double = 1.0, val b: Double = 0.0, val c: Double = 0.0,
    val d: Double = 1.0, val e: Double = 0.0, val f: Double = 0.0,
) {
    /** this × [m]: [m] applies first, as `ctx.transform(m)` does. */
    fun times(m: Affine) = Affine(
        a * m.a + c * m.b, b * m.a + d * m.b,
        a * m.c + c * m.d, b * m.c + d * m.d,
        a * m.e + c * m.f + e, b * m.e + d * m.f + f,
    )

    fun translate(x: Double, y: Double) = times(Affine(e = x, f = y))
    fun scale(x: Double, y: Double) = times(Affine(a = x, d = y))
    fun rotate(angle: Double): Affine {
        val cs = cos(angle)
        val sn = sin(angle)
        return times(Affine(cs, sn, -sn, cs, 0.0, 0.0))
    }

    fun mapX(x: Double, y: Double) = a * x + c * y + e
    fun mapY(x: Double, y: Double) = b * x + d * y + f

    /** Maps a direction (no translation). */
    fun mapVector(x: Double, y: Double) = Pair(a * x + c * y, b * x + d * y)

    val determinant: Double get() = a * d - b * c

    /** Geometric mean scale factor, for sizes that must shrink or grow with the matrix. */
    val meanScale: Double get() = sqrt(abs(determinant))

    fun inverse(): Affine? {
        val det = determinant
        if (abs(det) < 1e-12 || !det.isFinite()) return null
        return Affine(
            d / det, -b / det, -c / det, a / det,
            (c * f - d * e) / det, (b * e - a * f) / det,
        )
    }

    /** Values for android.graphics.Matrix.setValues. */
    fun toMatrixValues(): FloatArray =
        floatArrayOf(a.toFloat(), c.toFloat(), e.toFloat(), b.toFloat(), d.toFloat(), f.toFloat(), 0f, 0f, 1f)

    companion object {
        val IDENTITY = Affine()
    }
}

/** A cubic Bézier segment; the start point is the previous segment's end. */
data class Cubic(
    val c1x: Double, val c1y: Double,
    val c2x: Double, val c2y: Double,
    val x: Double, val y: Double,
)

/** An elliptical arc as its start point plus cubic segments, in the coordinates it was given in. */
data class ArcCurves(val startX: Double, val startY: Double, val segments: List<Cubic>)

object CanvasGeometry {
    private const val TAU = 2 * PI

    /**
     * The signed sweep of `arc(…, start, end, anticlockwise)` in canvas terms: angles grow
     * clockwise on screen (y points down), a sweep of a full turn or more draws the whole ellipse,
     * otherwise the arc goes from start to end in the requested direction, less than a full turn.
     */
    fun sweep(start: Double, end: Double, anticlockwise: Boolean): Double {
        if (!anticlockwise && end - start >= TAU) return TAU
        if (anticlockwise && start - end >= TAU) return -TAU
        return if (!anticlockwise) {
            val s = (end - start) % TAU
            if (s < 0) s + TAU else s
        } else {
            val s = (start - end) % TAU
            -(if (s < 0) s + TAU else s)
        }
    }

    /**
     * `ellipse(cx, cy, rx, ry, rotation, start, end, anticlockwise)` as cubic segments of at most a
     * quarter turn each. `arc` is the same with rx = ry and no rotation.
     */
    fun ellipse(
        cx: Double, cy: Double, rx: Double, ry: Double, rotation: Double,
        start: Double, end: Double, anticlockwise: Boolean,
    ): ArcCurves {
        val total = sweep(start, end, anticlockwise)
        val cosR = cos(rotation)
        val sinR = sin(rotation)
        fun px(t: Double): Pair<Double, Double> {
            val ux = rx * cos(t)
            val uy = ry * sin(t)
            return Pair(cx + ux * cosR - uy * sinR, cy + ux * sinR + uy * cosR)
        }
        fun dv(t: Double): Pair<Double, Double> {
            val ux = -rx * sin(t)
            val uy = ry * cos(t)
            return Pair(ux * cosR - uy * sinR, ux * sinR + uy * cosR)
        }
        val (sx, sy) = px(start)
        if (total == 0.0 || (rx == 0.0 && ry == 0.0)) return ArcCurves(sx, sy, emptyList())
        val n = ceil(abs(total) / (PI / 2) - 1e-9).toInt().coerceAtLeast(1)
        val step = total / n
        val k = 4.0 / 3.0 * tan(step / 4)
        val segments = ArrayList<Cubic>(n)
        var t0 = start
        for (i in 0 until n) {
            val t1 = if (i == n - 1) start + total else t0 + step
            val (x0, y0) = px(t0)
            val (x1, y1) = px(t1)
            val (d0x, d0y) = dv(t0)
            val (d1x, d1y) = dv(t1)
            segments.add(Cubic(x0 + k * d0x, y0 + k * d0y, x1 - k * d1x, y1 - k * d1y, x1, y1))
            t0 = t1
        }
        return ArcCurves(sx, sy, segments)
    }

    /** Result of `arcTo`: either a straight line to (x1, y1), or a line to the arc start then the arc. */
    sealed class ArcTo {
        data class Line(val x: Double, val y: Double) : ArcTo()
        data class Arc(val cx: Double, val cy: Double, val r: Double, val start: Double, val end: Double, val anticlockwise: Boolean) : ArcTo()
    }

    /** `arcTo(x1, y1, x2, y2, r)` from the current point (x0, y0), per the Canvas 2D spec. */
    fun arcTo(x0: Double, y0: Double, x1: Double, y1: Double, x2: Double, y2: Double, r: Double): ArcTo {
        val v1x = x0 - x1
        val v1y = y0 - y1
        val v2x = x2 - x1
        val v2y = y2 - y1
        val l1 = hypot(v1x, v1y)
        val l2 = hypot(v2x, v2y)
        if (r == 0.0 || l1 < 1e-9 || l2 < 1e-9) return ArcTo.Line(x1, y1)
        val cross = v1x * v2y - v1y * v2x
        if (abs(cross) / (l1 * l2) < 1e-9) return ArcTo.Line(x1, y1)
        val cosT = ((v1x * v2x + v1y * v2y) / (l1 * l2)).coerceIn(-1.0, 1.0)
        val theta = acos(cosT)
        val dist = r / tan(theta / 2)
        val t1x = x1 + v1x / l1 * dist
        val t1y = y1 + v1y / l1 * dist
        val t2x = x1 + v2x / l2 * dist
        val t2y = y1 + v2y / l2 * dist
        val bx = v1x / l1 + v2x / l2
        val by = v1y / l1 + v2y / l2
        val bl = hypot(bx, by)
        val h = r / sin(theta / 2)
        val cx = x1 + bx / bl * h
        val cy = y1 + by / bl * h
        val start = atan2(t1y - cy, t1x - cx)
        val end = atan2(t2y - cy, t2x - cx)
        val cw = sweep(start, end, false)
        return ArcTo.Arc(cx, cy, r, start, end, anticlockwise = cw > PI)
    }

    /**
     * Corner radii for `roundRect`, as (rx, ry) for top-left, top-right, bottom-right and
     * bottom-left, scaled down together when neighbours would overlap (CSS rule the spec uses).
     */
    fun roundRectRadii(w: Double, h: Double, radii: DoubleArray): DoubleArray {
        val r = if (radii.size == 1) DoubleArray(8) { radii[0] } else radii.copyOf(8)
        for (i in r.indices) r[i] = abs(r[i])
        val aw = abs(w)
        val ah = abs(h)
        val top = r[0] + r[2]
        val right = r[3] + r[5]
        val bottom = r[4] + r[6]
        val left = r[7] + r[1]
        var scale = 1.0
        if (top > aw && top > 0) scale = minOf(scale, aw / top)
        if (bottom > aw && bottom > 0) scale = minOf(scale, aw / bottom)
        if (left > ah && left > 0) scale = minOf(scale, ah / left)
        if (right > ah && right > 0) scale = minOf(scale, ah / right)
        if (scale < 1.0) for (i in r.indices) r[i] *= scale
        return r
    }

    /** Uniform scale that fits a w×h box into maxPixels, never above 1. */
    fun fitScale(widthPx: Double, heightPx: Double, maxPixels: Double): Double {
        val px = widthPx * heightPx
        if (px <= maxPixels || px <= 0) return 1.0
        return sqrt(maxPixels / px)
    }
}
