package com.anythingllm.widgets.runtime

import android.content.Context
import android.util.Log
import androidx.javascriptengine.EvaluationFailedException
import androidx.javascriptengine.EvaluationResultSizeLimitExceededException
import androidx.javascriptengine.IsolateStartupParameters
import androidx.javascriptengine.IsolateTerminatedException
import androidx.javascriptengine.JavaScriptIsolate
import androidx.javascriptengine.JavaScriptSandbox
import androidx.javascriptengine.MemoryLimitExceededException
import androidx.javascriptengine.SandboxDeadException
import com.anythingllm.widgets.WidgetLimits
import com.anythingllm.widgets.canvas.CanvasRecorder
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.util.concurrent.ExecutionException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** The script entry points. */
enum class ScriptFunction(val jsName: String) {
    LOAD("load"),
    ON_DATA("onData"),
    RENDER("render"),
    ON_ACTION("onAction"),
}

/** Outcome of one script call. */
sealed class ScriptResult {
    /**
     * The call returned. [defined] is false when the script has no such function (then [valueJson]
     * is "null"). [valueJson] is the function's return value as JSON.
     */
    data class Ok(val defined: Boolean, val valueJson: String) : ScriptResult()

    /** The call failed. [line] and [column] are 1-based and relative to the widget code. */
    data class Error(val kind: Kind, val message: String, val line: Int? = null, val column: Int? = null) : ScriptResult()

    enum class Kind {
        /** The script does not parse. */
        COMPILE,

        /** The function threw. */
        RUNTIME,

        /** Ran past [WidgetLimits.CPU_MS_PER_CALL]; the evaluation was terminated. */
        TIMEOUT,

        /** Exceeded the isolate heap limit. */
        MEMORY,

        /** The engine is unavailable or crashed for a reason unrelated to the script. */
        ENGINE,
    }
}

/** A short-lived handle for the calls of one refresh, action or dry run. */
interface ScriptSession {
    /**
     * Runs [fn] from [code] with `ctx` = [ctxJson] and `action` = [actionJson] (JSON null when absent).
     * Every call is a fresh JS environment, so nothing a script stores globally survives to the next.
     */
    suspend fun call(code: String, fn: ScriptFunction, ctxJson: String, actionJson: String? = null): ScriptResult
}

/** Runs widget scripts in isolation. Only [WidgetRunner] uses this. */
interface ScriptSandbox {
    fun isSupported(): Boolean

    /** Opens a session, runs [block], then releases the engine connection. */
    suspend fun <T> session(block: suspend (ScriptSession) -> T): T
}

/**
 * Builds the evaluation for one call. The canvas recorder ([CanvasRecorder]) comes first, at global
 * scope. The widget code sits inside a function (so declarations stay local) and a try block (so
 * runtime errors come back with `e.stack`, whose positions we map to the widget code). render()'s
 * result goes through the recorder, inside the same try block and time limit, so a failing draw()
 * is reported like any other runtime error. [CODE_LINE_OFFSET] is the number of lines before the code.
 */
internal object ScriptWrapper {
    val CODE_LINE_OFFSET = CanvasRecorder.LINE_COUNT + 3
    private const val ENGINE_SCRIPT_NAME = "<expression>"
    private val STACK_POSITION = Regex("""<expression>:(\d+):(\d+)""")

    fun build(code: String, fn: ScriptFunction, ctxJson: String, actionJson: String?): String {
        val name = fn.jsName
        val args = if (fn == ScriptFunction.ON_ACTION) "ctx, action" else "ctx"
        val call = if (fn == ScriptFunction.RENDER) "__wcCanvas.finish($name($args))" else "$name($args)"
        return buildString {
            append(CanvasRecorder.PRELUDE)
            append("(function () { \"use strict\";\n")
            append("var ctx = ").append(ctxJson).append("; var action = ").append(actionJson ?: "null").append(";\n")
            append("try {\n")
            append(code)
            append("\n;var __d = typeof ").append(name).append(" === 'function';")
            append(" return JSON.stringify({ d: __d, v: __d ? ").append(call).append(" : null });\n")
            append("} catch (e) { var __m; try { __m = (e && e.message !== undefined) ? String(e.message) : String(e); } catch (x) { __m = 'error'; }")
            append(" return JSON.stringify({ e: __m, n: (e && e.name) ? String(e.name) : 'Error', s: (e && e.stack) ? String(e.stack) : '' }); }\n")
            append("})()")
        }
    }

    /** Turns the wrapper's JSON answer into a result. */
    fun parse(raw: String, codeLines: Int): ScriptResult {
        val obj = try {
            JSONObject(raw)
        } catch (e: Exception) {
            return ScriptResult.Error(ScriptResult.Kind.ENGINE, "the script engine returned an unreadable result")
        }
        if (obj.has("e")) {
            val name = obj.optString("n", "Error")
            val message = "$name: ${obj.optString("e")}"
            val (line, column) = stackPosition(obj.optString("s"), codeLines)
            return ScriptResult.Error(ScriptResult.Kind.RUNTIME, message, line, column)
        }
        val defined = obj.optBoolean("d", false)
        val value = if (obj.has("v")) obj.get("v") else JSONObject.NULL
        val valueJson = when (value) {
            is String -> JSONObject.quote(value)
            else -> value.toString()
        }
        return ScriptResult.Ok(defined, valueJson)
    }

