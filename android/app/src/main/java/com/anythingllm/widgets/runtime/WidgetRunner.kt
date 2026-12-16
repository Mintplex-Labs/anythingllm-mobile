package com.anythingllm.widgets.runtime

import android.content.Context
import android.util.Log
import com.anythingllm.widgets.WidgetEvents
import com.anythingllm.widgets.WidgetLimits
import com.anythingllm.widgets.WidgetSize
import com.anythingllm.widgets.WidgetSurfaces
import com.anythingllm.widgets.WidgetTelemetry
import com.anythingllm.widgets.data.WidgetDao
import com.anythingllm.widgets.data.WidgetDatabase
import com.anythingllm.widgets.data.WidgetEntity
import com.anythingllm.widgets.data.WidgetHostEntity
import com.anythingllm.widgets.data.WidgetInstanceEntity
import com.anythingllm.widgets.data.WidgetSecretEntity
import com.anythingllm.widgets.surface.UiFit
import com.anythingllm.widgets.surface.UiTree
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * The widget runtime. The only class that runs widget scripts, and the one place that writes
 * widget rows. Work on one widget is serialised, so a tap and a background refresh cannot
 * interleave state writes. After a change it tells JS (`WidgetsChanged`) and asks the surface to
 * redraw, outside the widget lock so the surface may call back in.
 *
 * Get it with [WidgetRunner.get]. Every function is a suspend function safe to call from any
 * dispatcher.
 */
