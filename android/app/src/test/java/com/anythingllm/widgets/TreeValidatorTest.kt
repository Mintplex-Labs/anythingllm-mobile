package com.anythingllm.widgets

import com.anythingllm.widgets.runtime.TreeValidator
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TreeValidatorTest {
    private fun text(value: String = "hi") = JSONObject().put("type", "text").put("value", value)
    private fun stack(type: String, vararg children: Any) = JSONObject().put("type", type).put("children", JSONArray(children.toList()))
    private fun check(json: String) = TreeValidator.validateJson(json)
    private fun firstError(json: String) = check(json).errors.first()

    @Test
    fun acceptsEveryNodeType() {
        val tree = """
            { "type": "vstack", "gap": 4, "align": "center", "padding": 8, "bg": "surface", "radius": 12, "children": [
              { "type": "hstack", "fill": true, "children": [
                { "type": "icon", "name": "star", "color": "#FF112233" },
                { "type": "spacer", "fill": true },
                { "type": "text", "value": "x", "size": 12, "weight": "bold", "mono": true, "maxLines": 2, "align": "end", "color": "muted" }
              ]},
              { "type": "zstack", "children": [ { "type": "progress", "value": 0.5, "color": "accent", "trackColor": "#112233" } ] },
              { "type": "button", "label": "Go", "icon": "play", "actionId": "go", "payload": { "n": 1 } },
              { "type": "timer", "mode": "down", "at": 1700000000000, "running": false, "pausedMs": 1000 },
              { "type": "list", "gap": 2, "children": [ { "type": "text", "value": "row" } ] }
            ]}
        """
        val result = check(tree)
        assertTrue(result.errors.toString(), result.ok)
    }

    @Test
    fun unknownTypeSuggestsAReplacement() {
        val e = firstError("""{ "type": "vstack", "children": [ { "type": "div", "children": [] } ] }""")
        assertEquals("root.children[0]: node type 'div' is not supported; use vstack or hstack", e)
        assertTrue(firstError("""{ "type": "txt", "value": "a" }""").contains("did you mean 'text'?"))
        assertTrue(firstError("""{ "type": "textfield" }""").contains("widgets have no inputs"))
        assertTrue(firstError("""{ "type": "VStack", "children": [] }""").contains("use 'vstack'"))
    }

    @Test
    fun rootMustBeAnObject() {
        assertTrue(firstError("[]").startsWith("render() must return a node object"))
        assertTrue(firstError("null").startsWith("render() must return a node object"))
    }

    @Test
    fun childrenPerStackLimit() {
        val kids = (0 until 12).map { text() }.toTypedArray()
        val tree = stack("vstack", stack("hstack", *kids))
        val e = TreeValidator.validate(tree).errors.first()
        assertEquals("root.children[0]: hstack has 12 children, the limit is 10; group them into nested stacks or use a list", e)
        assertTrue(TreeValidator.validate(stack("vstack", *(0 until 10).map { text() }.toTypedArray())).ok)
    }

    @Test
    fun listItemLimit() {
        val tree = JSONObject().put("type", "list").put("children", JSONArray((0 until 51).map { text() }))
        assertTrue(TreeValidator.validate(tree).errors.first().contains("list has 51 items, the limit is 50"))
        val ok = JSONObject().put("type", "list").put("children", JSONArray((0 until 50).map { text() }))
        assertTrue(TreeValidator.validate(ok).ok)
    }

    @Test
    fun nodeCountLimit() {
        // 9 stacks of 9 texts plus the root = 91 nodes.
        val inner = (0 until 9).map { stack("hstack", *(0 until 9).map { text() }.toTypedArray()) }.toTypedArray()
        val result = TreeValidator.validate(stack("vstack", *inner))
        assertTrue(result.errors.first(), result.errors.first().startsWith("the tree has 91 nodes, the limit is 80"))
    }

    @Test
    fun depthLimit() {
        var node: JSONObject = text()
        repeat(8) { node = stack("vstack", node) } // text sits at depth 9
        val e = TreeValidator.validate(node).errors.first()
        assertTrue(e, e.contains("nesting is 9 levels deep, the limit is 8"))
        var ok: JSONObject = text()
        repeat(7) { ok = stack("vstack", ok) }
        assertTrue(TreeValidator.validate(ok).ok)
    }

    @Test
    fun badColours() {
        assertTrue(firstError("""{ "type": "vstack", "bg": "red", "children": [] }""")
            .startsWith("root.bg: colour 'red' is not valid; use a token"))
        assertTrue(firstError("""{ "type": "vstack", "bg": "#fff", "children": [] }""").contains("'#ffffff'"))
        assertTrue(firstError("""{ "type": "vstack", "bg": "Accent", "children": [] }""").contains("use 'accent'"))
        assertTrue(firstError("""{ "type": "text", "value": "a", "color": "#12345" }""").startsWith("root.color:"))
        assertTrue(check("""{ "type": "text", "value": "a", "color": "#80FFFFFF" }""").ok)
        assertTrue(check("""{ "type": "text", "value": "a", "color": "transparent" }""").ok)
    }

    @Test
    fun iconSuggestions() {
        val e = firstError("""{ "type": "icon", "name": "settings" }""")
        assertTrue(e, e.contains("'settings' is not available; did you mean 'gear'"))
        assertTrue(firstError("""{ "type": "icon", "name": "arrow-rigth" }""").contains("'arrow-right'"))
        assertTrue(firstError("""{ "type": "button", "icon": "home", "actionId": "a" }""").contains("'house'"))
        assertEquals("house", TreeValidator.suggestIcons("home").first())
    }

    @Test
    fun listPlacement() {
        val list = JSONObject().put("type", "list").put("children", JSONArray())
        assertTrue(TreeValidator.validate(list).ok)
        assertTrue(TreeValidator.validate(stack("vstack", list)).ok)
        val nested = TreeValidator.validate(stack("vstack", stack("hstack", list)))
        assertEquals(
            "root.children[0].children[0]: a list may only be the root or a direct child of the root stack; move it up a level or use a vstack here",
            nested.errors.first(),
        )
        val inList = JSONObject().put("type", "list").put("children", JSONArray().put(JSONObject(list.toString())))
        assertFalse(TreeValidator.validate(inList).ok)
    }

    @Test
    fun requiredProps() {
        assertTrue(firstError("""{ "type": "text" }""").contains("text needs a 'value' string"))
        assertTrue(firstError("""{ "type": "text", "value": 3 }""").contains("wrap it with String(...)"))
        assertTrue(firstError("""{ "type": "button", "actionId": "a" }""").contains("needs a 'label', an 'icon', or both"))
        assertTrue(firstError("""{ "type": "button", "label": "x" }""").contains("needs an 'actionId'"))
        assertTrue(firstError("""{ "type": "text", "value": "x", "url": "javascript:alert(1)" }""").contains("text.url must be a full web address"))
        assertTrue(firstError("""{ "type": "vstack", "children": [{ "type": "vstack", "children": [], "backdrop": { "type": "canvas" } }] }""").contains("only works on the root"))
        assertTrue(firstError("""{ "type": "vstack", "children": [], "backdrop": { "type": "icon", "name": "star" } }""").contains("must be a canvas node"))
        assertTrue(TreeValidator.validateJson("""{ "type": "hstack", "url": "https://example.com/a?b=1", "children": [{ "type": "button", "label": "x", "url": "http://x.com" }] }""").ok)
        assertTrue(firstError("""{ "type": "progress" }""").contains("progress.value must be a number"))
        assertTrue(firstError("""{ "type": "timer", "mode": "up", "at": 1 }""").contains("'running'"))
        assertTrue(firstError("""{ "type": "vstack" }""").contains("needs a 'children' array"))
        assertTrue(firstError("""{ "type": "vstack", "align": "middle", "children": [] }""").contains("'start', 'center', 'end'"))
    }

    @Test
    fun unknownPropsAreIgnored() {
        assertTrue(check("""{ "type": "text", "value": "a", "onPress": "x", "style": {} }""").ok)
    }
}
