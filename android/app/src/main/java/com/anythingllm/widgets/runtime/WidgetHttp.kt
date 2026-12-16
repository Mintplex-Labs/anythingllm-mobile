package com.anythingllm.widgets.runtime

import com.anythingllm.widgets.WidgetLimits
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dns
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.Buffer
import org.json.JSONTokener
import java.io.IOException
import java.io.InterruptedIOException
import java.net.InetAddress
import java.net.Proxy
import java.net.UnknownHostException
import java.nio.charset.Charset
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException
import kotlin.coroutines.resume

/** Thrown by [SafeDns] when a host resolves to an address widgets may not reach. */
class PrivateAddressException(host: String) : UnknownHostException("$host resolves to a private address")

/**
 * Refuses hosts that resolve to loopback, private or link-local addresses. Checked after DNS so a
 * public name pointing at 192.168.x.x is caught; any private answer refuses the whole host so a
 * mixed answer cannot be used to reach the LAN.
 */
object SafeDns : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
        val addresses = Dns.SYSTEM.lookup(hostname)
        if (addresses.isEmpty() || addresses.any { HttpRules.isPrivateAddress(it) }) {
            throw PrivateAddressException(hostname)
        }
        return addresses
    }
}

/**
 * Sends widget requests. Every rule in the contract's "Network and secrets" section is enforced
 * here or in [HttpRules.plan]: https only, approved hosts only (redirects included), no private
 * addresses, 5 s per request, 256 KB body cap, secret values redacted from what the script sees.
 * No cookies, no cache, no system proxy (a proxy would resolve names where [SafeDns] cannot see).
 */
class WidgetHttp(client: OkHttpClient? = null) {
    private val client: OkHttpClient = client ?: OkHttpClient.Builder()
        .dns(SafeDns)
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .callTimeout(WidgetLimits.REQUEST_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .build()

    /**
     * Sends [plan]. [approvedHosts] bounds where redirects may go; [redactValues] are every secret
     * value the widget holds, scrubbed from the response text before the script sees it.
     */
    suspend fun execute(plan: RequestPlan.Ready, approvedHosts: Set<String>, redactValues: Collection<String>): HttpResultData {
        return try {
            withContext(Dispatchers.IO) { send(plan, approvedHosts, redactValues) }
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            HttpResultData.failed(errorCode(e))
        }
    }

    private suspend fun send(plan: RequestPlan.Ready, approvedHosts: Set<String>, redactValues: Collection<String>): HttpResultData {
        var url = plan.url
        var method = plan.request.method
        var body = plan.body
        var headers = plan.headers
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(WidgetLimits.REQUEST_TIMEOUT_MS)

        repeat(MAX_REDIRECTS + 1) {
            val builder = Request.Builder().url(url).header("User-Agent", USER_AGENT)
            try {
                headers.forEach { (k, v) -> builder.header(k, v) }
            } catch (e: IllegalArgumentException) {
                // OkHttp's message can quote the header value, which may be a secret.
                return HttpResultData.failed("invalid_header")
            }
            if (method == "POST") {
                val type = headers.entries.firstOrNull { it.key.equals("content-type", true) }?.value?.toMediaTypeOrNull()
                builder.post((body ?: "").toRequestBody(type))
            } else {
                builder.get()
            }
            val remaining = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime())
            if (remaining <= 0) return HttpResultData.failed("timeout")
            val call = client.newBuilder().callTimeout(remaining, TimeUnit.MILLISECONDS).build().newCall(builder.build())

            await(call).use { response ->
                if (response.isRedirect) {
                    val location = response.header("Location")
                        ?: return read(response, redactValues)
                    val next = response.request.url.resolve(location)
                        ?: return HttpResultData.failed("redirect_blocked")
                    if (!next.isHttps) return HttpResultData.failed("redirect_blocked")
                    if (approvedHosts.none { HttpRules.hostMatches(next.host, it) }) {
                        return HttpResultData.failed("redirect_blocked")
                    }
                    val crossHost = !HttpRules.hostMatches(next.host, plan.host)
                    val code = response.code
                    val keepsBody = code == 307 || code == 308
                    if (crossHost) {
                        // Secrets are bound to one host; never carry them to another.
                        if (keepsBody && plan.bodyHasSecret && method == "POST") return HttpResultData.failed("redirect_blocked")
                        headers = headers.filterKeys { it !in plan.secretHeaderNames }
                    }
                    if (!keepsBody && method == "POST") {
                        method = "GET"
                        body = null
                    }
                    url = next.toString()
                    return@repeat
                }
                return read(response, redactValues)
            }
        }
        return HttpResultData.failed("too_many_redirects")
    }

    private fun read(response: Response, redactValues: Collection<String>): HttpResultData {
        val source = response.body?.source()
        val buffer = Buffer()
        if (source != null) {
            while (buffer.size < WidgetLimits.RESPONSE_BYTES) {
                val n = source.read(buffer, minOf(8192L, WidgetLimits.RESPONSE_BYTES - buffer.size))
                if (n == -1L) break
            }
        }
        val charset = response.body?.contentType()?.charset(Charsets.UTF_8) ?: Charsets.UTF_8
        val raw = decode(buffer.readByteArray(), charset)
        val text = HttpRules.redact(raw, redactValues)
        val trimmed = text.trimStart()
        val json = if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            try {
                JSONTokener(text).nextValue()
            } catch (e: Exception) {
                null
            }
        } else null
        return HttpResultData(ok = response.isSuccessful, status = response.code, text = text, json = json, error = null)
    }

    private fun decode(bytes: ByteArray, charset: Charset): String = try {
        String(bytes, charset)
    } catch (e: Exception) {
        String(bytes, Charsets.UTF_8)
    }

    private suspend fun await(call: Call): Response = suspendCancellableCoroutine { cont ->
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (cont.isActive) cont.resumeWith(Result.failure(e))
            }

            override fun onResponse(call: Call, response: Response) {
                if (cont.isActive) cont.resume(response) else response.close()
            }
        })
    }

    companion object {
        private const val MAX_REDIRECTS = 5
        private const val USER_AGENT = "AnythingLLM-Widget"

        /** Short error code for the script; never includes exception text, which can quote a URL. */
        internal fun errorCode(e: Throwable): String {
            var t: Throwable? = e
            while (t != null) {
                when (t) {
                    is PrivateAddressException -> return "private_address"
                    is UnknownHostException -> return "dns"
                    is SSLException -> return "tls"
                    is InterruptedIOException -> return "timeout"
                }
                t = t.cause
            }
            return "network"
        }
    }
}
