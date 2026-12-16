package com.anythingllm.widgets

import com.anythingllm.widgets.runtime.HttpRequestSpec
import com.anythingllm.widgets.runtime.HttpResultData
import com.anythingllm.widgets.runtime.SavedResponses
import com.anythingllm.widgets.runtime.WidgetLinks
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SavedResponsesTest {
    private fun spec(id: String, url: String) = HttpRequestSpec(id, url, "GET", emptyMap(), null)
    private fun http(status: Int, text: String = "") = HttpResultData(status in 200..299, status, text, null, null)
    private val offline = HttpResultData.failed("network")
    private val a = spec("item", "https://x.com/a")
    private val b = spec("item", "https://x.com/b")

    /** What the database holds after [spec] was answered with "good". */
    private fun savedFor(spec: HttpRequestSpec): SavedResponses {
        val stored = SavedResponses(JSONObject()).resolve(spec, http(200, "good"), sameId = true).toJson().toString()
        return SavedResponses(JSONObject().put(spec.id, JSONObject(stored)))
    }

    @Test
    fun aFailureShowsTheLastGoodAnswer() {
        val shown = savedFor(a).resolve(a, offline, sameId = false)
        assertTrue(shown.ok && shown.stale)
        assertEquals("good", shown.text)
        // And it survives being stored and failing again.
        val again = SavedResponses(JSONObject().put("item", JSONObject(shown.toJson().toString()))).resolve(a, http(503), sameId = false)
        assertEquals("good", again.text)
    }

    @Test
    fun aDifferentAddressOnlyReusesTheAnswerOnAScheduledRefresh() {
        assertFalse(savedFor(a).resolve(b, offline, sameId = false).ok)
        assertEquals("good", savedFor(a).resolve(b, offline, sameId = true).text)
    }

    @Test
    fun successReplacesWhatWasSaved() {
        val shown = savedFor(a).resolve(a, http(200, "new"), sameId = true)
        assertEquals("new", shown.text)
        assertFalse(shown.stale)
    }

    @Test
    fun onlyLastingOrUncoveredFailuresAreReported() {
        fun problem(result: HttpResultData, saved: SavedResponses) = SavedResponses.problem("item", result, saved.resolve(a, result, false))
        assertNull(problem(offline, savedFor(a)))
        assertNull(problem(http(429), savedFor(a)))
        assertEquals("Request 'item' failed (HTTP 401); showing saved data", problem(http(401), savedFor(a)))
        assertEquals("Request 'item' failed (network)", problem(offline, SavedResponses(JSONObject())))
    }

    @Test
    fun linksAreWebAddressesOnly() {
        listOf("https://news.ycombinator.com/item?id=1", "http://x.com", " https://x.com/#a ").forEach { assertEquals(it.trim(), WidgetLinks.parse(it)) }
        listOf("javascript:alert(1)", "intent://x#Intent;end", "file:///data", "https://", "x.com", "https://user@x.com", "https://x.com/a b").forEach { assertNull(it, WidgetLinks.parse(it)) }
    }
}
