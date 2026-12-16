package com.anythingllm.widgets.canvas

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.hypot

class CanvasGeometryTest {
    private val eps = 1e-6

    @Test
    fun sweepFollowsCanvasRules() {
        assertEquals(PI / 2, CanvasGeometry.sweep(0.0, PI / 2, false), eps)
        // Clockwise from 3/4 turn to 1/4 turn goes the long way round through 0.
        assertEquals(PI, CanvasGeometry.sweep(1.5 * PI, 0.5 * PI, false), eps)
        assertEquals(-PI * 1.5, CanvasGeometry.sweep(0.0, PI / 2, true), eps)
        assertEquals(2 * PI, CanvasGeometry.sweep(0.0, 2 * PI, false), eps)
        assertEquals(2 * PI, CanvasGeometry.sweep(-1.0, 9.0, false), eps)
        assertEquals(-2 * PI, CanvasGeometry.sweep(2 * PI, 0.0, true), eps)
        assertEquals(0.0, CanvasGeometry.sweep(1.0, 1.0, false), eps)
        // A full turn in the other direction is not a full circle: it is nothing.
        assertEquals(0.0, CanvasGeometry.sweep(0.0, 2 * PI, true), eps)
    }

    @Test
    fun arcPointsAreClockwiseInYDownSpace() {
        val quarter = CanvasGeometry.ellipse(0.0, 0.0, 10.0, 10.0, 0.0, 0.0, PI / 2, false)
        assertEquals(10.0, quarter.startX, eps)
        assertEquals(0.0, quarter.startY, eps)
        val end = quarter.segments.last()
        // Angle pi/2 is straight down on screen.
        assertEquals(0.0, end.x, eps)
        assertEquals(10.0, end.y, eps)
        assertEquals(1, quarter.segments.size)
        val circle = CanvasGeometry.ellipse(5.0, 5.0, 4.0, 4.0, 0.0, 0.0, 2 * PI, false)
        assertEquals(4, circle.segments.size)
        assertEquals(9.0, circle.segments.last().x, eps)
        // Midpoint of the cubic stays on the circle within a small error.
        val s = quarter.segments[0]
        val mx = 0.125 * 10.0 + 0.375 * s.c1x + 0.375 * s.c2x + 0.125 * s.x
        val my = 0.125 * 0.0 + 0.375 * s.c1y + 0.375 * s.c2y + 0.125 * s.y
        assertEquals(10.0, hypot(mx, my), 0.01)
    }

    @Test
    fun ellipseRotation() {
        val e = CanvasGeometry.ellipse(0.0, 0.0, 20.0, 10.0, PI / 2, 0.0, PI, false)
        assertEquals(0.0, e.startX, eps)
        assertEquals(20.0, e.startY, eps)
        assertEquals(0.0, e.segments.last().x, eps)
        assertEquals(-20.0, e.segments.last().y, eps)
    }

    @Test
    fun arcToMakesATangentCorner() {
        val a = CanvasGeometry.arcTo(0.0, 0.0, 10.0, 0.0, 10.0, 10.0, 4.0) as CanvasGeometry.ArcTo.Arc
        assertEquals(6.0, a.cx, eps)
        assertEquals(4.0, a.cy, eps)
        assertEquals(-PI / 2, a.start, eps)
        assertEquals(0.0, a.end, eps)
        assertFalse(a.anticlockwise)
        val ccw = CanvasGeometry.arcTo(0.0, 0.0, 10.0, 0.0, 10.0, -10.0, 4.0) as CanvasGeometry.ArcTo.Arc
        assertTrue(ccw.anticlockwise)
        assertTrue(CanvasGeometry.arcTo(0.0, 0.0, 10.0, 0.0, 20.0, 0.0, 4.0) is CanvasGeometry.ArcTo.Line)
        assertTrue(CanvasGeometry.arcTo(0.0, 0.0, 10.0, 0.0, 10.0, 10.0, 0.0) is CanvasGeometry.ArcTo.Line)
    }

    @Test
    fun roundRectRadiiShrinkTogether() {
        val r = CanvasGeometry.roundRectRadii(10.0, 100.0, doubleArrayOf(10.0))
        r.forEach { assertEquals(5.0, it, eps) }
        val mixed = CanvasGeometry.roundRectRadii(100.0, 100.0, doubleArrayOf(16.0, 16.0, 4.0, 4.0, 16.0, 16.0, 4.0, 4.0))
        assertEquals(16.0, mixed[0], eps)
        assertEquals(4.0, mixed[2], eps)
    }

    @Test
    fun affineMatchesCanvasOrder() {
        val m = Affine().translate(10.0, 0.0).scale(2.0, 3.0)
        assertEquals(12.0, m.mapX(1.0, 1.0), eps)
        assertEquals(3.0, m.mapY(1.0, 1.0), eps)
        val r = Affine().rotate(PI / 2)
        assertEquals(0.0, r.mapX(1.0, 0.0), eps)
        assertEquals(1.0, r.mapY(1.0, 0.0), eps)
        val inv = m.inverse()!!
        assertEquals(1.0, inv.mapX(12.0, 3.0), eps)
        assertEquals(1.0, inv.mapY(12.0, 3.0), eps)
        assertNull(Affine().scale(1.0, 0.0).inverse())
        assertEquals(6.0, m.determinant, eps)
    }

    @Test
    fun textBaselines() {
        assertEquals(10f, TextMetrics.baselineShift("top", -10f, 3f), 0f)
        assertEquals(3.5f, TextMetrics.baselineShift("middle", -10f, 3f), 0f)
        assertEquals(-3f, TextMetrics.baselineShift("bottom", -10f, 3f), 0f)
        assertEquals(0f, TextMetrics.baselineShift("alphabetic", -10f, 3f), 0f)
    }

    @Test
    fun budgetFitsTheDocumentedLimitWithMargin() {
        val screen = 1080L * 2400L
        val limitPx = screen * 3 / 2 // screen width x height x 4 bytes x 1.5, in ARGB_8888 pixels
        val plan = CanvasBudget.plan(screen, stillImages = 6, uniqueFrames = 24)
        val used = 6L * plan.perStillPx + 24L * plan.perFramePx
        assertTrue("used $used of $limitPx", used * 2 <= limitPx)
        assertTrue(plan.perFramePx <= CanvasBudget.FRAME_MAX_PX)
        val single = CanvasBudget.plan(screen, stillImages = 1, uniqueFrames = 0)
        assertEquals(CanvasBudget.STILL_MAX_PX, single.perStillPx)
        // A 120 dp canvas at 3x is 360 x 360 = 129,600 px: under the frame cap, drawn at full density.
        assertEquals(3f, CanvasBudget.pxPerDp(120f, 120f, 3f, CanvasBudget.FRAME_MAX_PX), 1e-6f)
        // A 400 dp canvas at 3x would be 1.44 MP: scaled uniformly to the still cap.
        val s = CanvasBudget.pxPerDp(400f, 400f, 3f, CanvasBudget.STILL_MAX_PX)
        assertEquals(1_000_000.0, (400.0 * s) * (400.0 * s), 1_000.0)
    }
}
