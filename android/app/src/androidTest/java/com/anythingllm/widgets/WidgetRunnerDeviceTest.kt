package com.anythingllm.widgets

import androidx.room.Room
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.anythingllm.widgets.data.WidgetDatabase
import com.anythingllm.widgets.runtime.JsEngineSandbox
import com.anythingllm.widgets.runtime.WidgetHttp
import com.anythingllm.widgets.runtime.WidgetRunner
import com.anythingllm.widgets.runtime.WidgetUserError
import com.anythingllm.widgets.surface.CanvasArt
import com.anythingllm.widgets.surface.CanvasArtwork
import com.anythingllm.widgets.surface.UiNode
import com.anythingllm.widgets.surface.UiTree
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Whole widgets on the real engine and network, in an in-memory database so the phone's own widgets
 * are untouched. See [ScriptSandboxDeviceTest] for how to run it without losing the dev app's data.
 */
@RunWith(AndroidJUnit4::class)
class WidgetRunnerDeviceTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val db = Room.inMemoryDatabaseBuilder(context, WidgetDatabase::class.java).build()
    private val sandbox = JsEngineSandbox(context)
    private val runner = WidgetRunner(context, db.widgetDao(), sandbox, WidgetHttp())

    @Before
    fun engineAvailable() = assumeTrue(sandbox.isSupported())

    @After
    fun close() = db.close()

    private fun input(code: String, vararg hosts: String) = JSONObject()
        .put("name", "Test").put("threadSlug", "test").put("code", code).put("allowedHosts", JSONArray(hosts.toList()))

    private fun rejected(code: String): String = runBlocking {
        try {
            runner.create(input(code))
        } catch (e: WidgetUserError) {
            return@runBlocking e.message!!
        }
        fail("expected the widget to be rejected")
        ""
    }

    @Test
    fun chainsRequestsAndRemembersBetweenRefreshes() = runBlocking {
        val host = "hacker-news.firebaseio.com"
        val code = """
            function load(ctx) {
              var top = ctx.data.top;
              if (!top) return [{ id: 'top', url: 'https://$host/v0/topstories.json' }];
              if (!top.ok || !Array.isArray(top.json)) return [];
              return top.json.slice(0, 5).map(function (n) { return { id: 'story' + n, url: 'https://$host/v0/item/' + n + '.json' }; });
            }
            function onData(ctx) {
              if (!ctx.data.top.ok) return;
              return { state: { refreshes: (ctx.state.refreshes || 0) + 1 } };
            }
            function render(ctx) {
              var rows = Object.keys(ctx.data).filter(function (k) { return k !== 'top' && ctx.data[k].ok; })
                .map(function (k) { return { type: 'text', value: ctx.data[k].json.title, maxLines: 1 }; });
              return { type: 'vstack', children: [{ type: 'text', value: 'n=' + (ctx.state.refreshes || 0) }].concat(rows) };
            }
        """.trimIndent()
        val id = runner.create(input(code, host)).getString("id")
        runner.setHostApproved(id, host, true)
        runner.refresh(id)
        val shown = runner.renderAt(id, 370, 190, refresh = false)
        assertEquals(null, shown.error)
        val rows = shown.tree!!.getJSONArray("children")
        assertEquals("a heading and five stories: $rows", 6, rows.length())
        assertEquals("n=2", rows.getJSONObject(0).getString("value"))
        assertTrue(rows.getJSONObject(1).getString("value").isNotBlank())
        // The dry run goes through the chained rounds too, once the host is approved.
        runner.update(id, JSONObject().put("code", "$code\n"))
        runner.remove(id)
    }

    @Test
    fun backdropAndLinksComeThroughTheRealEngine() = runBlocking {
        val id = runner.create(
            input(
                """
                function render(ctx) {
                  return { type: 'vstack', url: 'https://example.com', children: [{ type: 'text', value: 'hi', url: 'https://example.com/hi' }],
                    backdrop: { type: 'canvas', width: ctx.size.widthDp, height: ctx.size.heightDp, draw(g) { g.fillStyle = '#123456'; g.fillRect(0, 0, g.width, g.height); } } };
                }
                """.trimIndent(),
            ),
        ).getString("id")
        val tree = runner.renderAt(id, 401, 208, refresh = false).tree!!
        val root = UiTree.node(tree) as UiNode.Stack
        assertEquals("https://example.com", root.tap!!.url)
        assertEquals(401f, root.backdrop!!.widthDp)
        assertEquals(1, root.backdrop!!.frames.size)
        val art = CanvasArtwork.prepareStill(context, root, 401, 208)[root.backdrop!!] as CanvasArt.Still
        assertEquals(0xFF123456.toInt(), art.day.copy(android.graphics.Bitmap.Config.ARGB_8888, false).getPixel(5, 5))
    }

    @Test
    fun aButtonThatNeverReturnsIsRejectedBeforeSaving() {
        val message = rejected(
            """
            function render(ctx) { return { type: 'button', label: 'Go', actionId: 'go' }; }
            function onAction(ctx, action) { while (true) {} }
            """.trimIndent(),
        )
        assertTrue(message, message.contains("tapping 'go'") && message.contains("endless loop"))
    }

    @Test
    fun aButtonThatBreaksTheLayoutIsRejected() {
        val message = rejected(
            """
            function render(ctx) { return ctx.state.on ? { type: 'div' } : { type: 'button', label: 'Go', actionId: 'go' }; }
            function onAction(ctx, action) { return { state: { on: true } }; }
            """.trimIndent(),
        )
        assertTrue(message, message.contains("after tapping 'go'") && message.contains("div"))
    }
}
