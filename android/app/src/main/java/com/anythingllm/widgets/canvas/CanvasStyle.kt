package com.anythingllm.widgets.canvas

import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * What each colour token resolves to for one drawing, as ARGB. Built from the launcher theme for the
 * home screen and from the app theme for the in-app preview, so tokens inside drawings follow it.
 */
data class CanvasPalette(val tokens: Map<String, Int>) {
    /** Colour for [css], with unknown values drawn as `onSurface` so one typo does not blank a drawing. */
    fun resolve(css: String): Int = CssColor.parse(css, tokens) ?: fallback

    val fallback: Int get() = tokens["onSurface"] ?: 0xFF000000.toInt()

    companion object {
        /** `{ token: "#RRGGBB" | "#AARRGGBB" | any CSS colour }` from JS. Unreadable entries are skipped. */
        fun fromCss(values: Map<String, String>): CanvasPalette =
            CanvasPalette(values.mapNotNull { (k, v) -> CssColor.parse(v, emptyMap())?.let { k to it } }.toMap())
    }
}

/** CSS colour strings as a model would write them in canvas code. Pure, returns ARGB ints. */
object CssColor {
    private val FUNC = Regex("""^(rgba?|hsla?)\((.*)\)$""")

    fun parse(raw: String, tokens: Map<String, Int>): Int? {
        val value = raw.trim()
        tokens[value]?.let { return it }
        val lower = value.lowercase()
        if (lower == "transparent") return 0
        if (lower.startsWith("#")) return hex(lower.substring(1))
        NAMED[lower]?.let { return it or 0xFF000000.toInt() }
        val m = FUNC.matchEntire(lower) ?: return null
        val parts = splitArgs(m.groupValues[2]) ?: return null
        return when (m.groupValues[1]) {
            "rgb", "rgba" -> rgb(parts)
            else -> hsl(parts)
        }
    }

    /** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` (CSS order: alpha last). */
    private fun hex(h: String): Int? {
        if (h.isEmpty() || !h.all { it in '0'..'9' || it in 'a'..'f' }) return null
        val full = when (h.length) {
            3, 4 -> h.map { "$it$it" }.joinToString("")
            6, 8 -> h
            else -> return null
        }
        val rgb = full.substring(0, 6).toLong(16).toInt()
        val a = if (full.length == 8) full.substring(6, 8).toInt(16) else 255
        return (a shl 24) or (rgb and 0xFFFFFF)
    }

    /** Arguments split on commas, or on spaces with an optional `/ alpha` (CSS Color 4). */
    private fun splitArgs(body: String): List<String>? {
        val parts = if (body.contains(',')) {
            body.split(',').map { it.trim() }
        } else {
            val slash = body.split('/')
            if (slash.size > 2) return null
            val main = slash[0].trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
            if (slash.size == 2) main + slash[1].trim() else main
        }
        return if (parts.size == 3 || parts.size == 4) parts else null
    }

    private fun number(s: String): Double? = s.toDoubleOrNull()?.takeIf { it.isFinite() }

    private fun alpha(s: String?): Int? {
        if (s == null) return 255
        val v = if (s.endsWith("%")) number(s.dropLast(1))?.div(100) else number(s)
        return v?.let { (it.coerceIn(0.0, 1.0) * 255).roundToInt() }
    }

    private fun rgb(p: List<String>): Int? {
        val c = p.take(3).map { s ->
            val v = if (s.endsWith("%")) number(s.dropLast(1))?.times(2.55) else number(s)
            v?.coerceIn(0.0, 255.0)?.roundToInt() ?: return null
        }
        val a = alpha(p.getOrNull(3)) ?: return null
        return (a shl 24) or (c[0] shl 16) or (c[1] shl 8) or c[2]
    }

    private fun hsl(p: List<String>): Int? {
        val hRaw = p[0]
        val h = when {
            hRaw.endsWith("deg") -> number(hRaw.dropLast(3))
            hRaw.endsWith("turn") -> number(hRaw.dropLast(4))?.times(360)
            hRaw.endsWith("rad") -> number(hRaw.dropLast(3))?.times(180 / Math.PI)
            else -> number(hRaw)
        } ?: return null
        val s = number(p[1].removeSuffix("%"))?.div(100)?.coerceIn(0.0, 1.0) ?: return null
        val l = number(p[2].removeSuffix("%"))?.div(100)?.coerceIn(0.0, 1.0) ?: return null
        val a = alpha(p.getOrNull(3)) ?: return null
        val hue = ((h % 360) + 360) % 360
        val chroma = (1 - abs(2 * l - 1)) * s
        val x = chroma * (1 - abs((hue / 60) % 2 - 1))
        val m = l - chroma / 2
        val (r, g, b) = when {
            hue < 60 -> Triple(chroma, x, 0.0)
            hue < 120 -> Triple(x, chroma, 0.0)
            hue < 180 -> Triple(0.0, chroma, x)
            hue < 240 -> Triple(0.0, x, chroma)
            hue < 300 -> Triple(x, 0.0, chroma)
            else -> Triple(chroma, 0.0, x)
        }
        fun ch(v: Double) = ((v + m) * 255).roundToInt().coerceIn(0, 255)
        return (a shl 24) or (ch(r) shl 16) or (ch(g) shl 8) or ch(b)
    }

