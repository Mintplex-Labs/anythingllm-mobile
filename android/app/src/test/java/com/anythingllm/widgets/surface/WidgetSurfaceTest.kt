package com.anythingllm.widgets.surface

import com.anythingllm.widgets.WIDGET_ICON_NAMES
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetSurfaceTest {

    @Test
    fun everyIconNameHasADrawable() {
        val missing = WIDGET_ICON_NAMES.filter { WidgetIcons.resource(it) == null }
        assertEquals("icons without a drawable: $missing", emptyList<String>(), missing)
        assertEquals(WIDGET_ICON_NAMES.toSet(), WidgetIcons.byName.keys)
    }

    private fun text(i: Int) = JSONObject().put("type", "text").put("value", "item $i")

    private fun stack(type: String, count: Int, gap: Int) = JSONObject()
        .put("type", type)
        .put("gap", gap)
        .put("children", JSONArray().apply { repeat(count) { put(text(it)) } })

    /** Flattens what a row or column draws, checking Glance's per-container limit on the way down. */
    private fun drawnTexts(items: List<UiNode>): List<String> {
        assertTrue("container with ${items.size} children", items.size <= UiLayout.MAX_CHILDREN)
        return items.flatMap { node ->
            when (node) {
                is UiNode.Group -> drawnTexts(node.children)
                is UiNode.Text -> listOf(node.value)
                else -> emptyList()
            }
        }
    }

    @Test
    fun tenChildrenWithGapAllDraw() {
        for (type in listOf("vstack", "hstack")) {
            val node = UiTree.node(stack(type, 10, 8)) as UiNode.Stack
            val items = UiLayout.mainAxisItems(node.children, node.gap, type == "vstack", node.align)
            assertEquals((0 until 10).map { "item $it" }, drawnTexts(items))
            // Every gap between neighbours survives the split: 9 gaps for 10 children.
            fun gaps(list: List<UiNode>): Int = list.sumOf { if (it is UiNode.Group) gaps(it.children) else if (it is UiNode.Gap) 1 else 0 }
            assertEquals(9, gaps(items))
        }
    }

    @Test
    fun smallStacksAreNotSplit() {
        val node = UiTree.node(stack("vstack", 5, 4)) as UiNode.Stack
        val items = UiLayout.mainAxisItems(node.children, node.gap, true, node.align)
        assertEquals(9, items.size)
        assertTrue(items.none { it is UiNode.Group })
        assertEquals(3, UiLayout.mainAxisItems(node.children.take(3), 0, true, node.align).size)
    }

    @Test
    fun everyFillingChildOfALongStackGetsItsOwnShare() {
        // A header and five filling rows, then a footer: with gaps that is 13 items.
        val children = (0 until 7).map { UiNode.Spacer(0, fill = it in 1..5) }
        val items = UiLayout.mainAxisItems(children, 4, true, UiAlign.START)
        assertEquals(7, items.size)
        assertEquals(5, items.count { UiLayout.weighted(it, UiAxis.COLUMN) })
    }

    @Test
    fun unknownAndIncompleteNodesAreSkipped() {
        val root = JSONObject().put("type", "vstack").put(
            "children",
            JSONArray()
                .put(JSONObject().put("type", "div"))
                .put(JSONObject().put("type", "icon").put("name", "not-an-icon"))
                .put(JSONObject().put("type", "button").put("actionId", "go"))
                .put(JSONObject().put("type", "button").put("actionId", "go").put("label", "Go").put("payload", JSONObject().put("n", 1)))
                .put(text(1)),
        )
        val node = UiTree.parse(root.toString()) as UiNode.Stack
        assertEquals(2, node.children.size)
        val button = node.children[0] as UiNode.Button
        assertEquals("{\"n\":1}", button.tap.payloadJson)
        assertEquals(UiDefaults.BUTTON_RADIUS, button.radius)
    }

    @Test
    fun defaultsMatchTheContract() {
        val t = UiTree.node(text(0)) as UiNode.Text
        assertEquals(14f, t.size)
        assertNull(t.color)
        val icon = UiTree.node(JSONObject().put("type", "icon").put("name", "star")) as UiNode.Icon
        assertEquals(20, icon.size)
        val progress = UiTree.node(JSONObject().put("type", "progress").put("value", 3)) as UiNode.Progress
        assertEquals(1f, progress.value)
    }

    @Test
    fun timerTextMatchesThePreview() {
        assertEquals("0:00", formatTimerMs(0))
        assertEquals("0:00", formatTimerMs(-5000))
        assertEquals("5:07", formatTimerMs(307_999))
        assertEquals("59:59", formatTimerMs(3_599_000))
        assertEquals("1:00:00", formatTimerMs(3_600_000))
        assertEquals("12:03:09", formatTimerMs((12 * 3600 + 3 * 60 + 9) * 1000L))
    }

    @Test
    fun hexColours() {
        assertEquals(0xFF112233.toInt(), WidgetColors.parseHex("#112233"))
        assertEquals(0x80112233.toInt(), WidgetColors.parseHex("#80112233"))
        assertNull(WidgetColors.parseHex("#12345"))
        assertNull(WidgetColors.parseHex("112233"))
        assertNull(WidgetColors.parseHex("#GG2233"))
        assertNotNull(WidgetColors.parseHex("#abcdef"))
    }
}
