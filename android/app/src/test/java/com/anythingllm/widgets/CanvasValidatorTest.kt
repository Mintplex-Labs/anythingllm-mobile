package com.anythingllm.widgets

import com.anythingllm.widgets.runtime.TreeValidator
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The validator's canvas rules. The `widgets/` fixtures are trees the sandbox recorder produced
 * under Node for the addendum's coin, both guide examples and some everyday canvas code; they prove
 * what the recorder writes is what the validator accepts.
 */
class CanvasValidatorTest {
    private fun fixture(name: String): JSONObject =
        JSONObject(javaClass.classLoader!!.getResource("widgets/$name")!!.readText())

    private fun canvas(frames: String = """[[["fs","accent"],["fr",0,0,10,10]]]""", extra: String = "") =
        JSONObject("""{ "type": "canvas", "width": 100, "height": 50, "frames": $frames $extra }""")

    private fun errors(node: JSONObject) = TreeValidator.validate(node).errors

    @Test
    fun recordedTreesAreAccepted() {
        for (name in listOf(
            "addendum-coin-tree.json", "guide-coin-tree.json", "guide-data-tree.json",
            "snippet-gradient.json", "snippet-clip.json", "snippet-rotatedText.json",
            "snippet-barChart.json", "snippet-pathsAndArcs.json",
        )) {
            val result = TreeValidator.validate(fixture(name))
            assertTrue("$name: ${result.errors}", result.ok)
        }
        val coin = fixture("addendum-coin-tree.json").getJSONArray("children").getJSONObject(0)
        assertEquals(11, coin.getJSONArray("frames").length())
        assertTrue(!coin.has("draw"))
    }

    @Test
    fun acceptsAStaticCanvasWithOptions() {
        assertTrue(errors(canvas(extra = """, "fill": true, "actionId": "tap", "payload": { "a": 1 }""")).isEmpty())
    }

    @Test
    fun sizeLimits() {
        val e = errors(JSONObject("""{ "type": "canvas", "width": 0, "height": 1500, "frames": [[]] }"""))
        assertEquals("root: canvas.width must be a number from 1 to 1200 (dp), got the number 0", e[0])
        assertTrue(e[1].contains("canvas.height must be a number from 1 to 1200"))
    }

    @Test
    fun missingDrawing() {
        val e = errors(JSONObject("""{ "type": "canvas", "width": 10, "height": 10 }"""))
        assertTrue(e[0], e[0].startsWith("root: canvas needs a draw(g, t) function"))
        assertTrue(errors(JSONObject("""{ "type": "canvas", "width": 10, "height": 10, "frames": "x" }"""))[0].contains("not a recorded drawing"))
    }

    @Test
    fun animationRules() {
        val two = """[[["sv"]],[["rs"]]]"""
        assertTrue(errors(canvas(two, """, "animate": { "durationMs": 900, "fps": 12 }""")).isEmpty())
        assertTrue(errors(canvas(two, """, "animate": { "durationMs": 50, "fps": 12 }"""))[0].contains("durationMs must be from 100 to 2000"))
        assertTrue(errors(canvas(two, """, "animate": { "durationMs": 500, "fps": 30 }"""))[0].contains("fps must be from 1 to 15"))
        assertTrue(errors(canvas(two))[0].contains("has 2 frames but no 'animate'"))
        assertTrue(errors(canvas(extra = """, "animate": { "durationMs": 500, "fps": 10 }"""))[0].contains("needs at least 2 frames"))
        val many = JSONArray((0 until 25).map { JSONArray() }).toString()
        assertTrue(errors(canvas(many, """, "animate": { "durationMs": 2000, "fps": 15 }"""))[0].contains("25 frames, the limit is 24"))
    }

    @Test
    fun perTreeLimits() {
        val anim = """, "animate": { "durationMs": 500, "fps": 10 }"""
        val twoAnimated = JSONObject().put("type", "hstack").put(
            "children",
            JSONArray().put(canvas("""[[],[]]""", anim)).put(canvas("""[[],[]]""", anim)),
        )
        assertTrue(errors(twoAnimated)[0].contains("2 animated canvases, only one may have 'animate'"))
        val five = JSONObject().put("type", "hstack").put("children", JSONArray((0 until 5).map { canvas() }))
        assertTrue(errors(five)[0].contains("5 canvas nodes, the limit is 4"))
    }

    @Test
    fun commandRules() {
        val tooMany = JSONArray((0 until 601).map { JSONArray().put("bp") })
        assertTrue(errors(canvas(JSONArray().put(tooMany).toString()))[0].contains("601 drawing commands, the limit is 600"))
        assertEquals(
            "root: canvas frame 1, command 2: 'drawImage' is not a drawing command",
            errors(canvas("""[[["bp"],["drawImage",1,2]]]"""))[0],
        )
        assertTrue(errors(canvas("""[[["a",1,2,3]]]"""))[0].contains("arc() takes 5 or 6 values, got 3"))
    }

    @Test
    fun typeHintPointsAtCanvas() {
        val e = errors(JSONObject("""{ "type": "svg", "children": [] }"""))
        assertTrue(e[0], e[0].contains("canvas"))
    }
}
