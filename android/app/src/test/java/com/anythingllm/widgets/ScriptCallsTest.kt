package com.anythingllm.widgets

import com.anythingllm.widgets.runtime.HttpRequestSpec
import com.anythingllm.widgets.runtime.HttpResultData
import com.anythingllm.widgets.runtime.ScriptCalls
import com.anythingllm.widgets.runtime.ScriptFunction
import com.anythingllm.widgets.runtime.ScriptResult
import com.anythingllm.widgets.runtime.ScriptSession
import com.anythingllm.widgets.runtime.ScriptStop
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class ScriptCallsTest {
    /** Stands in for the engine: [answer] gets the function and its ctx and returns the JSON value. */
    private class FakeSession(val answer: (ScriptFunction, JSONObject) -> Any?) : ScriptSession {
        var calls = 0
        override suspend fun call(code: String, fn: ScriptFunction, ctxJson: String, actionJson: String?): ScriptResult {
            calls++
            return when (val v = answer(fn, JSONObject(ctxJson))) {
                is ScriptResult -> v
                else -> ScriptResult.Ok(true, (v ?: JSONObject.NULL).toString())
            }
        }
    }

    private fun request(id: String) = JSONObject().put("id", id).put("url", "https://x.com/$id")
    private fun requests(vararg ids: String) = JSONArray(ids.map(::request))
    private fun ok(text: String) = HttpResultData(true, 200, text, null, null)

    private fun load(s: ScriptSession, send: suspend (List<HttpRequestSpec>) -> List<HttpResultData>) = runBlocking {
        ScriptCalls.load(s, "", { JSONObject().put("data", it).toString() }, send)
    }

    private fun stopped(block: () -> Unit): String {
        try {
            block()
        } catch (e: ScriptStop) {
            return e.message!!
        }
        fail("expected ScriptStop")
        return ""
    }

    @Test
    fun laterRoundsSeeEarlierResponses() {
        val s = FakeSession { _, ctx ->
            val list = ctx.getJSONObject("data").optJSONObject("list") ?: return@FakeSession requests("list")
            requests(*list.getString("text").split(",").toTypedArray())
        }
        val rounds = mutableListOf<List<String>>()
        val data = load(s) { specs ->
            rounds.add(specs.map { it.id })
            specs.map { ok(if (it.id == "list") "a,b" else "item") }
        }
        assertEquals(listOf(listOf("list"), listOf("a", "b")), rounds)
        assertEquals(setOf("list", "a", "b"), data.keys().asSequence().toSet())
    }

    @Test
    fun aFixedListIsSentOnce() {
        val s = FakeSession { _, _ -> requests("a", "b") }
        var sent = 0
        load(s) { specs -> specs.map { sent++; ok("") } }
        assertEquals(2, sent)
        assertEquals(2, s.calls)
    }

    @Test
    fun endlessRoundsStop() {
        val s = FakeSession { _, ctx -> requests("r${ctx.getJSONObject("data").length()}") }
        assertEquals(WidgetLimits.LOAD_ROUNDS, load(s) { specs -> specs.map { ok("") } }.length())
        assertEquals(WidgetLimits.LOAD_ROUNDS, s.calls)
    }

    @Test
    fun tooManyRequestsAcrossRoundsFails() {
        val s = FakeSession { _, ctx ->
            if (ctx.getJSONObject("data").length() == 0) requests("list")
            else requests(*(1..WidgetLimits.REQUESTS_PER_REFRESH).map { "i$it" }.toTypedArray())
        }
        assertTrue(stopped { load(s) { specs -> specs.map { ok("") } } }.contains("the limit is ${WidgetLimits.REQUESTS_PER_REFRESH} per refresh"))
    }

    @Test
    fun responsesPastTheTotalAreDropped() {
        val big = "x".repeat(WidgetLimits.RESPONSE_BYTES)
        val data = load(FakeSession { _, _ -> requests("a", "b", "c") }) { specs -> specs.map { ok(big) } }
        assertTrue(data.getJSONObject("b").getBoolean("ok"))
        assertEquals("data_too_large", data.getJSONObject("c").getString("error"))
    }

    @Test
    fun onDataKeepsOrChangesState() = runBlocking {
        fun answering(v: Any?) = FakeSession { _, _ -> v }
        assertEquals(5, ScriptCalls.onData(answering(JSONObject("""{"state":{"n":5}}""")), "", "{}").state!!.getInt("n"))
        assertNull(ScriptCalls.onData(answering(null), "", "{}").state)
        val missing = ScriptCalls.onData(answering(ScriptResult.Ok(false, "null")), "", "{}")
        assertFalse(missing.defined)
        assertTrue(stopped { runBlocking { ScriptCalls.onData(answering(JSONObject("""{"state":[1]}""")), "", "{}") } }.startsWith("onData(): state must be an object"))
    }

    @Test
    fun failuresNameTheFunctionAndLine() {
        val s = FakeSession { _, _ -> ScriptResult.Error(ScriptResult.Kind.TIMEOUT, "ran too long", 4) }
        assertEquals("onAction() failed: ran too long (line 4)", stopped { runBlocking { ScriptCalls.onAction(s, "", "{}", JSONObject()) } })
    }

    @Test
    fun actionsTriesEveryHandlerBeforeRepeats() {
        val rows = (1..9).joinToString(",") { """{"type":"button","actionId":"open","payload":$it}""" }
        val tree = JSONObject("""{"type":"vstack","children":[{"type":"list","children":[$rows]},{"type":"button","actionId":"reset"},{"type":"canvas","actionId":"reset"}]}""")
        val actions = ScriptCalls.actions(tree, 3)
        assertEquals(listOf("open", "reset", "open"), actions.map { it.getString("id") })
        assertEquals(1, actions[0].getInt("payload"))
    }
}
