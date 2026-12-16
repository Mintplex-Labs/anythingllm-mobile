package com.anythingllm.widgets.runtime

import com.anythingllm.widgets.WidgetLimits
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.net.IDN
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress

/** One request a widget's load() asked for. */
data class HttpRequestSpec(
    val id: String,
    val url: String,
    val method: String,
    val headers: Map<String, String>,
    val body: String?,
) {
    /** Identity for reusing one response across the three dry-run sizes. */
    val dedupeKey: String get() = listOf(method, url, headers.toSortedMap().toString(), body ?: "").joinToString("\u0000")

    /** [dedupeKey] as a short hash, for storing. Made from the script's own text, so it holds no secret values. */
    val storageKey: String get() = java.security.MessageDigest.getInstance("SHA-256")
        .digest(dedupeKey.toByteArray()).take(12).joinToString("") { "%02x".format(it) }
}

/** What a script sees in `ctx.data[id]`. */
data class HttpResultData(
    val ok: Boolean,
    val status: Int,
    val text: String,
    /** Parsed body: JSONObject, JSONArray, a primitive, JSONObject.NULL, or null when not JSON. */
    val json: Any?,
    val error: String?,
    /** [HttpRequestSpec.storageKey] of the request that got it, so a later failure can fall back to it. */
    val key: String? = null,
    /** The request failed and this is the last good answer. */
    val stale: Boolean = false,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("ok", ok)
        put("status", status)
        put("text", text)
        put("json", json ?: JSONObject.NULL)
        if (error != null) put("error", error)
        if (key != null) put(KEY, key)
        if (stale) put("stale", true)
    }

    companion object {
        private const val KEY = "_request"

        /** Reads back what [toJson] wrote. */
        fun fromJson(o: JSONObject) = HttpResultData(
            ok = o.optBoolean("ok"),
            status = o.optInt("status"),
            text = o.optString("text"),
            json = o.opt("json").takeIf { it != JSONObject.NULL },
            error = if (o.has("error")) o.optString("error") else null,
            key = if (o.has(KEY)) o.optString(KEY) else null,
        )

        fun failed(error: String) = HttpResultData(ok = false, status = 0, text = "", json = null, error = error)
    }
}

/** A host a widget declared, and whether the user approved it. */
data class HostRule(val host: String, val approved: Boolean)

/** A declared secret and its decrypted value (null while unset). */
data class SecretBinding(val name: String, val host: String, val value: String?)

/** Outcome of checking one request against a widget's hosts and secrets. */
sealed class RequestPlan {
    abstract val request: HttpRequestSpec

    /** Ready to send. [secretHeaderNames] are headers that carry a secret (dropped on a cross-host redirect). */
    data class Ready(
        override val request: HttpRequestSpec,
        val url: String,
        val host: String,
        val headers: Map<String, String>,
        val body: String?,
        val secretHeaderNames: Set<String>,
        val bodyHasSecret: Boolean,
        val urlHasSecret: Boolean,
        val secretValues: List<String>,
    ) : RequestPlan()

    /**
     * Not sendable. [code] goes into the script's `ctx.data[id].error`; [detail] is for validation
     * messages. [fatal] means the script itself is wrong (a dry run fails) rather than waiting on the
     * user (unapproved host, unset secret).
     */
    data class Refused(
        override val request: HttpRequestSpec,
        val code: String,
        val detail: String,
        val fatal: Boolean,
    ) : RequestPlan()
}

/**
 * Network rules for widget requests that need no network: host normalisation and matching,
 * placeholder parsing and substitution, private address detection, redaction, and checking a
 * load() result. Pure JVM so it can be unit tested.
 */
