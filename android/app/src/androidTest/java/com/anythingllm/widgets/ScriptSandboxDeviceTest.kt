package com.anythingllm.widgets

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.anythingllm.widgets.runtime.JsEngineSandbox
import com.anythingllm.widgets.runtime.ScriptFunction
import com.anythingllm.widgets.runtime.ScriptResult
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Runaway scripts against the real engine in the phone's WebView, which no JVM test can stand in for.
 *
 * Do not run this with `connectedAndroidTest` on a phone you use: it uninstalls the dev app afterwards,
 * with its data. Install both APKs (`installDebug installDebugAndroidTest`) and run
 * `adb shell am instrument -w com.anythingllm.dev.test/androidx.test.runner.AndroidJUnitRunner`.
 */
@RunWith(AndroidJUnit4::class)
class ScriptSandboxDeviceTest {
    private val sandbox = JsEngineSandbox(InstrumentationRegistry.getInstrumentation().targetContext)

    @Before
    fun engineAvailable() = assumeTrue(sandbox.isSupported())

    private fun script(body: String) = "function render(ctx) {\n$body\n}"
    private val good = script("return { type: 'text', value: 'ok' };")

    private suspend fun run(code: String): ScriptResult = sandbox.session { it.call(code, ScriptFunction.RENDER, "{}") }

    private fun assertRuns(r: ScriptResult) = assertTrue("expected the script to run, got $r", r is ScriptResult.Ok && r.defined)

    /** Runs [body], which never ends, and checks it is stopped promptly and leaves the engine usable. */
    private fun assertStopped(body: String, vararg kinds: ScriptResult.Kind) = runBlocking {
        assertRuns(run(good)) // connect first, so the time below is the script's alone
        val started = System.nanoTime()
        val r = run(script(body))
        val ms = (System.nanoTime() - started) / 1_000_000
        assertTrue("expected one of ${kinds.toList()}, got $r", r is ScriptResult.Error && r.kind in kinds)
        assertTrue("took $ms ms to stop", ms < WidgetLimits.CPU_MS_PER_CALL + 1_500)
        assertRuns(run(good))
    }

    @Test
    fun endlessLoop() = assertStopped("while (true) {}", ScriptResult.Kind.TIMEOUT)

    @Test
    fun endlessLoopThatCatchesErrors() = assertStopped("while (true) { try { while (true) {} } catch (e) {} finally { continue; } }", ScriptResult.Kind.TIMEOUT)

    @Test
    fun slowRegularExpression() = assertStopped("return /^(a+)+$/.test('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!');", ScriptResult.Kind.TIMEOUT)

    @Test
    fun endlessMemory() = assertStopped(
        "var a = []; while (true) a.push(new Array(1000).fill(a.length));",
        ScriptResult.Kind.MEMORY, ScriptResult.Kind.TIMEOUT,
    )

    @Test
    fun endlessRecursion() = assertStopped("function f() { return f() + 1; } return f();", ScriptResult.Kind.RUNTIME)

    @Test
    fun laterCallsInTheSameSessionStillRun() = runBlocking {
        sandbox.session { s ->
            val stopped = s.call(script("while (true) {}"), ScriptFunction.RENDER, "{}")
            assertEquals(ScriptResult.Kind.TIMEOUT, (stopped as ScriptResult.Error).kind)
            assertRuns(s.call(good, ScriptFunction.RENDER, "{}"))
        }
    }

    @Test
    fun otherWidgetsKeepWorkingWhileOneRunsAway() = runBlocking {
        val bad = async { run(script("while (true) {}")) }
        delay(300)
        List(3) { async { run(good) } }.awaitAll().forEach(::assertRuns)
        assertEquals(ScriptResult.Kind.TIMEOUT, (bad.await() as ScriptResult.Error).kind)
    }

    @Test
    fun repeatedRunawaysDoNotPileUp() = runBlocking {
        repeat(5) { assertEquals(ScriptResult.Kind.TIMEOUT, (run(script("while (true) {}")) as ScriptResult.Error).kind) }
        val started = System.nanoTime()
        assertRuns(run(good))
        val ms = (System.nanoTime() - started) / 1_000_000
        assertTrue("a normal script took $ms ms after five runaways", ms < 1_000)
    }
}