    /** First stack frame inside the widget code, as a widget-relative (line, column). */
    fun stackPosition(stack: String, codeLines: Int): Pair<Int?, Int?> {
        for (m in STACK_POSITION.findAll(stack)) {
            val line = m.groupValues[1].toInt() - CODE_LINE_OFFSET
            if (line in 1..codeLines) return line to m.groupValues[2].toInt()
        }
        return null to null
    }

    /**
     * Engine errors outside our try block (syntax errors) arrive as text: the V8 message, then the
     * offending source line. The engine does not report a position, so the line is found by
     * matching that source line against the widget code when it is unique.
     */
    fun parseEngineError(text: String, code: String): ScriptResult.Error {
        val lines = text.split('\n')
        val message = lines.firstOrNull().orEmpty().removePrefix("Uncaught ").ifBlank { "the script could not be run" }
        val sourceLine = lines.getOrNull(1)?.trimEnd().orEmpty()
        val positionFromStack = stackPosition(text, code.lines().size)
        var line = positionFromStack.first
        if (line == null && sourceLine.isNotBlank()) {
            val matches = code.lines().withIndex().filter { it.value.trimEnd() == sourceLine }
            if (matches.size == 1) line = matches[0].index + 1
        }
        val kind = if (message.startsWith("SyntaxError")) ScriptResult.Kind.COMPILE else ScriptResult.Kind.RUNTIME
        return ScriptResult.Error(kind, message, line, positionFromStack.second)
    }
}

/**
 * [ScriptSandbox] on androidx.javascriptengine: V8 in a separate sandboxed process supplied by the
 * system WebView. The library allows only one sandbox process at a time, so the connection is
 * shared process-wide and reference counted; it is closed a few seconds after the last session ends.
 */
class JsEngineSandbox(context: Context) : ScriptSandbox {
    private val appContext = context.applicationContext

    override fun isSupported(): Boolean = try {
        JavaScriptSandbox.isSupported()
    } catch (e: Exception) {
        false
    }

