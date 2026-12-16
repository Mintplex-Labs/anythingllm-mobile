package com.anythingllm.widgets.canvas

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CanvasCommandsTest {
    private fun decode(json: String) = CanvasCommands.decode(JSONArray(json))
    private fun ok(json: String) = (decode(json) as CanvasCommands.Decoded.Ok).command
    private fun bad(json: String) = (decode(json) as CanvasCommands.Decoded.Bad).reason

    @Test
    fun frameCountAndT() {
        // The addendum: frames = clamp(round(durationMs / 1000 * fps), 2, canvasFrames).
        assertEquals(11, CanvasCommands.frameCount(900.0, 12.0))
        assertEquals(15, CanvasCommands.frameCount(1000.0, 15.0))
        assertEquals(12, CanvasCommands.frameCount(800.0, 15.0))
        assertEquals(24, CanvasCommands.frameCount(2000.0, 15.0))
        assertEquals(2, CanvasCommands.frameCount(100.0, 1.0))
        assertEquals(3, CanvasCommands.frameCount(250.0, 10.0)) // 2.5 rounds up, like Math.round
        assertEquals(0.0, CanvasCommands.frameT(0, 11), 0.0)
        assertEquals(0.5, CanvasCommands.frameT(5, 11), 1e-12)
        assertEquals(1.0, CanvasCommands.frameT(10, 11), 0.0)
        assertEquals(1.0, CanvasCommands.frameT(0, 1), 0.0)
        assertEquals(83, CanvasCommands.frameMs(2000.0, 24))
        assertEquals(67, CanvasCommands.frameMs(1000.0, 15))
    }

    @Test
    fun decodesEachArgumentShape() {
        val arc = ok("""["a", 10, 20, 5, 0, 6.283, 1]""")
        assertEquals(CanvasOp.ARC, arc.op)
        assertEquals(6, arc.n.size)
        assertEquals(CanvasOp.SAVE, ok("""["sv"]""").op)
        assertEquals("bold 12px serif", ok("""["f", "bold 12px serif"]""").text)
        assertEquals("round", ok("""["lc", "round"]""").text)
        val text = ok("""["ft", "Hi", 1, 2, 30]""")
        assertEquals("Hi", text.text)
        assertEquals(3, text.n.size)
        assertEquals(2, ok("""["ld", [4, 2]]""").n.size)
        assertEquals(12, ok("""["rr", 0, 0, 10, 10, 1, 1, 2, 2, 3, 3, 4, 4]""").n.size)
    }

    @Test
    fun decodesStyles() {
        assertEquals(CanvasPaintStyle.Solid("accent"), ok("""["fs", "accent"]""").style)
        val lg = ok("""["fs", ["lg", 0, 0, 10, 0, [0, "red", 1, "#00f"]]]""").style as CanvasPaintStyle.Linear
        assertEquals(2, lg.stops.size)
        assertEquals("#00f", lg.stops[1].color)
        val rg = ok("""["ss", ["rg", -15, -15, 5, 0, 0, 50, [0, "#FFE680", 1, "#C8960C"]]]""").style as CanvasPaintStyle.Radial
        assertEquals(50f, rg.r1)
        assertTrue(ok("""["fs", ["cg", 0, 5, 5, []]]""").style is CanvasPaintStyle.Conic)
        assertNull(CanvasCommands.style(JSONArray("""["rg", 0, 0, -1, 0, 0, 5, []]""")))
        assertNull(CanvasCommands.style(JSONArray("""["lg", 0, 0, 1, 0, [2, "red"]]""")))
    }

    @Test
    fun rejectsMalformedCommands() {
        assertTrue(bad("""["drawImage", 1]""").contains("not a drawing command"))
        assertTrue(bad("""["a", 1, 2]""").startsWith("arc() takes 5 or 6 values"))
        assertTrue(bad("""["l", 1, "x"]""").contains("finite numbers"))
        assertTrue(bad("""["lc", "flat"]""").contains("'butt'"))
        assertTrue(bad("""["ld", [1, -2]]""").contains("negative"))
        assertTrue(bad("""["fs", 5]""").contains("colour string or a gradient"))
        assertTrue(CanvasCommands.decode(JSONArray()) is CanvasCommands.Decoded.Bad)
        assertTrue(CanvasCommands.decode("x") is CanvasCommands.Decoded.Bad)
    }

    @Test
    fun collectsColoursOfAFrame() {
        val frame = CanvasCommands.decodeFrame(
            JSONArray("""[["fs","muted"],["fi"],["ss",["lg",0,0,1,1,[0,"accent",1,"#fff"]]],["sc","rgba(0,0,0,.3)"],["bogus"]]"""),
        )
        assertEquals(4, frame.size)
        assertEquals(setOf("muted", "accent", "#fff", "rgba(0,0,0,.3)"), CanvasCommands.colors(frame))
    }
}