class WidgetRunner internal constructor(
    context: Context,
    private val dao: WidgetDao,
    private val sandbox: ScriptSandbox,
    private val http: WidgetHttp,
) {
    private val appContext = context.applicationContext
    private val locks = ConcurrentHashMap<String, Mutex>()

    /** Last good tree per widget and size, so a failed preview can still show something. */
    private val previewTrees = ConcurrentHashMap<String, JSONObject>()

    // ---------------------------------------------------------------- reading

    /** The widget as `WidgetRecord` JSON, or null when it does not exist. */
    suspend fun record(widgetId: String): JSONObject? {
        val widget = dao.get(widgetId) ?: return null
        return WidgetJson.record(widget, dao.hosts(widgetId), dao.secrets(widgetId), dao.instanceCount(widgetId))
    }

    /** Every widget as `WidgetRecord` JSON, most recently changed first. */
    suspend fun records(): JSONArray {
        val hosts = dao.allHosts().groupBy { it.widgetId }
        val secrets = dao.allSecrets().groupBy { it.widgetId }
        val counts = dao.instanceCounts().associate { it.widgetId to it.count }
        return JSONArray().apply {
            dao.getAll().forEach { w ->
                put(WidgetJson.record(w, hosts[w.id].orEmpty(), secrets[w.id].orEmpty(), counts[w.id] ?: 0))
            }
        }
    }

    /** The widget row, for the surface (name, default size). */
    suspend fun widget(widgetId: String): WidgetEntity? = dao.get(widgetId)

    /** A pinned copy, or null when [appWidgetId] is unknown. */
    suspend fun instance(appWidgetId: Int): WidgetInstanceEntity? = dao.instance(appWidgetId)

    /** Pinned copies of [widgetId]. */
    suspend fun instances(widgetId: String): List<WidgetInstanceEntity> = dao.instances(widgetId)

    /** Every pinned copy, including ones whose widget was deleted (`widgetId` null). */
    suspend fun allInstances(): List<WidgetInstanceEntity> = dao.allInstances()

    // ---------------------------------------------------------------- dry run

    /** Dry-runs a script at all three sizes without saving anything (contract: "Dry run"). */
    suspend fun validate(input: ValidateInput): ValidationResult {
        val existing = input.widgetId?.let { dao.get(it) ?: return ValidationResult.failed("params", "widget ${input.widgetId} does not exist") }
        val config = try {
            WidgetParams.checkCode(input.code)
            val state = input.initialState ?: existing?.let { WidgetJson.parseObject(it.stateJson) } ?: JSONObject()
            WidgetParams.checkState(state, "initialState")
            resolveConfig(existing?.id, input.allowedHosts, input.secrets)
                .let { DryRunConfig(state, it.first, it.second) }
        } catch (e: WidgetUserError) {
            return ValidationResult.failed("params", e.message.orEmpty())
        }
        return dryRun(input.code, config, liveAllowed = existing != null)
    }

    private data class DryRunConfig(val state: JSONObject, val hosts: List<WidgetHostEntity>, val secrets: List<WidgetSecretEntity>)

    private suspend fun dryRun(code: String, config: DryRunConfig, liveAllowed: Boolean): ValidationResult {
        val warnings = LinkedHashSet<String>()
        val hostRules = config.hosts.map { HostRule(it.host, it.approved && liveAllowed) }
        val bindings = bindings(config.secrets)
        val approved = hostRules.filter { it.approved }.map { it.host }.toSet()
        val redact = bindings.mapNotNull { it.value }
        val fetched = HashMap<String, HttpResultData>()

        /** One pass of a refresh at [size]: load in rounds, onData, render. Returns the state and tree. */
        suspend fun pass(s: ScriptSession, size: WidgetSize, send: suspend (List<HttpRequestSpec>) -> List<HttpResultData>): DryPass {
            fun ctx(state: JSONObject, data: JSONObject) = ctxJson(size.widthDp, size.heightDp, state, data)
            val data = ScriptCalls.load(s, code, { ctx(config.state, it) }, send)
            val state = ScriptCalls.onData(s, code, ctx(config.state, data)).state ?: config.state
            return DryPass(state, data, renderChecked(s, code, ctx(state, data)))
        }

        return sandbox.session { s ->
            var size = WidgetSize.SMALL
            var requested = false
            try {
                var medium: DryPass? = null
                for (next in WidgetSize.entries) {
                    size = next
                    val result = pass(s, size) { specs ->
                        requested = true
                        if (!liveAllowed) warnings.add("live data not tested: the widget is not saved yet, so no host is approved")
                        specs.map { spec ->
                            when (val plan = HttpRules.plan(spec, hostRules, bindings)) {
                                is RequestPlan.Refused -> {
                                    if (plan.fatal) throw ScriptStop(ScriptFunction.LOAD, null, plan.detail)
                                    warnings.add(plan.detail)
                                    HttpResultData.failed("dry_run")
                                }
                                is RequestPlan.Ready -> fetched.getOrPut(spec.dedupeKey) { http.execute(plan, approved, redact) }.also {
                                    if (!it.ok) warnings.add("live request '${spec.id}' failed: ${it.error ?: "HTTP ${it.status}"}")
                                }
                            }
                        }
                    }
                    (result.rendered as? Rendered.Failed)?.let { return@session it.toValidation(size, warnings) }
                    overflow((result.rendered as Rendered.Tree).tree, size)?.let { problem ->
                        val advice = "$problem. Show fewer rows at this size, set maxLines: 1, put rows in a list (it scrolls), or use smaller text and gaps"
                        // A widget that exists may need an unrelated edit saved; a new one has no excuse.
                        if (!liveAllowed) return@session ValidationResult.failed("validate", advice, size, warnings = warnings.toList())
                        warnings.add("at size ${size.key}, $advice")
                    }
                    if (size == WidgetSize.MEDIUM) medium = result
                }

                size = WidgetSize.MEDIUM
                if (requested) {
                    val outage = try {
                        (pass(s, size) { specs -> specs.map { HttpResultData.failed("network") } }.rendered as? Rendered.Failed)?.toValidation(size, warnings)
                    } catch (e: ScriptStop) {
                        failure(e, size, warnings)
                    }
                    if (outage != null) {
                        return@session outage.copy(error = "with every request failing (no network), ${outage.error}; the script must cope with ctx.data[id].ok === false")
                    }
                }

                val shown = medium!!
                for (action in ScriptCalls.actions((shown.rendered as Rendered.Tree).tree, DRY_RUN_ACTIONS)) {
                    val tap = "tapping '${action.getString("id")}'"
                    val change = try {
                        ScriptCalls.onAction(s, code, ctxJson(size.widthDp, size.heightDp, shown.state, shown.data), action)
                    } catch (e: ScriptStop) {
                        return@session failure(e, size, warnings).let { it.copy(error = "$tap: ${it.error}") }
                    }
                    if (!change.defined) {
                        warnings.add("the widget has buttons but no onAction(ctx, action), so tapping them does nothing")
                        break
                    }
                    val after = renderChecked(s, code, ctxJson(size.widthDp, size.heightDp, change.state ?: shown.state, shown.data))
                    if (after is Rendered.Failed) {
                        return@session after.toValidation(size, warnings).let { it.copy(error = "after $tap, ${it.error}") }
                    }
                }
                ValidationResult(ok = true, warnings = warnings.toList())
            } catch (e: ScriptStop) {
                failure(e, size, warnings)
            }
        }
    }

    /** See [UiFit.overflow]. Estimating is a courtesy, so a tree it cannot handle passes. */
    private fun overflow(tree: JSONObject, size: WidgetSize): String? = try {
        UiTree.node(tree)?.let { UiFit.overflow(it, size.widthDp, size.heightDp, System.currentTimeMillis()) }
    } catch (e: Exception) {
        Log.w(TAG, "Could not estimate a tree's size", e)
        null
    }

    private class DryPass(val state: JSONObject, val data: JSONObject, val rendered: Rendered)

    private fun failure(stop: ScriptStop, size: WidgetSize, warnings: Collection<String>): ValidationResult {
        val phase = if (stop.error?.kind == ScriptResult.Kind.COMPILE) "compile" else stop.fn.jsName
        return ValidationResult.failed(phase, stop.message.orEmpty(), size, stop.error?.line, stop.error?.column, warnings.toList())
    }

    // ---------------------------------------------------------------- create / update / remove

    /** Validates and saves a new widget, then runs its first refresh. Throws [WidgetUserError] when invalid. */
    suspend fun create(input: JSONObject): JSONObject {
        val name = WidgetJson.requireString(input, "name").trim().take(WidgetLimits.NAME_LENGTH)
        if (name.isEmpty()) throw WidgetUserError("name is empty")
        val description = WidgetJson.optString(input, "description")?.trim()?.take(WidgetLimits.DESCRIPTION_LENGTH)?.ifEmpty { null }
        val code = WidgetJson.requireString(input, "code")
        val threadSlug = WidgetJson.requireString(input, "threadSlug").trim()
        if (threadSlug.isEmpty()) throw WidgetUserError("threadSlug is empty")
        val state = WidgetJson.optObject(input, "initialState") ?: JSONObject()
        val interval = (WidgetJson.optInt(input, "refreshIntervalMins") ?: WidgetLimits.DEFAULT_REFRESH_MINS)
            .coerceAtLeast(WidgetLimits.MIN_REFRESH_MINS)
        val defaultSize = WidgetJson.optString(input, "defaultSize")?.let { WidgetJson.parseSize(it) } ?: WidgetSize.MEDIUM

        WidgetParams.checkCode(code)
        WidgetParams.checkState(state, "initialState")
        val id = UUID.randomUUID().toString()
        val (hosts, secrets) = resolveConfig(null, WidgetJson.optStringList(input, "allowedHosts"), WidgetJson.optSecrets(input, "secrets"))
        val hostRows = hosts.map { it.copy(widgetId = id) }
        val secretRows = secrets.map { it.copy(widgetId = id) }

        val validation = dryRun(code, DryRunConfig(state, hostRows, secretRows), liveAllowed = false)
        if (!validation.ok) throw WidgetUserError("The widget was not saved: ${validation.describe()}")

        val now = System.currentTimeMillis()
        val widget = WidgetEntity(
            id = id, name = name, description = description, code = code, draftCode = null,
            stateJson = state.toString(), dataJson = null, refreshIntervalMins = interval,
            defaultSize = defaultSize.key, threadSlug = threadSlug, lastError = null,
            lastRefreshedAt = null, createdAt = now, updatedAt = now,
        )
        dao.insertWidget(widget, hostRows, secretRows)
        lock(id).withLock { refreshLocked(id) }
        afterChange(id, redraw = false, schedule = true)
        return record(id)!!
    }

    /** Applies an `UpdateWidgetInput` patch (see types.ts). Throws [WidgetUserError] when invalid. */
    suspend fun update(widgetId: String, patch: JSONObject): JSONObject {
        var scheduleChanged = false
        var needsRefresh = false
        lock(widgetId).withLock {
            val existing = dao.get(widgetId) ?: throw WidgetUserError("widget $widgetId does not exist")
            var next = existing

            if (patch.has("name")) {
                val name = WidgetJson.requireString(patch, "name").trim().take(WidgetLimits.NAME_LENGTH)
                if (name.isEmpty()) throw WidgetUserError("name is empty")
                next = next.copy(name = name)
            }
            if (patch.has("description")) {
                next = next.copy(description = WidgetJson.optString(patch, "description")?.trim()?.take(WidgetLimits.DESCRIPTION_LENGTH)?.ifEmpty { null })
            }
            if (patch.has("defaultSize")) {
                next = next.copy(defaultSize = WidgetJson.parseSize(WidgetJson.optString(patch, "defaultSize")).key)
            }
            if (patch.has("refreshIntervalMins")) {
                val mins = (WidgetJson.optInt(patch, "refreshIntervalMins") ?: WidgetLimits.DEFAULT_REFRESH_MINS)
                    .coerceAtLeast(WidgetLimits.MIN_REFRESH_MINS)
                if (mins != existing.refreshIntervalMins) scheduleChanged = true
                next = next.copy(refreshIntervalMins = mins)
            }
            if (patch.has("state")) {
                val state = WidgetJson.optObject(patch, "state") ?: JSONObject()
                WidgetParams.checkState(state)
                next = next.copy(stateJson = state.toString())
                needsRefresh = true
            }

            val hostsPatch = if (patch.has("allowedHosts")) WidgetJson.optStringList(patch, "allowedHosts") ?: emptyList() else null
            val secretsPatch = if (patch.has("secrets")) WidgetJson.optSecrets(patch, "secrets") ?: emptyList() else null
            var hostRows: List<WidgetHostEntity>? = null
            var secretRows: List<WidgetSecretEntity>? = null
            if (hostsPatch != null || secretsPatch != null) {
                val resolved = resolveConfig(widgetId, hostsPatch, secretsPatch)
                hostRows = resolved.first
                secretRows = resolved.second
                scheduleChanged = true
                needsRefresh = true
            }

            if (patch.has("code")) {
                val code = WidgetJson.requireString(patch, "code")
                WidgetParams.checkCode(code)
                val config = DryRunConfig(
                    WidgetJson.parseObject(next.stateJson),
                    hostRows ?: dao.hosts(widgetId),
                    secretRows ?: dao.secrets(widgetId),
                )
                val validation = dryRun(code, config, liveAllowed = true)
                if (!validation.ok) throw WidgetUserError("The code was not saved: ${validation.describe()}")
                next = next.copy(code = code, draftCode = null)
                needsRefresh = true
            }
            if (patch.has("draftCode")) {
                next = next.copy(draftCode = WidgetJson.optString(patch, "draftCode"))
            }

            next = next.copy(updatedAt = System.currentTimeMillis())
            dao.replaceWidget(next, hostRows, secretRows)
            if (needsRefresh) refreshLocked(widgetId)
        }
        afterChange(widgetId, redraw = needsRefresh, schedule = scheduleChanged)
        return record(widgetId)!!
    }

    /** Deletes the widget, its hosts and secrets. Pinned copies keep their rows with no widget. */
    suspend fun remove(widgetId: String) {
        val appWidgetIds = lock(widgetId).withLock {
            val ids = dao.instances(widgetId).map { it.appWidgetId }
            dao.delete(widgetId)
            ids
        }
        locks.remove(widgetId)
        previewTrees.keys.removeAll { it.startsWith("$widgetId:") }
        WidgetEvents.emitChanged(appContext, widgetId)
        val surface = WidgetSurfaces.current
        safely { surface.onWidgetRemoved(appContext, widgetId, appWidgetIds) }
        safely { surface.syncRefreshSchedule(appContext, widgetId) }
    }

    /** Approves or revokes [host] for the widget, then refreshes. */
    suspend fun setHostApproved(widgetId: String, host: String, approved: Boolean): JSONObject {
        val normalized = HttpRules.normalizeHost(host) ?: throw WidgetUserError("'$host' is not a valid host name")
        lock(widgetId).withLock {
            dao.get(widgetId) ?: throw WidgetUserError("widget $widgetId does not exist")
            if (dao.setHostApproved(widgetId, normalized, approved) == 0) {
                throw WidgetUserError("this widget does not declare host $normalized")
            }
            dao.touch(widgetId, System.currentTimeMillis())
            refreshLocked(widgetId)
        }
        afterChange(widgetId, redraw = true, schedule = true)
        return record(widgetId)!!
    }

    /** Stores a secret value encrypted (null or blank clears it), then refreshes. */
    suspend fun setSecret(widgetId: String, name: String, value: String?): JSONObject {
        lock(widgetId).withLock {
            dao.get(widgetId) ?: throw WidgetUserError("widget $widgetId does not exist")
            val secret = dao.secrets(widgetId).firstOrNull { it.name == name }
                ?: throw WidgetUserError("this widget does not declare a secret named $name")
            if (value.isNullOrEmpty()) {
                dao.setSecretValue(widgetId, name, null, null)
            } else {
                val sealed = SecretStore.encrypt(widgetId, name, secret.host, value)
                dao.setSecretValue(widgetId, name, sealed.ciphertext, sealed.iv)
            }
            dao.touch(widgetId, System.currentTimeMillis())
            refreshLocked(widgetId)
        }
        afterChange(widgetId, redraw = true, schedule = true)
        return record(widgetId)!!
    }

    // ---------------------------------------------------------------- script work

    /**
     * Full refresh: load(), fetch, save `data_json`, render every pinned copy at its size and save
     * its tree, set or clear `last_error`. A failed refresh keeps the copies' existing trees.
     */
    suspend fun refresh(widgetId: String): RefreshOutcome {
        val outcome = lock(widgetId).withLock {
            dao.get(widgetId) ?: throw WidgetUserError("widget $widgetId does not exist")
            refreshLocked(widgetId, sameScript = true)
        }
        afterChange(widgetId, redraw = true, schedule = false)
        return outcome
    }

    /**
     * Runs onAction for a button tap, saves the returned state, reloads if asked, re-renders every
     * pinned copy and saves their trees. Returns the tree at [previewSize] when given, else the tree
     * of [appWidgetId] when given, else the first pinned copy's.
     */
    suspend fun runAction(widgetId: String, action: JSONObject, previewSize: WidgetSize? = null, appWidgetId: Int? = null): RenderOutcome {
        val id = action.opt("id")
        if (id !is String || id.isEmpty()) throw WidgetUserError("action.id must be a non-empty string")
        val outcome = lock(widgetId).withLock {
            val widget = dao.get(widgetId) ?: throw WidgetUserError("widget $widgetId does not exist")
            val instances = dao.instances(widgetId)
            val target = appWidgetId?.let { a -> instances.firstOrNull { it.appWidgetId == a } }
            val (w, h) = when {
                previewSize != null -> previewSize.widthDp to previewSize.heightDp
                target != null -> target.widthDp to target.heightDp
                else -> WidgetSize.fromKey(widget.defaultSize)!!.let { it.widthDp to it.heightDp }
            }
            sandbox.session { s ->
                var state = WidgetJson.parseObject(widget.stateJson)
                var data = WidgetJson.parseObject(widget.dataJson)
                val change = try {
                    ScriptCalls.onAction(s, widget.code, ctxJson(w, h, state, data), action)
                } catch (e: ScriptStop) {
                    dao.setLastError(widgetId, e.message)
                    return@session RenderOutcome(earlierTree(widgetId, w, h, target), e.message)
                }
                change.state?.let {
                    state = it
                    dao.setState(widgetId, state.toString(), System.currentTimeMillis())
                }
                var current = widget.copy(stateJson = state.toString())
                var loadError: String? = null
                var problem: String? = null
                if (change.reload) {
                    try {
                        val loaded = loadAndSave(s, current, sameScript = false)
                        current = loaded.widget
                        data = loaded.data
                        problem = loaded.problem
                    } catch (e: ScriptStop) {
                        loadError = e.message
                    }
                }
                val rendered = renderInstances(s, current, data, instances)
                val preview = when {
                    previewSize != null -> renderSize(s, current, data, w, h, null)
                    target != null -> rendered[target.appWidgetId]
                    else -> rendered.values.firstOrNull()
                } ?: RenderOutcome(null, null)
                dao.setLastError(widgetId, loadError ?: (rendered.values + preview).firstNotNullOfOrNull { it.error } ?: problem)
                if (target != null && loadError == null && rendered[target.appWidgetId]?.error == null) {
                    safely { WidgetSurfaces.current.onActionRendered(appContext, target.appWidgetId) }
                }
                preview
            }
        }
        afterChange(widgetId, redraw = true, schedule = false)
        return outcome
    }

    /**
     * Renders the widget at a size, for the in-app preview or a resized copy. With [refresh] (or
     * when nothing was fetched yet) a full refresh runs first. The tree is saved only when
     * [appWidgetId] names the copy it is for.
     */
    suspend fun renderAt(widgetId: String, widthDp: Int, heightDp: Int, refresh: Boolean, appWidgetId: Int? = null): RenderOutcome {
        var refreshed = false
        val outcome = lock(widgetId).withLock {
            var widget = dao.get(widgetId) ?: throw WidgetUserError("widget $widgetId does not exist")
            if (refresh || widget.dataJson == null) {
                refreshLocked(widgetId, sameScript = true)
                refreshed = true
                widget = dao.get(widgetId)!!
            }
            val instance = appWidgetId?.let { dao.instance(it) }
            sandbox.session { s ->
                renderSize(s, widget, WidgetJson.parseObject(widget.dataJson), widthDp, heightDp, instance)
            }
        }
        if (refreshed) afterChange(widgetId, redraw = true, schedule = false)
        return outcome
    }

    // ---------------------------------------------------------------- pinned copies

    /**
     * Records a new pinned copy (or re-points an existing one) and renders it. Call when the launcher
     * confirms a pin ([fromApp]) or a copy is configured.
     */
    suspend fun attachInstance(appWidgetId: Int, widgetId: String, widthDp: Int, heightDp: Int, fromApp: Boolean): RenderOutcome {
        val existing = dao.instance(appWidgetId)
        if (existing == null) WidgetTelemetry.placed(appContext, WidgetSize.bucketFor(widthDp, heightDp), fromApp)
        dao.upsertInstance(
            WidgetInstanceEntity(
                appWidgetId = appWidgetId,
                widgetId = widgetId,
                widthDp = widthDp,
                heightDp = heightDp,
                treeJson = existing?.treeJson?.takeIf { existing.widgetId == widgetId },
                pinnedAt = existing?.pinnedAt ?: System.currentTimeMillis(),
            ),
        )
        val outcome = renderAt(widgetId, widthDp, heightDp, refresh = false, appWidgetId = appWidgetId)
        WidgetEvents.emitChanged(appContext, widgetId)
        safely { WidgetSurfaces.current.syncRefreshSchedule(appContext, widgetId) }
        return outcome
    }

    /** A copy was resized: store its size and re-render it. Null when the copy or its widget is gone. */
    suspend fun resizeInstance(appWidgetId: Int, widthDp: Int, heightDp: Int): RenderOutcome? {
        if (dao.setInstanceSize(appWidgetId, widthDp, heightDp) == 0) return null
        val widgetId = dao.instance(appWidgetId)?.widgetId ?: return null
        if (dao.get(widgetId) == null) return null
        return renderAt(widgetId, widthDp, heightDp, refresh = false, appWidgetId = appWidgetId)
    }

    /** Copies were removed from the home screen. */
    suspend fun detachInstances(appWidgetIds: List<Int>) {
        if (appWidgetIds.isEmpty()) return
        val widgetIds = appWidgetIds.mapNotNull { dao.instance(it)?.widgetId }.toSet()
        dao.deleteInstances(appWidgetIds)
        widgetIds.forEach {
            WidgetEvents.emitChanged(appContext, it)
            safely { WidgetSurfaces.current.syncRefreshSchedule(appContext, it) }
        }
    }

    // ---------------------------------------------------------------- internals

    /** [sameScript]: nothing about the widget changed since its last refresh; see [SavedResponses.resolve]. */
    private suspend fun refreshLocked(widgetId: String, sameScript: Boolean = false): RefreshOutcome {
        val widget = dao.get(widgetId) ?: return RefreshOutcome("widget $widgetId does not exist", emptyMap())
        val instances = dao.instances(widgetId)
        return sandbox.session { s ->
            val (current, data, problem) = try {
                loadAndSave(s, widget, sameScript)
            } catch (e: ScriptStop) {
                dao.setLastError(widgetId, e.message)
                return@session RefreshOutcome(e.message, instances.associate { it.appWidgetId to RenderOutcome(it.treeJson?.let(::parseTree), e.message) })
            }
            val rendered = renderInstances(s, current, data, instances)
            val error = rendered.values.firstNotNullOfOrNull { it.error } ?: problem
            dao.setLastError(widgetId, error)
            RefreshOutcome(error, rendered)
        }
    }

    /**
     * Runs load() in rounds, sending its requests, then onData(), and saves the results. Returns the
     * widget with its new state, and `ctx.data`. A request that fails falls back to its last good
     * response ([SavedResponses]). Throws [ScriptStop], with nothing saved, when the script fails.
     */
    private suspend fun loadAndSave(s: ScriptSession, widget: WidgetEntity, sameScript: Boolean): Loaded {
        val size = WidgetSize.fromKey(widget.defaultSize) ?: WidgetSize.MEDIUM
        val state = WidgetJson.parseObject(widget.stateJson)
        val hosts = dao.hosts(widget.id).map { HostRule(it.host, it.approved) }
        val bindings = bindings(dao.secrets(widget.id))
        val approved = hosts.filter { it.approved }.map { it.host }.toSet()
        val redact = bindings.mapNotNull { it.value }

        val saved = SavedResponses(WidgetJson.parseObject(widget.dataJson))
        val problems = java.util.concurrent.ConcurrentLinkedQueue<String>()
        val fresh = java.util.concurrent.atomic.AtomicBoolean(false)
        val stale = java.util.concurrent.atomic.AtomicBoolean(false)

        fun ctx(data: JSONObject) = ctxJson(size.widthDp, size.heightDp, state, data)
        val data = ScriptCalls.load(s, widget.code, ::ctx) { specs ->
            coroutineScope {
                specs.map { spec ->
                    async {
                        when (val plan = HttpRules.plan(spec, hosts, bindings)) {
                            is RequestPlan.Refused -> HttpResultData.failed(plan.code)
                            is RequestPlan.Ready -> {
                                var result = http.execute(plan, approved, redact)
                                if (SavedResponses.isBlip(result) && spec.method == "GET") {
                                    delay(RETRY_DELAY_MS)
                                    result = http.execute(plan, approved, redact)
                                }
                                val shown = saved.resolve(spec, result, sameScript)
                                if (!result.ok) {
                                    Log.w(TAG, "Widget ${widget.id}: request '${spec.id}' failed (${result.error ?: "HTTP ${result.status}"})${if (shown.stale) ", using saved data" else ""}")
                                }
                                SavedResponses.problem(spec.id, result, shown)?.let(problems::add)
                                (if (shown.stale) stale else fresh).set(true)
                                shown
                            }
                        }
                    }
                }.awaitAll()
            }
        }
        val change = ScriptCalls.onData(s, widget.code, ctx(data))
        val now = System.currentTimeMillis()
        // With nothing but saved data the widget is as old as it was.
        val onlyStale = stale.get() && !fresh.get()
        dao.setData(widget.id, data.toString(), if (onlyStale) widget.lastRefreshedAt ?: now else now)
        val next = change.state?.toString()
        if (next != null) dao.setState(widget.id, next, now)
        return Loaded(if (next != null) widget.copy(stateJson = next) else widget, data, problems.peek())
    }

    /** [problem] is a failed request the user should know about; the data is usable all the same. */
    private data class Loaded(val widget: WidgetEntity, val data: JSONObject, val problem: String?)

    private suspend fun renderInstances(
        s: ScriptSession,
        widget: WidgetEntity,
        data: JSONObject,
        instances: List<WidgetInstanceEntity>,
    ): Map<Int, RenderOutcome> {
        // Copies of the same size share one render.
        val bySize = HashMap<Pair<Int, Int>, RenderOutcome>()
        return instances.associate { inst ->
            val key = inst.widthDp to inst.heightDp
            val outcome = bySize[key]?.also { o -> if (o.error == null) dao.setInstanceTree(inst.appWidgetId, o.tree.toString()) }
                ?: renderSize(s, widget, data, inst.widthDp, inst.heightDp, inst).also { bySize[key] = it }
            inst.appWidgetId to outcome
        }
    }

    /**
     * Renders at one size and validates the tree. On success the tree is remembered and, when
     * [instance] is given, saved to it. On failure the earlier tree (if any) comes back with the error.
     */
    private suspend fun renderSize(
        s: ScriptSession,
        widget: WidgetEntity,
        data: JSONObject,
        widthDp: Int,
        heightDp: Int,
        instance: WidgetInstanceEntity?,
    ): RenderOutcome {
        val state = WidgetJson.parseObject(widget.stateJson)
        return when (val r = renderChecked(s, widget.code, ctxJson(widthDp, heightDp, state, data))) {
            is Rendered.Tree -> {
                previewTrees[previewKey(widget.id, widthDp, heightDp)] = r.tree
                instance?.let { dao.setInstanceTree(it.appWidgetId, r.tree.toString()) }
                RenderOutcome(r.tree, null)
            }
            is Rendered.Failed -> RenderOutcome(earlierTree(widget.id, widthDp, heightDp, instance), r.message)
        }
    }

    private sealed class Rendered {
        data class Tree(val tree: JSONObject) : Rendered()
        data class Failed(val phase: String, val message: String, val line: Int?, val column: Int?) : Rendered() {
            fun toValidation(size: WidgetSize, warnings: Collection<String>) =
                ValidationResult.failed(phase, message, size, line, column, warnings.toList())
        }
    }

    private suspend fun renderChecked(s: ScriptSession, code: String, ctx: String): Rendered {
        val r = s.call(code, ScriptFunction.RENDER, ctx)
        if (r is ScriptResult.Error) {
            val phase = if (r.kind == ScriptResult.Kind.COMPILE) "compile" else "render"
            return Rendered.Failed(phase, scriptErrorText(ScriptFunction.RENDER, r), r.line, r.column)
        }
        val ok = r as ScriptResult.Ok
        if (!ok.defined) {
            return Rendered.Failed(
                "render",
                "the script has no render(ctx) function; define function render(ctx) { return { type: 'vstack', children: [] }; }",
                null, null,
            )
        }
        val tree = parseValue(ok.valueJson)
        val check = TreeValidator.validate(tree)
        if (!check.ok) return Rendered.Failed("validate", check.message(), null, null)
        return Rendered.Tree(tree as JSONObject)
    }

    private fun earlierTree(widgetId: String, widthDp: Int, heightDp: Int, instance: WidgetInstanceEntity?): JSONObject? =
        instance?.treeJson?.let(::parseTree) ?: previewTrees[previewKey(widgetId, widthDp, heightDp)]

    private fun previewKey(widgetId: String, w: Int, h: Int) = "$widgetId:$w:$h"

    private fun parseTree(json: String): JSONObject? = try {
        JSONObject(json)
    } catch (e: Exception) {
        null
    }

    private fun parseValue(json: String): Any? = try {
        JSONTokener(json).nextValue()
    } catch (e: Exception) {
        null
    }

    private fun bindings(secrets: List<WidgetSecretEntity>): List<SecretBinding> = secrets.map { s ->
        val value = if (s.ciphertext != null && s.iv != null) {
            SecretStore.decrypt(s.widgetId, s.name, s.host, s.ciphertext, s.iv)
        } else null
        SecretBinding(s.name, s.host, value)
    }

    /**
     * Builds host and secret rows from new lists, keeping approval for hosts that stay and stored
     * values for secrets that keep their name and host. Null lists keep the current rows.
     */
    private suspend fun resolveConfig(
        widgetId: String?,
        hostsInput: List<String>?,
        secretsInput: List<SecretInput>?,
    ): Pair<List<WidgetHostEntity>, List<WidgetSecretEntity>> {
        val currentHosts = widgetId?.let { dao.hosts(it) }.orEmpty()
        val currentSecrets = widgetId?.let { dao.secrets(it) }.orEmpty()
        val id = widgetId ?: ""
        val hostNames = hostsInput?.let { WidgetParams.normalizeHosts(it) } ?: currentHosts.map { it.host }
        val hosts = hostNames.map { h -> WidgetHostEntity(id, h, currentHosts.firstOrNull { it.host == h }?.approved ?: false) }
        val secretInputs = secretsInput ?: currentSecrets.map { SecretInput(it.name, it.label, it.host) }
        val secrets = WidgetParams.normalizeSecrets(secretInputs, hostNames).map { input ->
            val kept = currentSecrets.firstOrNull { it.name == input.name && it.host == input.host }
            WidgetSecretEntity(id, input.name, input.label, input.host, kept?.ciphertext, kept?.iv)
        }
        return hosts to secrets
    }

    private fun ctxJson(widthDp: Int, heightDp: Int, state: JSONObject, data: JSONObject): String =
        JSONObject().apply {
            put("size", JSONObject().apply {
                put("widthDp", widthDp)
                put("heightDp", heightDp)
                put("bucket", WidgetSize.bucketFor(widthDp, heightDp).key)
            })
            put("now", System.currentTimeMillis())
            put("locale", Locale.getDefault().toLanguageTag())
            put("timezone", TimeZone.getDefault().id)
            put("state", state)
            put("data", data)
        }.toString()

    private fun lock(widgetId: String): Mutex = locks.computeIfAbsent(widgetId) { Mutex() }

    private suspend fun afterChange(widgetId: String, redraw: Boolean, schedule: Boolean) {
        WidgetEvents.emitChanged(appContext, widgetId)
        val surface = WidgetSurfaces.current
        if (redraw) safely { surface.redraw(appContext, widgetId) }
        if (schedule) safely { surface.syncRefreshSchedule(appContext, widgetId) }
    }

    private inline fun safely(block: () -> Unit) {
        try {
            block()
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            Log.w(TAG, "Widget surface call failed", e)
        }
    }

    companion object {
        private const val TAG = "WidgetRunner"

        /** Buttons a dry run tries. Each costs two script calls. */
        private const val DRY_RUN_ACTIONS = 8

        private const val RETRY_DELAY_MS = 700L

        @Volatile
        private var INSTANCE: WidgetRunner? = null

        fun get(context: Context): WidgetRunner = INSTANCE ?: synchronized(this) {
            INSTANCE ?: WidgetRunner(
                context,
                WidgetDatabase.getInstance(context).widgetDao(),
                JsEngineSandbox(context),
                WidgetHttp(),
            ).also { INSTANCE = it }
        }
    }
}
