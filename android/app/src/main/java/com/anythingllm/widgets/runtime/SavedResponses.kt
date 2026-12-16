package com.anythingllm.widgets.runtime

import org.json.JSONObject

/**
 * The last good responses of a widget. A request that fails gets the last good answer instead, so a
 * dropped connection or a busy server leaves the widget as it was rather than showing an error.
 */
internal class SavedResponses(previous: JSONObject) {
    private val byId = previous.keys().asSequence()
        .mapNotNull { id -> previous.optJSONObject(id)?.let { id to HttpResultData.fromJson(it) } }
        .filter { it.second.ok }.toMap()
    private val byKey = byId.values.filter { it.key != null }.associateBy { it.key }

    /**
     * [result], or when it failed the last good answer to the same request. With [sameId], an answer
     * to a different address under the same id will do: right for a scheduled refresh, where a
     * chained script may ask for a new item in the same place, and wrong after a tap or an edit,
     * where the address changed because something else is wanted.
     */
    fun resolve(spec: HttpRequestSpec, result: HttpResultData, sameId: Boolean): HttpResultData {
        if (result.ok) return result.copy(key = spec.storageKey)
        val saved = byKey[spec.storageKey] ?: byId[spec.id]?.takeIf { sameId } ?: return result
        return saved.copy(stale = true)
    }

    companion object {
        /** Worth a second try straight away: the network blinked or the server had a bad moment. */
        fun isBlip(r: HttpResultData) = !r.ok && (r.error in setOf("network", "dns") || r.status >= 500)

        /**
         * What to tell the user about [result], the raw answer to request [id], given what the script
         * was [shown]. Null when there is nothing to fix: saved data covers a passing failure.
         */
        fun problem(id: String, result: HttpResultData, shown: HttpResultData): String? {
            if (result.ok) return null
            val passing = result.status == 0 || result.status == 408 || result.status == 429 || result.status >= 500
            if (shown.stale && passing) return null
            val why = result.error ?: "HTTP ${result.status}"
            return if (shown.stale) "Request '$id' failed ($why); showing saved data" else "Request '$id' failed ($why)"
        }
    }
}

/** Links a widget may open: ordinary web addresses only. */
object WidgetLinks {
    private val WEB = Regex("""^https?://[^\s/?#@]+([/?#]\S*)?$""", RegexOption.IGNORE_CASE)
    private const val MAX_LENGTH = 2048

    /** The trimmed address, or null when it is not one a widget may open. */
    fun parse(value: String): String? = value.trim().takeIf { it.length <= MAX_LENGTH && WEB.matches(it) }
}
