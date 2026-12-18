package com.anythingllm.widgets.runtime

import com.anythingllm.widgets.WidgetLimits
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** A script function failed ([error] set) or returned something the host cannot use. [message] is for the model and the user. */
internal class ScriptStop(val fn: ScriptFunction, val error: ScriptResult.Error?, message: String) : Exception(message)

/** What onAction() or onData() asked for. [state] is null when it left the saved state alone. */
internal data class StateChange(val defined: Boolean, val state: JSONObject?, val reload: Boolean)

/** Text for a failed call, with its position when known. */
internal fun scriptErrorText(fn: ScriptFunction, err: ScriptResult.Error): String {
    val where = when {
        err.line != null && err.column != null -> " (line ${err.line}, column ${err.column})"
        err.line != null -> " (line ${err.line})"
        else -> ""
    }
    return if (err.kind == ScriptResult.Kind.COMPILE) "the script does not parse: ${err.message}$where"
    else "${fn.jsName}() failed: ${err.message}$where"
}

/**
 * The data side of a script: load() in rounds, onData() and onAction(). Knows nothing of storage or
 * the network, so dry runs and real refreshes share it.
 */
internal object ScriptCalls {
    /**
     * Calls load() until it asks for nothing new, sending each round's requests with [send], so a
     * request can be built from an earlier response. An id already answered is not sent again: that
     * is how a load() that always returns the same list ends after one round. Stops after
     * [WidgetLimits.LOAD_ROUNDS] whatever the script says.
     *
     * [context] builds the ctx JSON from the data so far. Returns `ctx.data`.
     */
    suspend fun load(
        s: ScriptSession,
        code: String,
        context: (JSONObject) -> String,
        send: suspend (List<HttpRequestSpec>) -> List<HttpResultData>,
    ): JSONObject {
        val data = JSONObject()
        var bytes = 0
        repeat(WidgetLimits.LOAD_ROUNDS) {
            val ok = call(s, code, ScriptFunction.LOAD, context(data))
            val (specs, shapeError) = HttpRules.parseRequests(value(ok))
            if (shapeError != null) throw ScriptStop(ScriptFunction.LOAD, null, shapeError)
            val fresh = specs.filter { !data.has(it.id) }
            if (fresh.isEmpty()) return data
            val total = data.length() + fresh.size
            if (total > WidgetLimits.REQUESTS_PER_REFRESH) {
                throw ScriptStop(
                    ScriptFunction.LOAD, null,
                    "load() asked for $total requests over its rounds, the limit is ${WidgetLimits.REQUESTS_PER_REFRESH} per refresh; ask for fewer",
                )
            }
            fresh.zip(send(fresh)).forEach { (spec, result) ->
                // All of it is stored in one database row, which Android cannot read back past 2 MB. A
                // response is stored as its text and its parsed form, about twice its size, and escaping
                // can add more, so the stored form is what gets measured.
                val json = result.toJson()
                val size = json.toString().toByteArray().size
                val fits = bytes + size <= 2 * WidgetLimits.DATA_BYTES
                if (fits) bytes += size
                data.put(spec.id, if (fits) json else HttpResultData.failed("data_too_large").toJson())
            }
        }
        return data
    }

    /** Runs onData() once everything is loaded, so a script can keep something between refreshes. */
    suspend fun onData(s: ScriptSession, code: String, context: String): StateChange =
        stateChange(ScriptFunction.ON_DATA, call(s, code, ScriptFunction.ON_DATA, context))

    suspend fun onAction(s: ScriptSession, code: String, context: String, action: JSONObject): StateChange =
        stateChange(ScriptFunction.ON_ACTION, call(s, code, ScriptFunction.ON_ACTION, context, action.toString()))

    /**
     * The distinct things a tap on [tree] can send, in tree order. A dry run tries each, because a
     * handler that throws or never returns is otherwise only found by the user tapping it.
     */
    fun actions(tree: JSONObject, limit: Int): List<JSONObject> {
        val found = LinkedHashMap<String, JSONObject>()
        fun visit(node: JSONObject) {
            (node.opt("actionId") as? String)?.takeIf { it.isNotEmpty() }?.let { id ->
                val action = JSONObject().put("id", id)
                if (node.has("payload")) action.put("payload", node.get("payload"))
                found.putIfAbsent(action.toString(), action)
            }
            val children = node.opt("children") as? JSONArray ?: return
            for (i in 0 until children.length()) (children.opt(i) as? JSONObject)?.let(::visit)
        }
        visit(tree)
        // One of each handler first: ten rows sharing an id must not crowd out the other buttons.
        val seen = HashSet<String>()
        val (first, rest) = found.values.partition { seen.add(it.getString("id")) }
        return (first + rest).take(limit)
    }

    private suspend fun call(s: ScriptSession, code: String, fn: ScriptFunction, context: String, action: String? = null): ScriptResult.Ok =
        when (val r = s.call(code, fn, context, action)) {
            is ScriptResult.Error -> throw ScriptStop(fn, r, scriptErrorText(fn, r))
            is ScriptResult.Ok -> r
        }

    private fun stateChange(fn: ScriptFunction, ok: ScriptResult.Ok): StateChange {
        val name = fn.jsName
        if (!ok.defined) return StateChange(false, null, false)
        val value = value(ok)
        if (value == null || value == JSONObject.NULL) return StateChange(true, null, false)
        if (value !is JSONObject) throw ScriptStop(fn, null, "$name(): must return an object like { state: {...} } or nothing")
        val state = when (val next = value.opt("state")) {
            null, JSONObject.NULL -> null
            is JSONObject -> next
            else -> throw ScriptStop(fn, null, "$name(): state must be an object, got ${TreeValidator.describe(next)}")
        }
        if (state != null) {
            try {
                WidgetParams.checkState(state)
            } catch (e: WidgetUserError) {
                throw ScriptStop(fn, null, "$name(): returned ${e.message}")
            }
        }
        return StateChange(true, state, value.optBoolean("reload", false))
    }

    private fun value(ok: ScriptResult.Ok): Any? = try {
        JSONTokener(ok.valueJson).nextValue()
    } catch (e: Exception) {
        null
    }
}