    /** The CSS named colours a model is likely to use (RGB only). */
    private val NAMED: Map<String, Int> = mapOf(
        "black" to 0x000000, "white" to 0xFFFFFF, "red" to 0xFF0000, "green" to 0x008000, "blue" to 0x0000FF,
        "yellow" to 0xFFFF00, "cyan" to 0x00FFFF, "aqua" to 0x00FFFF, "magenta" to 0xFF00FF, "fuchsia" to 0xFF00FF,
        "gray" to 0x808080, "grey" to 0x808080, "silver" to 0xC0C0C0, "maroon" to 0x800000, "olive" to 0x808000,
        "lime" to 0x00FF00, "navy" to 0x000080, "purple" to 0x800080, "teal" to 0x008080, "orange" to 0xFFA500,
        "gold" to 0xFFD700, "goldenrod" to 0xDAA520, "darkgoldenrod" to 0xB8860B, "pink" to 0xFFC0CB,
        "hotpink" to 0xFF69B4, "deeppink" to 0xFF1493, "brown" to 0xA52A2A, "chocolate" to 0xD2691E,
        "coral" to 0xFF7F50, "tomato" to 0xFF6347, "salmon" to 0xFA8072, "crimson" to 0xDC143C,
        "firebrick" to 0xB22222, "darkred" to 0x8B0000, "orangered" to 0xFF4500, "darkorange" to 0xFF8C00,
        "khaki" to 0xF0E68C, "beige" to 0xF5F5DC, "ivory" to 0xFFFFF0, "wheat" to 0xF5DEB3, "tan" to 0xD2B48C,
        "sienna" to 0xA0522D, "peru" to 0xCD853F, "lavender" to 0xE6E6FA, "violet" to 0xEE82EE,
        "orchid" to 0xDA70D6, "plum" to 0xDDA0DD, "indigo" to 0x4B0082, "darkviolet" to 0x9400D3,
        "slateblue" to 0x6A5ACD, "royalblue" to 0x4169E1, "dodgerblue" to 0x1E90FF, "deepskyblue" to 0x00BFFF,
        "skyblue" to 0x87CEEB, "lightblue" to 0xADD8E6, "steelblue" to 0x4682B4, "cornflowerblue" to 0x6495ED,
        "midnightblue" to 0x191970, "darkblue" to 0x00008B, "turquoise" to 0x40E0D0, "aquamarine" to 0x7FFFD4,
        "seagreen" to 0x2E8B57, "forestgreen" to 0x228B22, "darkgreen" to 0x006400, "limegreen" to 0x32CD32,
        "lightgreen" to 0x90EE90, "palegreen" to 0x98FB98, "springgreen" to 0x00FF7F, "yellowgreen" to 0x9ACD32,
        "olivedrab" to 0x6B8E23, "mintcream" to 0xF5FFFA, "honeydew" to 0xF0FFF0, "lightgray" to 0xD3D3D3,
        "lightgrey" to 0xD3D3D3, "darkgray" to 0xA9A9A9, "darkgrey" to 0xA9A9A9, "dimgray" to 0x696969,
        "dimgrey" to 0x696969, "gainsboro" to 0xDCDCDC, "whitesmoke" to 0xF5F5F5, "snow" to 0xFFFAFA,
        "slategray" to 0x708090, "slategrey" to 0x708090, "lightslategray" to 0x778899, "darkslategray" to 0x2F4F4F,
        "lightyellow" to 0xFFFFE0, "lemonchiffon" to 0xFFFACD, "lightpink" to 0xFFB6C1, "mistyrose" to 0xFFE4E1,
        "linen" to 0xFAF0E6, "seashell" to 0xFFF5EE, "azure" to 0xF0FFFF, "aliceblue" to 0xF0F8FF,
        "ghostwhite" to 0xF8F8FF, "rebeccapurple" to 0x663399, "darkcyan" to 0x008B8B, "lightcoral" to 0xF08080,
        "indianred" to 0xCD5C5C, "rosybrown" to 0xBC8F8F, "sandybrown" to 0xF4A460, "burlywood" to 0xDEB887,
        "moccasin" to 0xFFE4B5, "peachpuff" to 0xFFDAB9, "papayawhip" to 0xFFEFD5, "cadetblue" to 0x5F9EA0,
        "powderblue" to 0xB0E0E6, "mediumseagreen" to 0x3CB371, "mediumpurple" to 0x9370DB,
        "mediumslateblue" to 0x7B68EE, "darkslateblue" to 0x483D8B, "darkolivegreen" to 0x556B2F,
        "darkkhaki" to 0xBDB76B, "darkorchid" to 0x9932CC, "darkmagenta" to 0x8B008B, "darkturquoise" to 0x00CED1,
        "lightseagreen" to 0x20B2AA, "lightskyblue" to 0x87CEFA, "lightsteelblue" to 0xB0C4DE,
        "palevioletred" to 0xDB7093, "mediumvioletred" to 0xC71585, "lawngreen" to 0x7CFC00,
        "chartreuse" to 0x7FFF00, "greenyellow" to 0xADFF2F, "oldlace" to 0xFDF5E6, "cornsilk" to 0xFFF8DC,
        "blanchedalmond" to 0xFFEBCD, "bisque" to 0xFFE4C4, "navajowhite" to 0xFFDEAD, "antiquewhite" to 0xFAEBD7,
        "floralwhite" to 0xFFFAF0, "lavenderblush" to 0xFFF0F5, "thistle" to 0xD8BFD8, "palegoldenrod" to 0xEEE8AA,
        "lightgoldenrodyellow" to 0xFAFAD2, "lightcyan" to 0xE0FFFF, "paleturquoise" to 0xAFEEEE,
        "mediumturquoise" to 0x48D1CC, "mediumaquamarine" to 0x66CDAA, "darkseagreen" to 0x8FBC8F,
        "mediumspringgreen" to 0x00FA9A, "mediumblue" to 0x0000CD, "mediumorchid" to 0xBA55D3,
        "darksalmon" to 0xE9967A, "lightsalmon" to 0xFFA07A,
    )
}

