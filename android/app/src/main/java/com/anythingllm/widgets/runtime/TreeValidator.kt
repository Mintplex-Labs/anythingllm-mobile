package com.anythingllm.widgets.runtime

import com.anythingllm.widgets.WIDGET_COLOR_TOKENS
import com.anythingllm.widgets.WIDGET_ICON_NAMES
import com.anythingllm.widgets.WIDGET_NODE_TYPES
import com.anythingllm.widgets.WidgetLimits
import com.anythingllm.widgets.canvas.CanvasCommands
import org.json.JSONArray
import org.json.JSONObject

/**
 * Checks a layout tree returned by a widget's render() against the node types in types.ts and the
 * tree limits. Errors are read by the model that wrote the script, so each one names the node path
 * (`root.children[2]`), what is wrong and what to do instead.
 *
 * Pure Kotlin over org.json: no Android dependencies.
 */
object TreeValidator {
    /** At most this many errors are reported; the first few are enough to fix a script. */
    private const val MAX_ERRORS = 5

    private val HEX_COLOR = Regex("^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
    private val SHORT_HEX_COLOR = Regex("^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4})$")
    private val ALIGN = listOf("start", "center", "end")
    private val WEIGHTS = listOf("normal", "medium", "bold")
    private val TIMER_MODES = listOf("up", "down")
    private val STACK_TYPES = setOf("vstack", "hstack", "zstack")
    private val TAPPABLE = STACK_TYPES + setOf("text", "icon", "button", "canvas")

    /** Common names from other UI systems, mapped to the node a model most likely meant. */
    private val TYPE_HINTS: Map<String, String> = mapOf(
        "div" to "vstack or hstack", "view" to "vstack or hstack", "container" to "vstack",
        "box" to "vstack", "card" to "vstack with bg and radius", "section" to "vstack",
        "column" to "vstack", "col" to "vstack", "stack" to "vstack or hstack", "row" to "hstack",
        "overlay" to "zstack", "layer" to "zstack", "absolute" to "zstack",
        "label" to "text", "span" to "text", "p" to "text", "paragraph" to "text", "h1" to "text",
        "h2" to "text", "h3" to "text", "heading" to "text", "title" to "text", "string" to "text",
        "image" to "canvas (draw it) or icon; images are not supported", "img" to "canvas (draw it) or icon; images are not supported",
        "svg" to "canvas or icon", "symbol" to "icon", "drawing" to "canvas", "draw" to "canvas", "graphic" to "canvas",
        "path" to "canvas", "shape" to "canvas", "chart" to "canvas", "graph" to "canvas", "animation" to "canvas with animate",
        "divider" to "spacer", "separator" to "spacer", "hr" to "spacer", "gap" to "spacer",
        "space" to "spacer", "scroll" to "list", "scrollview" to "list", "flatlist" to "list",
        "ul" to "list", "ol" to "list", "grid" to "list of hstacks", "table" to "list of hstacks",
        "bar" to "progress", "progressbar" to "progress", "meter" to "progress", "gauge" to "progress",
        "link" to "button", "a" to "button", "touchable" to "button", "pressable" to "button",
        "clock" to "timer", "countdown" to "timer", "stopwatch" to "timer",
    )
    private val UNSUPPORTED_INPUTS = setOf(
        "input", "textfield", "textinput", "checkbox", "switch", "toggle", "picker", "select", "slider",
    )

    /** Everyday words for icons that are in the list under another name. */
    private val ICON_HINTS: Map<String, String> = mapOf(
        "settings" to "gear", "cog" to "gear", "home" to "house", "delete" to "trash", "bin" to "trash",
        "refresh" to "arrows-clockwise", "reload" to "arrows-clockwise", "sync" to "arrows-clockwise",
        "close" to "x", "cancel" to "x", "add" to "plus", "remove" to "minus", "edit" to "pencil",
        "mail" to "envelope", "email" to "envelope", "location" to "map-pin", "pin" to "map-pin",
        "place" to "map-pin", "money" to "currency-dollar", "dollar" to "currency-dollar",
        "price" to "currency-dollar", "stocks" to "chart-line-up", "chart" to "chart-bar",
        "rain" to "cloud-rain", "weather" to "sun", "temperature" to "thermometer", "water" to "drop",
        "run" to "person-simple-run", "running" to "person-simple-run", "gym" to "barbell",
        "workout" to "barbell", "flight" to "airplane", "plane" to "airplane", "stopwatch" to "timer",
        "alarm" to "bell", "notification" to "bell", "love" to "heart", "favorite" to "star",
        "message" to "chat-circle", "chat" to "chat-circle", "music" to "music-note", "food" to "fork-knife",
        "medicine" to "pill", "sleep" to "bed", "book" to "book-open", "done" to "check",
        "ok" to "check", "error" to "warning", "alert" to "warning", "next" to "skip-forward",
        "previous" to "skip-back", "battery" to "battery-full", "wifi" to "wifi-high", "cart" to "shopping-cart",
        "up" to "arrow-up", "down" to "arrow-down", "left" to "arrow-left", "right" to "arrow-right",
        "flame" to "fire", "bolt" to "lightning", "energy" to "lightning", "view" to "eye",
    )

    /** Result of a check. [errors] is empty when the tree is valid. */
    data class Result(val errors: List<String>) {
        val ok: Boolean get() = errors.isEmpty()

        /** All errors in one message, for a promise rejection or a tool result. */
        fun message(): String = errors.joinToString("\n")
    }

    /** Validates a tree that has already been parsed. */
    fun validate(root: Any?): Result {
        val walk = Walk()
        if (root !is JSONObject) {
            walk.error("render() must return a node object such as { type: 'vstack', children: [...] }; it returned ${describe(root)}")
            return Result(walk.errors)
        }
        walk.node(root, "root", depth = 1, parentPath = null, parentType = null)
        if (walk.canvases > WidgetLimits.CANVAS_PER_TREE) {
            walk.errors.add(
                0,
                "the tree has ${walk.canvases} canvas nodes, the limit is ${WidgetLimits.CANVAS_PER_TREE}; " +
                    "draw several things in one canvas",
            )
        }
        if (walk.animated > 1) {
            walk.errors.add(0, "the tree has ${walk.animated} animated canvases, only one may have 'animate'; remove it from the others")
        }
        if (walk.count > WidgetLimits.TREE_NODES) {
            walk.errors.add(
                0,
                "the tree has ${walk.count} nodes, the limit is ${WidgetLimits.TREE_NODES}; show fewer items " +
                    "(slice your data) or combine text into fewer nodes",
            )
        }
        return Result(walk.errors.take(MAX_ERRORS))
    }

    /** Parses and validates a JSON string. */
    fun validateJson(json: String): Result {
        val parsed = try {
            org.json.JSONTokener(json).nextValue()
        } catch (e: Exception) {
            return Result(listOf("render() did not return valid JSON: ${e.message}"))
        }
        return validate(parsed)
    }

    private class Walk {
        val errors = mutableListOf<String>()
        var count = 0
        var canvases = 0
        var animated = 0

        fun error(message: String) {
            // Keep collecting past the cap so the node count stays right; only the first few are shown.
            errors.add(message)
        }

        fun node(node: Any?, path: String, depth: Int, parentPath: String?, parentType: String?) {
            count++
            if (node !is JSONObject) {
                error("$path: expected a node object like { type: 'text', value: '...' }, got ${describe(node)}")
                return
            }
            val typeValue = node.opt("type")
            if (typeValue !is String) {
                error("$path: node has no 'type'; set type to one of ${WIDGET_NODE_TYPES.joinToString(", ")}")
                return
            }
            if (typeValue !in WIDGET_NODE_TYPES) {
                error("$path: ${unknownTypeMessage(typeValue)}")
                return
            }
            if (depth > WidgetLimits.TREE_DEPTH) {
                error(
                    "$path: nesting is $depth levels deep, the limit is ${WidgetLimits.TREE_DEPTH}; " +
                        "flatten the layout by removing wrapper stacks",
                )
                return
            }

            if (typeValue in TAPPABLE) tap(node, typeValue, path)
            when (typeValue) {
                "vstack", "hstack", "zstack" -> stack(node, typeValue, path, depth)
                "list" -> list(node, path, depth, parentPath, parentType)
                "spacer" -> {
                    nonNegativeNumber(node, "size", path, typeValue)
                    bool(node, "fill", path, typeValue)
                }
                "text" -> {
                    val value = node.opt("value")
                    if (value == null || value == JSONObject.NULL) {
                        error("$path: text needs a 'value' string")
                    } else if (value !is String) {
                        error("$path: text.value must be a string, got ${describe(value)}; wrap it with String(...)")
                    }
                    positiveNumber(node, "size", path, typeValue)
                    oneOf(node, "weight", WEIGHTS, path, typeValue)
                    bool(node, "mono", path, typeValue)
                    color(node, "color", path)
                    val maxLines = node.opt("maxLines")
                    if (maxLines != null && maxLines != JSONObject.NULL &&
                        (maxLines !is Number || maxLines.toDouble() < 1 || maxLines.toDouble() % 1 != 0.0)
                    ) {
                        error("$path: text.maxLines must be a whole number of at least 1, got ${describe(maxLines)}")
                    }
                    oneOf(node, "align", ALIGN, path, typeValue)
                }
                "icon" -> {
                    val name = node.opt("name")
                    if (name !is String) {
                        error("$path: icon needs a 'name' from the icon list, e.g. 'star'")
                    } else {
                        iconName(name, "$path: icon name")
                    }
                    positiveNumber(node, "size", path, typeValue)
                    color(node, "color", path)
                }
                "progress" -> {
                    val value = node.opt("value")
                    if (value !is Number) {
                        error("$path: progress.value must be a number between 0 and 1, got ${describe(value)}")
                    }
                    color(node, "color", path)
                    color(node, "trackColor", path)
                }
                "button" -> {
                    if (isAbsent(node, "actionId") && isAbsent(node, "url")) {
                        error("$path: button needs an 'actionId' string (onAction receives it as action.id) or a 'url' to open")
                    }
                    val label = node.opt("label")
                    val icon = node.opt("icon")
                    val hasLabel = label != null && label != JSONObject.NULL
                    val hasIcon = icon != null && icon != JSONObject.NULL
                    if (hasLabel && label !is String) {
                        error("$path: button.label must be a string, got ${describe(label)}; wrap it with String(...)")
                    }
                    if (hasIcon) {
                        if (icon !is String) error("$path: button.icon must be an icon name string, got ${describe(icon)}")
                        else iconName(icon, "$path: button icon")
                    }
                    if (!hasLabel && !hasIcon) {
                        error("$path: button needs a 'label', an 'icon', or both")
                    }
                    color(node, "bg", path)
                    color(node, "color", path)
                    nonNegativeNumber(node, "radius", path, typeValue)
                }
                "timer" -> {
                    val mode = node.opt("mode")
                    if (mode !is String || mode !in TIMER_MODES) {
                        error("$path: timer.mode must be 'up' or 'down', got ${describe(mode)}")
                    }
                    if (node.opt("at") !is Number) {
                        error("$path: timer needs 'at', an epoch time in ms (e.g. ctx.now or a saved start time)")
                    }
                    if (node.opt("running") !is Boolean) {
                        error("$path: timer needs 'running': true or false")
                    }
                    nonNegativeNumber(node, "pausedMs", path, typeValue)
                    positiveNumber(node, "size", path, typeValue)
                    color(node, "color", path)
                }
                "canvas" -> canvas(node, path)
            }
        }

        private fun isAbsent(node: JSONObject, key: String) = node.opt(key).let { it == null || it == JSONObject.NULL }

        private fun tap(node: JSONObject, type: String, path: String) {
            if (!isAbsent(node, "actionId")) {
                val actionId = node.opt("actionId")
                if (actionId !is String || actionId.isBlank()) {
                    error("$path: $type.actionId must be a non-empty string; onAction receives it as action.id")
                }
            }
            if (!isAbsent(node, "url")) {
                val url = node.opt("url")
                if (url !is String || WidgetLinks.parse(url) == null) {
                    error("$path: $type.url must be a full web address like 'https://example.com/page', got ${describe(url)}")
                }
            }
        }

        private fun backdrop(node: JSONObject, path: String, depth: Int) {
            if (isAbsent(node, "backdrop")) return
            val drawing = node.opt("backdrop") as? JSONObject
            when {
                path != "root" -> error("$path: backdrop only works on the root stack")
                drawing?.opt("type") != "canvas" ->
                    error("$path: backdrop must be a canvas node: { type: 'canvas', width: ctx.size.widthDp, height: ctx.size.heightDp, draw(g) { ... } }")
                !isAbsent(drawing, "animate") -> error("$path: a backdrop cannot animate; remove animate, or animate a canvas in children")
                else -> node(drawing, "$path.backdrop", depth + 1, path, "backdrop")
            }
        }

        private fun canvas(node: JSONObject, path: String) {
            canvases++
            for (key in listOf("width", "height")) {
                val v = node.opt(key)
                if (v !is Number || !v.toDouble().isFinite() || v.toDouble() < 1 || v.toDouble() > WidgetLimits.CANVAS_MAX_DP) {
                    error("$path: canvas.$key must be a number from 1 to ${WidgetLimits.CANVAS_MAX_DP} (dp), got ${describe(v)}")
                }
            }
            bool(node, "fill", path, "canvas")
            val animate = node.opt("animate")
            val animated = animate != null && animate != JSONObject.NULL
            if (animated) {
                this.animated++
                if (animate !is JSONObject) {
                    error("$path: canvas.animate must be an object like { durationMs: 900, fps: 12 }, got ${describe(animate)}")
                } else {
                    val d = animate.opt("durationMs")
                    if (d !is Number || d.toDouble() < WidgetLimits.CANVAS_MIN_DURATION_MS || d.toDouble() > WidgetLimits.CANVAS_MAX_DURATION_MS) {
                        error(
                            "$path: canvas.animate.durationMs must be from ${WidgetLimits.CANVAS_MIN_DURATION_MS} to " +
                                "${WidgetLimits.CANVAS_MAX_DURATION_MS}, got ${describe(d)}",
                        )
                    }
                    val fps = animate.opt("fps")
                    if (fps !is Number || fps.toDouble() < 1 || fps.toDouble() > WidgetLimits.CANVAS_MAX_FPS) {
                        error("$path: canvas.animate.fps must be from 1 to ${WidgetLimits.CANVAS_MAX_FPS}, got ${describe(fps)}")
                    }
                }
            }
            val raw = node.opt("frames")
            if (raw == null || raw == JSONObject.NULL) {
                error("$path: canvas needs a draw(g, t) function, e.g. draw(g, t) { g.fillStyle = 'accent'; g.fillRect(0, 0, g.width, g.height); }")
                return
            }
            val frames = (raw as? JSONArray)?.let { CanvasCommands.frames(node) }
            if (frames == null || frames.isEmpty()) {
                error("$path: canvas.frames is not a recorded drawing; write a draw(g, t) function instead of frames")
                return
            }
            when {
                frames.size > WidgetLimits.CANVAS_FRAMES ->
                    error("$path: canvas has ${frames.size} frames, the limit is ${WidgetLimits.CANVAS_FRAMES}; lower animate.fps or durationMs")
                animated && frames.size < 2 -> error("$path: an animated canvas needs at least 2 frames")
                !animated && frames.size != 1 -> error("$path: canvas has ${frames.size} frames but no 'animate'; add animate: { durationMs, fps }")
            }
            frames.forEachIndexed { i, frame ->
                if (frame.length() > WidgetLimits.CANVAS_OPS_PER_FRAME) {
                    error(
                        "$path: canvas frame ${i + 1} has ${frame.length()} drawing commands, the limit is " +
                            "${WidgetLimits.CANVAS_OPS_PER_FRAME}; draw fewer shapes or combine them into one path",
                    )
                    return
                }
                for (j in 0 until frame.length()) {
                    val decoded = CanvasCommands.decode(frame.opt(j))
                    if (decoded is CanvasCommands.Decoded.Bad) {
                        error("$path: canvas frame ${i + 1}, command ${j + 1}: ${decoded.reason}")
                        return
                    }
                }
            }
        }

        private fun stack(node: JSONObject, type: String, path: String, depth: Int) {
            if (type != "zstack") nonNegativeNumber(node, "gap", path, type)
            oneOf(node, "align", ALIGN, path, type)
            nonNegativeNumber(node, "padding", path, type)
            color(node, "bg", path)
            nonNegativeNumber(node, "radius", path, type)
            bool(node, "fill", path, type)
            backdrop(node, path, depth)
            val children = children(node, type, path) ?: return
            if (children.length() > WidgetLimits.CHILDREN_PER_STACK) {
                error(
                    "$path: $type has ${children.length()} children, the limit is ${WidgetLimits.CHILDREN_PER_STACK}; " +
                        "group them into nested stacks or use a list",
                )
            }
            for (i in 0 until children.length()) {
                node(children.opt(i), "$path.children[$i]", depth + 1, path, type)
            }
        }

        private fun list(node: JSONObject, path: String, depth: Int, parentPath: String?, parentType: String?) {
            val placementOk = parentPath == null || (parentPath == "root" && parentType in STACK_TYPES)
            if (!placementOk) {
                error(
                    "$path: a list may only be the root or a direct child of the root stack; " +
                        "move it up a level or use a vstack here",
                )
            }
            nonNegativeNumber(node, "gap", path, "list")
            val children = children(node, "list", path) ?: return
            if (children.length() > WidgetLimits.LIST_ITEMS) {
                error(
                    "$path: list has ${children.length()} items, the limit is ${WidgetLimits.LIST_ITEMS}; " +
                        "slice your data, e.g. items.slice(0, ${WidgetLimits.LIST_ITEMS})",
                )
            }
            for (i in 0 until children.length()) {
                node(children.opt(i), "$path.children[$i]", depth + 1, path, "list")
            }
        }

        private fun children(node: JSONObject, type: String, path: String): JSONArray? {
            val children = node.opt("children")
            if (children !is JSONArray) {
                error("$path: $type needs a 'children' array (use [] for none), got ${describe(children)}")
                return null
            }
            return children
        }

        private fun nonNegativeNumber(node: JSONObject, key: String, path: String, type: String) {
            val v = node.opt(key) ?: return
            if (v == JSONObject.NULL) return
            if (v !is Number || v.toDouble() < 0) {
                error("$path: $type.$key must be a number of 0 or more, got ${describe(v)}")
            }
        }

        private fun positiveNumber(node: JSONObject, key: String, path: String, type: String) {
            val v = node.opt(key) ?: return
            if (v == JSONObject.NULL) return
            if (v !is Number || v.toDouble() <= 0) {
                error("$path: $type.$key must be a number above 0, got ${describe(v)}")
            }
        }

        private fun bool(node: JSONObject, key: String, path: String, type: String) {
            val v = node.opt(key) ?: return
            if (v == JSONObject.NULL) return
            if (v !is Boolean) error("$path: $type.$key must be true or false, got ${describe(v)}")
        }

        private fun oneOf(node: JSONObject, key: String, allowed: List<String>, path: String, type: String) {
            val v = node.opt(key) ?: return
            if (v == JSONObject.NULL) return
            if (v !is String || v !in allowed) {
                error("$path: $type.$key must be one of ${allowed.joinToString(", ") { "'$it'" }}, got ${describe(v)}")
            }
        }

        private fun color(node: JSONObject, key: String, path: String) {
            val v = node.opt(key) ?: return
            if (v == JSONObject.NULL) return
            colorError(v)?.let { error("$path.$key: $it") }
        }

        private fun iconName(name: String, where: String) {
            if (name in WIDGET_ICON_NAMES) return
            val suggestions = suggestIcons(name)
            val hint = if (suggestions.isEmpty()) "pick a name from the icon list"
            else "did you mean ${suggestions.joinToString(", ") { "'$it'" }}?"
            error("$where '$name' is not available; $hint")
        }
    }

    /** Null when [value] is a token or hex colour, otherwise the reason it is not. */
    fun colorError(value: Any?): String? {
        if (value !is String) return "colour must be a string, got ${describe(value)}"
        if (value in WIDGET_COLOR_TOKENS || HEX_COLOR.matches(value)) return null
        val tokens = WIDGET_COLOR_TOKENS.joinToString(", ")
        if (SHORT_HEX_COLOR.matches(value)) {
            val expanded = "#" + value.drop(1).map { "$it$it" }.joinToString("")
            return "colour '$value' is short hex; write it in full as '$expanded'"
        }
        val token = WIDGET_COLOR_TOKENS.firstOrNull { it.equals(value, ignoreCase = true) }
        if (token != null) return "colour '$value' is not valid; tokens are case sensitive, use '$token'"
        return "colour '$value' is not valid; use a token ($tokens) or hex #RRGGBB / #AARRGGBB"
    }

    /** Up to three icon names close to [name]: known synonyms first, then by edit distance. */
    fun suggestIcons(name: String): List<String> {
        val key = name.lowercase().trim().replace('_', '-').replace(' ', '-')
        if (key in WIDGET_ICON_NAMES) return listOf(key)
        val out = LinkedHashSet<String>()
        ICON_HINTS[key]?.let { out.add(it) }
        ICON_HINTS[key.removeSuffix("s")]?.let { out.add(it) }
        WIDGET_ICON_NAMES.filter { key.length >= 3 && (it.contains(key) || key.contains(it)) }.forEach { out.add(it) }
        WIDGET_ICON_NAMES
            .map { it to levenshtein(key, it) }
            .filter { (candidate, d) -> d <= maxOf(2, candidate.length / 3) }
            .sortedBy { it.second }
            .forEach { out.add(it.first) }
        return out.take(3)
    }

    private fun unknownTypeMessage(type: String): String {
        val key = type.lowercase()
        if (key in WIDGET_NODE_TYPES) return "node type '$type' is not supported; types are lower case, use '$key'"
        if (key in UNSUPPORTED_INPUTS) {
            return "node type '$type' is not supported; widgets have no inputs, use a button that changes state in onAction"
        }
        TYPE_HINTS[key]?.let { return "node type '$type' is not supported; use $it" }
        val closest = WIDGET_NODE_TYPES.minByOrNull { levenshtein(key, it) }
        val near = closest != null && levenshtein(key, closest) <= 2
        return if (near) "node type '$type' is not supported; did you mean '$closest'?"
        else "node type '$type' is not supported; use one of ${WIDGET_NODE_TYPES.joinToString(", ")}"
    }

    internal fun describe(value: Any?): String = when (value) {
        null -> "nothing (the property is missing)"
        JSONObject.NULL -> "null"
        is String -> "the string '${value.take(40)}'"
        is Boolean -> value.toString()
        is Number -> "the number $value"
        is JSONArray -> "an array"
        is JSONObject -> "an object"
        else -> value.toString()
    }

    internal fun levenshtein(a: String, b: String): Int {
        val prev = IntArray(b.length + 1) { it }
        val cur = IntArray(b.length + 1)
        for (i in 1..a.length) {
            cur[0] = i
            for (j in 1..b.length) {
                val cost = if (a[i - 1] == b[j - 1]) 0 else 1
                cur[j] = minOf(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
            }
            System.arraycopy(cur, 0, prev, 0, cur.size)
        }
        return prev[b.length]
    }
}