    override suspend fun <T> session(block: suspend (ScriptSession) -> T): T {
        val lease = try {
            Connection.acquire(appContext)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "Could not connect to the script sandbox", e)
            throw WidgetUserError("The widget script engine is not available right now. Make sure Android System WebView is installed and up to date.")
        }
        try {
            return block(Session(lease))
        } finally {
            Connection.release()
        }
    }

    private inner class Session(private var lease: Connection.Lease) : ScriptSession {
        override suspend fun call(code: String, fn: ScriptFunction, ctxJson: String, actionJson: String?): ScriptResult {
            val first = callOnce(code, fn, ctxJson, actionJson)
            // Another session's timeout may have restarted the shared process under us; try once more.
            if (first is Attempt.SandboxGone) {
                lease = try {
                    Connection.reacquire(appContext, lease)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w(TAG, "Could not reconnect to the script sandbox", e)
                    return ScriptResult.Error(ScriptResult.Kind.ENGINE, "the script engine stopped unexpectedly; try again")
                }
                return when (val second = callOnce(code, fn, ctxJson, actionJson)) {
                    is Attempt.Done -> second.result
                    is Attempt.SandboxGone -> ScriptResult.Error(ScriptResult.Kind.ENGINE, "the script engine stopped unexpectedly; try again")
                }
            }
            return (first as Attempt.Done).result
        }

        private suspend fun callOnce(code: String, fn: ScriptFunction, ctxJson: String, actionJson: String?): Attempt {
            val sandbox = lease.sandbox
            val isolate = try {
                createIsolate(sandbox)
            } catch (e: Exception) {
                Log.w(TAG, "Could not create isolate", e)
                return Attempt.SandboxGone
            }
            val source = ScriptWrapper.build(code, fn, ctxJson, actionJson)
            val codeLines = code.lines().size
            var timedOut = false
            try {
                val future = isolate.evaluateJavaScriptAsync(source)
                val raw = withTimeoutOrNull(WidgetLimits.CPU_MS_PER_CALL) { future.await() }
                if (raw == null) {
                    timedOut = true
                    terminate(sandbox, isolate)
                    return Attempt.Done(
                        ScriptResult.Error(
                            ScriptResult.Kind.TIMEOUT,
                            "${fn.jsName}() ran longer than ${WidgetLimits.CPU_MS_PER_CALL} ms and was stopped; " +
                                "look for an endless loop or heavy work",
                        ),
                    )
                }
                return Attempt.Done(ScriptWrapper.parse(raw, codeLines))
            } catch (e: CancellationException) {
                terminate(sandbox, isolate)
                throw e
            } catch (e: Throwable) {
                return when (val cause = if (e is ExecutionException) e.cause ?: e else e) {
                    is EvaluationFailedException -> Attempt.Done(ScriptWrapper.parseEngineError(cause.message.orEmpty(), code))
                    is MemoryLimitExceededException -> {
                        // V8 running out of heap can take the whole sandbox process down; start afresh next time.
                        Connection.invalidate(sandbox)
                        Attempt.Done(
                            ScriptResult.Error(
                                ScriptResult.Kind.MEMORY,
                                "${fn.jsName}() used more than ${HEAP_BYTES / (1024 * 1024)} MB of memory and was stopped",
                            ),
                        )
                    }
                    is EvaluationResultSizeLimitExceededException -> Attempt.Done(
                        ScriptResult.Error(ScriptResult.Kind.RUNTIME, "${fn.jsName}() returned too much data"),
                    )
                    is SandboxDeadException -> {
                        Connection.invalidate(sandbox)
                        Attempt.SandboxGone
                    }
                    is IsolateTerminatedException -> Attempt.SandboxGone
                    else -> {
                        Log.w(TAG, "Script evaluation failed", cause)
                        Attempt.Done(ScriptResult.Error(ScriptResult.Kind.ENGINE, "the script engine failed: ${cause.javaClass.simpleName}"))
                    }
                }
            } finally {
                if (!timedOut) {
                    try {
                        isolate.close()
                    } catch (_: Exception) {
                    }
                }
            }
        }
    }

    private sealed class Attempt {
        data class Done(val result: ScriptResult) : Attempt()
        object SandboxGone : Attempt()
    }

    private fun createIsolate(sandbox: JavaScriptSandbox): JavaScriptIsolate {
        if (!sandbox.isFeatureSupported(JavaScriptSandbox.JS_FEATURE_ISOLATE_MAX_HEAP_SIZE)) {
            return sandbox.createIsolate()
        }
        val params = IsolateStartupParameters().apply {
            setMaxHeapSizeBytes(HEAP_BYTES)
        }
        return sandbox.createIsolate(params)
    }

    /**
     * Stops a runaway evaluation. Closing the isolate terminates it when the WebView supports
     * isolate termination; older WebViews can only stop it by killing the sandbox process.
     */
    private suspend fun terminate(sandbox: JavaScriptSandbox, isolate: JavaScriptIsolate) {
        val canTerminateIsolate = try {
            sandbox.isFeatureSupported(JavaScriptSandbox.JS_FEATURE_ISOLATE_TERMINATION)
        } catch (_: Exception) {
            false
        }
        try {
            isolate.close()
        } catch (_: Exception) {
        }
        if (!canTerminateIsolate) Connection.invalidate(sandbox)
    }

    /** The single shared sandbox connection. */
    private object Connection {
        class Lease(val sandbox: JavaScriptSandbox)

        private val mutex = Mutex()
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        private var sandbox: JavaScriptSandbox? = null
        private var leases = 0
        private var closeJob: Job? = null

        suspend fun acquire(context: Context): Lease = mutex.withLock {
            closeJob?.cancel()
            closeJob = null
            val sb = sandbox ?: connect(context)
            leases++
            Lease(sb)
        }

        suspend fun reacquire(context: Context, old: Lease): Lease = mutex.withLock {
            val current = sandbox
            if (current != null && current !== old.sandbox) return@withLock Lease(current)
            if (current != null) closeQuietly(current)
            sandbox = null
            Lease(connect(context))
        }

        suspend fun release() = mutex.withLock {
            leases = (leases - 1).coerceAtLeast(0)
            if (leases == 0) {
                closeJob?.cancel()
                closeJob = scope.launch {
                    delay(IDLE_CLOSE_MS)
                    mutex.withLock {
                        if (leases == 0) {
                            sandbox?.let { closeQuietly(it) }
                            sandbox = null
                        }
                    }
                }
            }
        }

        /** Kills [sb] (and every isolate in it) if it is still the shared connection. */
        suspend fun invalidate(sb: JavaScriptSandbox) = mutex.withLock {
            closeQuietly(sb)
            if (sandbox === sb) sandbox = null
        }

        private suspend fun connect(context: Context): JavaScriptSandbox {
            val sb = JavaScriptSandbox.createConnectedInstanceAsync(context).await()
            sandbox = sb
            return sb
        }

        private fun closeQuietly(sb: JavaScriptSandbox) {
            try {
                sb.close()
            } catch (e: Exception) {
                Log.w(TAG, "Closing script sandbox failed", e)
            }
        }
    }

    companion object {
        private const val TAG = "WidgetScriptSandbox"
        const val HEAP_BYTES = 16L * 1024 * 1024
        private const val IDLE_CLOSE_MS = 5_000L
    }
}

/** Suspends until the future completes; cancelling the coroutine cancels the future. */
internal suspend fun <T> ListenableFuture<T>.await(): T {
    if (isDone) {
        try {
            return get()
        } catch (e: ExecutionException) {
            throw e.cause ?: e
        }
    }
    return suspendCancellableCoroutine { cont ->
        addListener({
            try {
                cont.resume(get())
            } catch (e: ExecutionException) {
                cont.resumeWithException(e.cause ?: e)
            } catch (e: Throwable) {
                cont.resumeWithException(e)
            }
        }, MoreExecutors.directExecutor())
        cont.invokeOnCancellation { cancel(false) }
    }
}