/** A parsed CSS `font` shorthand, as far as a canvas uses it. */
data class CanvasFontSpec(val sizePx: Float, val weight: Int, val italic: Boolean, val family: Family) {
    enum class Family { SANS, SERIF, MONO }

    companion object {
        val DEFAULT = CanvasFontSpec(10f, 400, false, Family.SANS)
        private val SIZE = Regex("""^(\d*\.?\d+)(px|pt|em|rem)(/.*)?$""")
        private val SERIF_NAMES = listOf("serif", "times", "georgia", "garamond", "cambria", "palatino", "baskerville")
        private val MONO_NAMES = listOf("mono", "courier", "consolas", "menlo", "monaco", "code")

        /** Parses `[style] [variant] [weight] [stretch] size[/line-height] family[, family]`. Null when unreadable. */
        fun parse(font: String): CanvasFontSpec? {
            val tokens = font.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
            var weight = 400
            var italic = false
            for ((i, raw) in tokens.withIndex()) {
                val t = raw.lowercase()
                val m = SIZE.matchEntire(t)
                if (m != null) {
                    val n = m.groupValues[1].toFloatOrNull() ?: return null
                    val px = when (m.groupValues[2]) {
                        "pt" -> n * 4f / 3f
                        "em", "rem" -> n * 16f
                        else -> n
                    }
                    if (px <= 0f || !px.isFinite()) return null
                    val family = tokens.drop(i + 1).joinToString(" ").lowercase()
                    if (family.isBlank()) return null
                    return CanvasFontSpec(px.coerceAtMost(MAX_PX), weight, italic, familyOf(family))
                }
                when (t) {
                    "italic", "oblique" -> italic = true
                    "bold", "bolder" -> weight = 700
                    "lighter" -> weight = 300
                    "normal", "small-caps", "condensed", "expanded", "semi-condensed", "semi-expanded" -> Unit
                    else -> {
                        val w = t.toIntOrNull()
                        if (w != null && w in 1..1000) weight = w else return null
                    }
                }
            }
            return null
        }

        /** The first family in the list that names a generic look; sans-serif otherwise. */
        fun familyOf(list: String): Family {
            for (name in list.split(',').map { it.trim().trim('"', '\'') }) {
                when {
                    name == "sans-serif" || name == "system-ui" -> return Family.SANS
                    MONO_NAMES.any { name.contains(it) } -> return Family.MONO
                    SERIF_NAMES.any { name.contains(it) } -> return Family.SERIF
                }
            }
            return Family.SANS
        }

        const val MAX_PX = 400f
    }
}
