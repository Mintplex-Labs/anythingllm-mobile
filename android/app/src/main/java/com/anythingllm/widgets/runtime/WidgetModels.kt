package com.anythingllm.widgets.runtime

import com.anythingllm.widgets.WidgetLimits
import com.anythingllm.widgets.WidgetSize
import com.anythingllm.widgets.data.WidgetEntity
import com.anythingllm.widgets.data.WidgetHostEntity
import com.anythingllm.widgets.data.WidgetSecretEntity
import org.json.JSONArray
import org.json.JSONObject

/** A request the caller made that cannot be carried out; the message is shown to the user or model. */
class WidgetUserError(message: String) : Exception(message)

/** `WidgetSecretInput` in types.ts. */
data class SecretInput(val name: String, val label: String, val host: String)

/** `ValidateWidgetInput` in types.ts. */
data class ValidateInput(
    val code: String,
    val initialState: JSONObject?,
    val allowedHosts: List<String>?,
    val secrets: List<SecretInput>?,
    val widgetId: String?,
)

/** `WidgetValidationResult` in types.ts. */
data class ValidationResult(
    val ok: Boolean,
    val phase: String? = null,
    val size: WidgetSize? = null,
    val error: String? = null,
    val line: Int? = null,
    val column: Int? = null,
    val warnings: List<String> = emptyList(),
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("ok", ok)
        phase?.let { put("phase", it) }
        size?.let { put("size", it.key) }
        error?.let { put("error", it) }
        line?.let { put("line", it) }
        column?.let { put("column", it) }
        put("warnings", JSONArray(warnings))
    }

    /** One line for a promise rejection: where it failed, then the error. */
    fun describe(): String {
        if (ok) return "ok"
        val sizeKey = size?.key
        val where = listOfNotNull(
            phase?.let { "phase $it" },
            sizeKey?.let { "size $it" },
            line?.let { if (column != null) "line $it, column $column" else "line $it" },
        ).joinToString(", ")
        return if (where.isEmpty()) error.orEmpty() else "$error ($where)"
    }

    companion object {
        fun failed(phase: String, error: String, size: WidgetSize? = null, line: Int? = null, column: Int? = null, warnings: List<String> = emptyList()) =
            ValidationResult(false, phase, size, error, line, column, warnings)
    }
}

/** `WidgetPreviewResult` in types.ts: a validated tree, an error, or both (an earlier tree plus why the new one failed). */
data class RenderOutcome(val tree: JSONObject?, val error: String?) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("tree", tree ?: JSONObject.NULL)
        put("error", error ?: JSONObject.NULL)
    }
}

/** Result of a refresh: the error if it failed, and what each pinned copy now shows. */
data class RefreshOutcome(val error: String?, val instances: Map<Int, RenderOutcome>)

/** Parsing of bridge inputs and building of `WidgetRecord` JSON. */
object WidgetJson {
    fun record(widget: WidgetEntity, hosts: List<WidgetHostEntity>, secrets: List<WidgetSecretEntity>, pinnedCount: Int): JSONObject {
        val needsSetup = hosts.any { !it.approved } || secrets.any { !it.isSet }
        return JSONObject().apply {
            put("id", widget.id)
            put("name", widget.name)
            put("description", widget.description ?: JSONObject.NULL)
            put("code", widget.code)
            put("draftCode", widget.draftCode ?: JSONObject.NULL)
            put("state", parseObject(widget.stateJson))
            put("refreshIntervalMins", widget.refreshIntervalMins)
            put("defaultSize", widget.defaultSize)
            put("threadSlug", widget.threadSlug)
            put("hosts", JSONArray().apply {
                hosts.forEach { put(JSONObject().put("host", it.host).put("approved", it.approved)) }
            })
            put("secrets", JSONArray().apply {
                secrets.forEach {
                    put(JSONObject().put("name", it.name).put("label", it.label).put("host", it.host).put("isSet", it.isSet))
                }
            })
            put("needsSetup", needsSetup)
            put("pinnedCount", pinnedCount)
            put("lastError", widget.lastError ?: JSONObject.NULL)
            put("lastRefreshedAt", widget.lastRefreshedAt ?: JSONObject.NULL)
            put("createdAt", widget.createdAt)
            put("updatedAt", widget.updatedAt)
        }
    }

    fun parseObject(json: String?): JSONObject = try {
        if (json.isNullOrBlank()) JSONObject() else JSONObject(json)
    } catch (e: Exception) {
        JSONObject()
    }

    fun parseInput(json: String, what: String): JSONObject = try {
        JSONObject(json)
    } catch (e: Exception) {
        throw WidgetUserError("$what is not a valid JSON object")
    }

    fun parseValidateInput(o: JSONObject): ValidateInput = ValidateInput(
        code = requireString(o, "code"),
        initialState = optObject(o, "initialState"),
        allowedHosts = optStringList(o, "allowedHosts"),
        secrets = optSecrets(o, "secrets"),
        widgetId = optString(o, "widgetId"),
    )