object HttpRules {
    val SECRET_NAME = Regex("^[A-Z][A-Z0-9_]{1,31}$")
    private val PLACEHOLDER = Regex("""\{\{\s*secret:([A-Za-z0-9_]+)\s*\}\}""")
    private val HOSTNAME = Regex("^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$")
    private val HEADER_NAME = Regex("^[!#$%&'*+.^_`|~0-9A-Za-z-]+$")
    private val FORBIDDEN_HEADERS = setOf("host", "content-length", "transfer-encoding", "connection", "cookie")
    const val REDACTED = "[redacted]"

    /**
     * Normalises a host the model or user typed: lower case, punycode, no scheme, path, port or
     * trailing dot. Null when it is not a DNS name (IP literals and single-label names like
     * `localhost` are refused).
     */
    fun normalizeHost(input: String): String? {
        var h = input.trim().lowercase()
        if (h.isEmpty()) return null
        val scheme = h.indexOf("://")
        if (scheme >= 0) h = h.substring(scheme + 3)
        h = h.substringBefore('/').substringBefore('?').substringBefore('#')
        if (h.contains('@')) return null
        if (h.startsWith('[')) return null
        h = h.substringBefore(':').trimEnd('.')
        val ascii = try {
            IDN.toASCII(h, IDN.USE_STD3_ASCII_RULES).lowercase()
        } catch (e: IllegalArgumentException) {
            return null
        }
        if (!HOSTNAME.matches(ascii)) return null
        // A numeric last label means an IPv4 literal (or nonsense); only names are allowed.
        if (ascii.substringAfterLast('.').all { it.isDigit() }) return null
        return ascii
    }

    /** Hosts match exactly after normalisation; subdomains are separate hosts. */
    fun hostMatches(requestHost: String, declaredHost: String): Boolean {
        val a = normalizeHost(requestHost) ?: return false
        val b = normalizeHost(declaredHost) ?: return false
        return a == b
    }

    /** Secret names referenced as `{{secret:NAME}}` in [text], in order of first use. */
    fun placeholders(text: String): List<String> =
        PLACEHOLDER.findAll(text).map { it.groupValues[1] }.distinct().toList()

    /** Replaces every placeholder using [values]; a name not in the map is left as-is. */
    fun substitute(text: String, values: Map<String, String>): String =
        PLACEHOLDER.replace(text) { m -> values[m.groupValues[1]] ?: m.value }

    /** Replaces every literal occurrence of each secret value with `[redacted]`. */
    fun redact(text: String, secretValues: Collection<String>): String {
        var out = text
        secretValues.filter { it.isNotEmpty() }.distinct().sortedByDescending { it.length }.forEach { value ->
            out = out.replace(value, REDACTED)
            val encoded = java.net.URLEncoder.encode(value, "UTF-8")
            if (encoded != value) out = out.replace(encoded, REDACTED)
        }
        return out
    }

