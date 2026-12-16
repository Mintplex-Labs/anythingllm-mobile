package com.anythingllm.widgets

import com.anythingllm.widgets.runtime.HostRule
import com.anythingllm.widgets.runtime.HttpRequestSpec
import com.anythingllm.widgets.runtime.HttpRules
import com.anythingllm.widgets.runtime.RequestPlan
import com.anythingllm.widgets.runtime.SecretBinding
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress

class HttpRulesTest {
    private fun req(url: String, headers: Map<String, String> = emptyMap(), body: String? = null) =
        HttpRequestSpec("r", url, if (body != null) "POST" else "GET", headers, body)

    private fun ip(s: String) = InetAddress.getByName(s) // literals only: no DNS lookup

    @Test
    fun normalizesHosts() {
        assertEquals("api.example.com", HttpRules.normalizeHost("  API.Example.com. "))
        assertEquals("api.example.com", HttpRules.normalizeHost("https://api.example.com:8443/v1?q=1"))
        assertEquals("xn--bcher-kva.example", HttpRules.normalizeHost("bücher.example"))
        assertNull(HttpRules.normalizeHost("localhost"))
        assertNull(HttpRules.normalizeHost("192.168.1.10"))
        assertNull(HttpRules.normalizeHost("[::1]"))
        assertNull(HttpRules.normalizeHost("user@evil.com"))
        assertNull(HttpRules.normalizeHost("*.example.com"))
        assertNull(HttpRules.normalizeHost(""))
    }

    @Test
    fun hostMatchingIsExact() {
        assertTrue(HttpRules.hostMatches("API.example.com", "api.example.com"))
        assertFalse(HttpRules.hostMatches("evil.api.example.com", "api.example.com"))
        assertFalse(HttpRules.hostMatches("example.com", "api.example.com"))
        assertFalse(HttpRules.hostMatches("api.example.com.evil.com", "api.example.com"))
    }

    @Test
    fun placeholders() {
        assertEquals(listOf("API_KEY", "B"), HttpRules.placeholders("a{{secret:API_KEY}}b{{ secret:B }}{{secret:API_KEY}}"))
        assertEquals("x=K1&y={{secret:NOPE}}", HttpRules.substitute("x={{secret:A}}&y={{secret:NOPE}}", mapOf("A" to "K1")))
    }

    @Test
    fun secretSubstitutionIsBoundToItsHost() {
        val hosts = listOf(HostRule("api.good.com", true), HostRule("api.other.com", true))
        val secrets = listOf(SecretBinding("KEY", "api.good.com", "s3cr3t"))

        val ok = HttpRules.plan(req("https://api.good.com/v1?key={{secret:KEY}}", mapOf("Authorization" to "Bearer {{secret:KEY}}")), hosts, secrets)
        ok as RequestPlan.Ready
        assertEquals("https://api.good.com/v1?key=s3cr3t", ok.url)
        assertEquals("Bearer s3cr3t", ok.headers["Authorization"])
        assertEquals(setOf("Authorization"), ok.secretHeaderNames)

        val wrongHost = HttpRules.plan(req("https://api.other.com/?k={{secret:KEY}}"), hosts, secrets)
        wrongHost as RequestPlan.Refused
        assertEquals("secret_wrong_host", wrongHost.code)
        assertTrue(wrongHost.fatal)
        assertFalse(wrongHost.detail.contains("s3cr3t"))

        val inHost = HttpRules.plan(req("https://{{secret:KEY}}.good.com/"), hosts, secrets)
        assertEquals("invalid_url", (inHost as RequestPlan.Refused).code)

        val unknown = HttpRules.plan(req("https://api.good.com/", body = "{\"k\":\"{{secret:OTHER}}\"}"), hosts, secrets)
        assertEquals("secret_unknown", (unknown as RequestPlan.Refused).code)
    }

    @Test
    fun hostAndSecretStateRules() {
        val secrets = listOf(SecretBinding("KEY", "api.good.com", null))
        val unapproved = HttpRules.plan(req("https://api.good.com/"), listOf(HostRule("api.good.com", false)), secrets)
        unapproved as RequestPlan.Refused
        assertEquals("host_not_approved", unapproved.code)
        assertFalse(unapproved.fatal)

        val missing = HttpRules.plan(req("https://api.good.com/{{secret:KEY}}"), listOf(HostRule("api.good.com", true)), secrets)
        assertEquals("secret_missing", (missing as RequestPlan.Refused).code)

        val undeclared = HttpRules.plan(req("https://elsewhere.com/"), listOf(HostRule("api.good.com", true)), secrets)
        undeclared as RequestPlan.Refused
        assertEquals("host_not_declared", undeclared.code)
        assertTrue(undeclared.fatal)

        val http = HttpRules.plan(req("http://api.good.com/"), listOf(HostRule("api.good.com", true)), secrets)
        assertEquals("https_only", (http as RequestPlan.Refused).code)
    }

    @Test
    fun privateAddresses() {
        listOf(
            "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.1", "169.254.169.254",
            "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd00::1",
            "fc00::1", "ff02::1", "::ffff:192.168.1.1", "::ffff:127.0.0.1", "64:ff9b::a00:1", "2002:c0a8:0101::1",
        ).forEach { assertTrue(it, HttpRules.isPrivateAddress(ip(it))) }
        listOf("8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8")
            .forEach { assertFalse(it, HttpRules.isPrivateAddress(ip(it))) }
    }

    @Test
    fun redaction() {
        val out = HttpRules.redact("""{"echo":"abc123","q":"a%2Bb","nested":"xabc123x"}""", listOf("abc123", "a+b", ""))
        assertEquals("""{"echo":"[redacted]","q":"[redacted]","nested":"x[redacted]x"}""", out)
    }

    @Test
    fun parsesLoadResults() {
        val (ok, err) = HttpRules.parseRequests(JSONArray("""[{"id":"a","url":"https://x.com"},{"id":"b","url":"https://x.com","method":"post","body":"{}"}]"""))
        assertNull(err)
        assertEquals(listOf("GET", "POST"), ok.map { it.method })
        assertTrue(HttpRules.parseRequests(JSONArray((0 until 13).map { org.json.JSONObject().put("id", "$it").put("url", "https://x.com") })).second!!
            .contains("the limit is 12"))
        assertTrue(HttpRules.parseRequests(JSONArray("""[{"id":"a","url":"https://x.com"},{"id":"a","url":"https://x.com"}]""")).second!!.contains("reuses id"))
        assertTrue(HttpRules.parseRequests(JSONArray("""[{"id":"a","url":"https://x.com","headers":{"Host":"y"}}]""")).second!!.contains("Host"))
        assertTrue(HttpRules.parseRequests(JSONArray("""[{"id":"a","url":"https://x.com","body":"x"}]""")).second!!.contains("method: 'POST'"))
        assertTrue(HttpRules.parseRequests(org.json.JSONObject.NULL).first.isEmpty())
    }
}