    fun requireString(o: JSONObject, key: String): String {
        val v = o.opt(key)
        if (v !is String) throw WidgetUserError("$key must be a string")
        return v
    }

    /** The string at [key], or null when absent or JSON null. */
    fun optString(o: JSONObject, key: String): String? = when (val v = o.opt(key)) {
        null, JSONObject.NULL -> null
        is String -> v
        else -> throw WidgetUserError("$key must be a string")
    }

    fun optObject(o: JSONObject, key: String): JSONObject? = when (val v = o.opt(key)) {
        null, JSONObject.NULL -> null
        is JSONObject -> v
        else -> throw WidgetUserError("$key must be an object")
    }

    fun optInt(o: JSONObject, key: String): Int? = when (val v = o.opt(key)) {
        null, JSONObject.NULL -> null
        is Number -> v.toInt()
        else -> throw WidgetUserError("$key must be a number")
    }

    fun optStringList(o: JSONObject, key: String): List<String>? = when (val v = o.opt(key)) {
        null, JSONObject.NULL -> null
        is JSONArray -> (0 until v.length()).map {
            v.opt(it) as? String ?: throw WidgetUserError("$key must be an array of strings")
        }
        else -> throw WidgetUserError("$key must be an array of strings")
    }

    fun optSecrets(o: JSONObject, key: String): List<SecretInput>? = when (val v = o.opt(key)) {
        null, JSONObject.NULL -> null
        is JSONArray -> (0 until v.length()).map {
            val s = v.opt(it) as? JSONObject ?: throw WidgetUserError("$key[$it] must be an object { name, label, host }")
            SecretInput(
                name = (s.opt("name") as? String)?.trim() ?: throw WidgetUserError("$key[$it].name must be a string"),
                label = (s.opt("label") as? String)?.trim().orEmpty(),
                host = (s.opt("host") as? String)?.trim() ?: throw WidgetUserError("$key[$it].host must be a string"),
            )
        }
        else -> throw WidgetUserError("$key must be an array of { name, label, host }")
    }

    fun parseSize(key: String?): WidgetSize =
        WidgetSize.fromKey(key) ?: throw WidgetUserError("size must be 'small', 'medium' or 'large'")
}

/** Checks of user/model supplied settings shared by validate, create and update. */
object WidgetParams {
    fun checkCode(code: String) {
        if (code.isBlank()) throw WidgetUserError("code is empty; it must define at least function render(ctx)")
        val bytes = code.toByteArray(Charsets.UTF_8).size
        if (bytes > WidgetLimits.CODE_BYTES) {
            throw WidgetUserError("code is $bytes bytes, the limit is ${WidgetLimits.CODE_BYTES}; shorten the script")
        }
    }

    fun normalizeHosts(hosts: List<String>): List<String> {
        val out = LinkedHashSet<String>()
        for (h in hosts) {
            val n = HttpRules.normalizeHost(h)
                ?: throw WidgetUserError("allowedHosts: '$h' is not a valid host name; use a bare name like api.example.com")
            out.add(n)
        }
        if (out.size > WidgetLimits.HOSTS_PER_WIDGET) {
            throw WidgetUserError("allowedHosts has ${out.size} hosts, the limit is ${WidgetLimits.HOSTS_PER_WIDGET}")
        }
        return out.toList()
    }

    /** Normalises secret hosts and checks names, duplicates, limits and that each host is declared. */
    fun normalizeSecrets(secrets: List<SecretInput>, hosts: List<String>): List<SecretInput> {
        if (secrets.size > WidgetLimits.SECRETS_PER_WIDGET) {
            throw WidgetUserError("secrets has ${secrets.size} entries, the limit is ${WidgetLimits.SECRETS_PER_WIDGET}")
        }
        val names = mutableSetOf<String>()
        return secrets.map { s ->
            if (!HttpRules.SECRET_NAME.matches(s.name)) {
                throw WidgetUserError("secret name '${s.name}' is not valid; use 2-32 capitals, digits or _, starting with a letter, e.g. API_KEY")
            }
            if (!names.add(s.name)) throw WidgetUserError("secret name '${s.name}' is declared twice")
            val host = HttpRules.normalizeHost(s.host)
                ?: throw WidgetUserError("secret ${s.name}: '${s.host}' is not a valid host name")
            if (host !in hosts) throw WidgetUserError("secret ${s.name} is bound to $host, which is not in allowedHosts; add it there")
            s.copy(host = host, label = s.label.ifBlank { s.name })
        }
    }

    fun checkState(state: JSONObject, what: String = "state") {
        val bytes = state.toString().toByteArray(Charsets.UTF_8).size
        if (bytes > WidgetLimits.STATE_BYTES) {
            throw WidgetUserError("$what is $bytes bytes, the limit is ${WidgetLimits.STATE_BYTES}; store less")
        }
    }
}