    /**
     * True for any address a widget must not reach: loopback, unspecified, private, link-local,
     * carrier-grade NAT, multicast, documentation/benchmark ranges, unique-local IPv6, and IPv6
     * forms that embed one of those IPv4 addresses.
     */
    fun isPrivateAddress(address: InetAddress): Boolean {
        if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress ||
            address.isSiteLocalAddress || address.isMulticastAddress
        ) return true
        val b = address.address.map { it.toInt() and 0xff }
        return when (address) {
            is Inet4Address -> isPrivateV4(b)
            is Inet6Address -> isPrivateV6(b)
            else -> true
        }
    }

    private fun isPrivateV4(b: List<Int>): Boolean {
        val (a0, a1, a2) = Triple(b[0], b[1], b[2])
        return a0 == 0 || a0 == 10 || a0 == 127 ||
            (a0 == 100 && a1 in 64..127) ||
            (a0 == 169 && a1 == 254) ||
            (a0 == 172 && a1 in 16..31) ||
            (a0 == 192 && a1 == 0 && a2 == 0) ||
            (a0 == 192 && a1 == 0 && a2 == 2) ||
            (a0 == 192 && a1 == 168) ||
            (a0 == 198 && a1 in 18..19) ||
            (a0 == 198 && a1 == 51 && a2 == 100) ||
            (a0 == 203 && a1 == 0 && a2 == 113) ||
            a0 >= 224
    }

    private fun isPrivateV6(b: List<Int>): Boolean {
        if (b.all { it == 0 }) return true
        if (b.subList(0, 15).all { it == 0 } && b[15] == 1) return true
        if ((b[0] and 0xfe) == 0xfc) return true // fc00::/7 unique local
        if (b[0] == 0xfe && (b[1] and 0xc0) == 0x80) return true // fe80::/10
        if (b[0] == 0xfe && (b[1] and 0xc0) == 0xc0) return true // fec0::/10
        if (b[0] == 0xff) return true
        if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8) return true // documentation
        // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), NAT64 (64:ff9b::/96): judge the embedded IPv4.
        val mapped = b.subList(0, 10).all { it == 0 } && b[10] == 0xff && b[11] == 0xff
        val compatible = b.subList(0, 12).all { it == 0 }
        val nat64 = b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b && b.subList(4, 12).all { it == 0 }
        if (mapped || compatible || nat64) return isPrivateV4(b.subList(12, 16))
        // 6to4 (2002:V4ADDR::/48)
        if (b[0] == 0x20 && b[1] == 0x02) return isPrivateV4(b.subList(2, 6))
        return false
    }

    /**
     * Reads what load() returned into request specs. Returns the specs, or an error message for the
     * model when the shape is wrong. A missing load() is passed as JSON null and means no requests.
     */
    fun parseRequests(value: Any?): Pair<List<HttpRequestSpec>, String?> {
        if (value == null || value == JSONObject.NULL) return emptyList<HttpRequestSpec>() to null
        if (value !is JSONArray) {
            return emptyList<HttpRequestSpec>() to "load() must return an array of requests like [{ id: 'main', url: 'https://...' }], it returned ${TreeValidator.describe(value)}"
        }
        if (value.length() > WidgetLimits.REQUESTS_PER_REFRESH) {
            return emptyList<HttpRequestSpec>() to "load() returned ${value.length()} requests, the limit is ${WidgetLimits.REQUESTS_PER_REFRESH}; combine or drop some"
        }
        val out = mutableListOf<HttpRequestSpec>()
        val ids = mutableSetOf<String>()
        for (i in 0 until value.length()) {
            val where = "load() request [$i]"
            val r = value.opt(i) as? JSONObject
                ?: return out to "$where must be an object like { id: 'main', url: 'https://...' }"
            val id = r.opt("id")
            if (id !is String || id.isBlank()) return out to "$where needs an 'id' string; render reads the result as ctx.data[id]"
            if (!ids.add(id)) return out to "$where reuses id '$id'; each request needs its own id"
            val url = r.opt("url")
            if (url !is String || url.isBlank()) return out to "$where ('$id') needs a 'url' string"
            val method = when (val m = r.opt("method")) {
                null, JSONObject.NULL -> "GET"
                is String -> m.uppercase().takeIf { it == "GET" || it == "POST" }
                    ?: return out to "$where ('$id') method must be 'GET' or 'POST', got '$m'"
                else -> return out to "$where ('$id') method must be 'GET' or 'POST'"
            }
            val headers = linkedMapOf<String, String>()
            when (val h = r.opt("headers")) {
                null, JSONObject.NULL -> Unit
                is JSONObject -> for (key in h.keys()) {
                    val v = h.opt(key)
                    if (v !is String) return out to "$where ('$id') header '$key' must be a string value"
                    if (!HEADER_NAME.matches(key)) return out to "$where ('$id') header name '$key' is not valid"
                    if (key.lowercase() in FORBIDDEN_HEADERS) return out to "$where ('$id') may not set the '$key' header"
                    if (v.any { it == '\r' || it == '\n' }) return out to "$where ('$id') header '$key' contains a line break"
                    headers[key] = v
                }
                else -> return out to "$where ('$id') headers must be an object of strings"
            }
            val body = when (val b = r.opt("body")) {
                null, JSONObject.NULL -> null
                is String -> b
                else -> return out to "$where ('$id') body must be a string; use JSON.stringify(...)"
            }
            if (body != null && method == "GET") return out to "$where ('$id') has a body; set method: 'POST' or drop the body"
            out.add(HttpRequestSpec(id, url, method, headers, body))
        }
        return out to null
    }

    /**
     * Checks [request] against the widget's hosts and secrets and substitutes placeholders. A
     * secret is substituted only when the request host equals the secret's host.
     */
    fun plan(request: HttpRequestSpec, hosts: List<HostRule>, secrets: List<SecretBinding>): RequestPlan {
        fun refuse(code: String, detail: String, fatal: Boolean) = RequestPlan.Refused(request, code, detail, fatal)
        val label = "request '${request.id}'"

        val template = request.url.trim()
        if (!template.startsWith("https://", ignoreCase = true)) {
            return refuse("https_only", "$label: url must start with https://", true)
        }
        val authority = template.substring(8).substringBefore('/').substringBefore('?').substringBefore('#')
        if (PLACEHOLDER.containsMatchIn(authority)) {
            return refuse("invalid_url", "$label: a secret placeholder cannot be part of the host", true)
        }
        val parsed = template.toHttpUrlOrNull()
            ?: return refuse("invalid_url", "$label: '${request.url.take(120)}' is not a valid URL", true)
        val host = parsed.host
        val rule = hosts.firstOrNull { hostMatches(host, it.host) }
            ?: return refuse(
                "host_not_declared",
                "$label calls $host, which is not in allowedHosts; add '$host' to allowedHosts",
                true,
            )

        val used = (placeholders(template) + request.headers.values.flatMap { placeholders(it) } +
            placeholders(request.body ?: "")).distinct()
        val values = mutableMapOf<String, String>()
        var missing: String? = null
        for (name in used) {
            val secret = secrets.firstOrNull { it.name == name }
                ?: return refuse(
                    "secret_unknown",
                    "$label uses {{secret:$name}}, but no secret named $name is declared; add it to secrets with host '$host'",
                    true,
                )
            if (!hostMatches(host, secret.host)) {
                return refuse(
                    "secret_wrong_host",
                    "$label sends secret $name to $host, but that secret may only go to ${secret.host}",
                    true,
                )
            }
            if (secret.value == null) missing = missing ?: name else values[name] = secret.value
        }

        if (!rule.approved) {
            return refuse("host_not_approved", "live data not tested: host $host is not approved yet", false)
        }
        if (missing != null) {
            return refuse("secret_missing", "live data not tested: secret $missing has no value yet", false)
        }

        val url = substitute(template, values)
        val finalUrl = url.toHttpUrlOrNull()
        if (finalUrl == null || finalUrl.host != host) {
            return refuse("invalid_url", "$label: the URL is not valid once secrets are filled in", true)
        }
        val secretHeaders = mutableSetOf<String>()
        val headers = request.headers.mapValues { (name, value) ->
            if (placeholders(value).isNotEmpty()) secretHeaders.add(name)
            substitute(value, values)
        }
        if (headers.values.any { v -> v.any { it == '\r' || it == '\n' || (it < ' ' && it != '\t') || it == '\u007f' } }) {
            return refuse("invalid_header", "$label: a header value contains a control character once secrets are filled in", true)
        }
        return RequestPlan.Ready(
            request = request,
            url = finalUrl.toString(),
            host = host,
            headers = headers,
            body = request.body?.let { substitute(it, values) },
            secretHeaderNames = secretHeaders,
            bodyHasSecret = placeholders(request.body ?: "").isNotEmpty(),
            urlHasSecret = placeholders(template).isNotEmpty(),
            secretValues = values.values.toList(),
        )
    }
}
