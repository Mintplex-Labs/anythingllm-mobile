package com.anythingllm.widgets

import com.anythingllm.widgets.runtime.ScriptFunction
import com.anythingllm.widgets.runtime.ScriptResult
import com.anythingllm.widgets.runtime.ScriptWrapper
import com.anythingllm.widgets.canvas.CanvasRecorder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScriptWrapperTest {
    private val code = "function render(ctx) {\n  return ctx.nope.x;\n}"

    @Test
    fun codeStartsAfterTheOffset() {
        val src = ScriptWrapper.build(code, ScriptFunction.RENDER, "{}", null)
        val lines = src.lines()
        assertEquals("function render(ctx) {", lines[ScriptWrapper.CODE_LINE_OFFSET])
        // render()'s tree goes through the canvas recorder; the other functions are called as is.
        assertTrue(src.contains("__wcCanvas.finish(render(ctx))"))
        assertTrue(src.startsWith(CanvasRecorder.PRELUDE))
        val onAction = ScriptWrapper.build(code, ScriptFunction.ON_ACTION, "{}", "{\"id\":\"a\"}")
        assertTrue(onAction.contains(" onAction(ctx, action)"))
        assertTrue(!onAction.contains("finish(onAction"))
        assertEquals(CanvasRecorder.LINE_COUNT + 3, ScriptWrapper.CODE_LINE_OFFSET)
    }

    @Test
    fun preludeCarriesTheLimits() {
        assertTrue(CanvasRecorder.PRELUDE.endsWith("})({ops:600,frames:24,perTree:4,maxDp:${WidgetLimits.CANVAS_MAX_DP},text:500});\n"))
    }

    @Test
    fun runtimeErrorsMapToWidgetLines() {
        val o = ScriptWrapper.CODE_LINE_OFFSET
        // A frame inside the recorder (before the widget code) is skipped in favour of the widget line.
        val raw = """{"e":"Cannot read properties of undefined (reading 'x')","n":"TypeError","s":"TypeError: Cannot read\n    at Recorder.num (<expression>:120:5)\n    at render (<expression>:${o + 2}:21)\n    at <expression>:${o + 4}:60"}"""
        val r = ScriptWrapper.parse(raw, codeLines = 3) as ScriptResult.Error
        assertEquals(ScriptResult.Kind.RUNTIME, r.kind)
        assertEquals("TypeError: Cannot read properties of undefined (reading 'x')", r.message)
        assertEquals(2, r.line)
        assertEquals(21, r.column)
    }

    @Test
    fun okResults() {
        val r = ScriptWrapper.parse("""{"d":true,"v":{"type":"text","value":"a"}}""", 3) as ScriptResult.Ok
        assertTrue(r.defined)
        assertTrue(r.valueJson.contains("\"type\":\"text\""))
        val missing = ScriptWrapper.parse("""{"d":false,"v":null}""", 3) as ScriptResult.Ok
        assertEquals(false, missing.defined)
        assertEquals("null", missing.valueJson)
        assertEquals("null", (ScriptWrapper.parse("""{"d":true}""", 3) as ScriptResult.Ok).valueJson)
    }

    @Test
    fun syntaxErrorsFindTheirLineFromTheSourceLine() {
        val bad = "function render(ctx) {\n  return { type: 'text' value: 'a' };\n}"
        val text = "Uncaught SyntaxError: Unexpected identifier 'value'\n  return { type: 'text' value: 'a' };\n"
        val r = ScriptWrapper.parseEngineError(text, bad)
        assertEquals(ScriptResult.Kind.COMPILE, r.kind)
        assertEquals("SyntaxError: Unexpected identifier 'value'", r.message)
        assertEquals(2, r.line)
        assertNull(r.column)

        val ambiguous = ScriptWrapper.parseEngineError("Uncaught SyntaxError: x\n}\n", "a\n}\n}")
        assertNull(ambiguous.line)
    }
}
