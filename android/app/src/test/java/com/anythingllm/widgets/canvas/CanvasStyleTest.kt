package com.anythingllm.widgets.canvas

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CanvasStyleTest {
    private val tokens = mapOf("accent" to 0xFF112233.toInt(), "onSurface" to 0xFF445566.toInt())
    private fun c(s: String) = CssColor.parse(s, tokens)
    private fun argb(v: Long) = v.toInt()

    @Test
    fun hexForms() {
        assertEquals(argb(0xFFFF0000), c("#f00"))
        assertEquals(argb(0x88FF0000), c("#f008"))
        assertEquals(argb(0xFF123456), c("#123456"))
        // CSS order: alpha last.
        assertEquals(argb(0x80123456), c("#12345680"))
        assertEquals(0, c("#00000000"))
        assertNull(c("#12345"))
        assertNull(c("#ggg"))
    }

    @Test
    fun functionalForms() {
        assertEquals(argb(0xFF0A141E), c("rgb(10, 20, 30)"))
        assertEquals(argb(0x800A141E), c("rgba(10,20,30,0.5)"))
        assertEquals(argb(0x2E000000), c("rgba(0,0,0,.18)"))
        assertEquals(argb(0x800A141E), c("rgb(10 20 30 / 50%)"))
        assertEquals(argb(0xFFFF0000), c("rgb(100%, 0%, 0%)"))
        assertEquals(argb(0xFFFF0000), c("hsl(0, 100%, 50%)"))
        assertEquals(argb(0xFF00FF00), c("hsl(120deg 100% 50%)"))
        assertEquals(argb(0x800000FF), c("hsla(240, 100%, 50%, 0.5)"))
        assertEquals(argb(0xFF808080), c("hsl(0, 0%, 50.2%)"))
        assertNull(c("rgb(1, 2)"))
        assertNull(c("rgb(a, b, c)"))
    }

    @Test
    fun namesTokensAndFallback() {
        assertEquals(argb(0xFFFF0000), c("red"))
        assertEquals(argb(0xFF663399), c("RebeccaPurple"))
        assertEquals(0, c("transparent"))
        assertEquals(argb(0xFF112233), c("accent"))
        assertEquals(argb(0xFF112233), c("  accent "))
        assertNull(c("notacolour"))
        val palette = CanvasPalette(tokens)
        assertEquals(argb(0xFF445566), palette.resolve("notacolour"))
        assertEquals(argb(0xFF445566), palette.resolve("#12"))
    }

    @Test
    fun paletteFromJsTokens() {
        val p = CanvasPalette.fromCss(mapOf("accent" to "#3366FF", "transparent" to "#00000000", "onSurface" to "#101010", "bad" to "?"))
        assertEquals(argb(0xFF3366FF), p.resolve("accent"))
        assertEquals(0, p.resolve("transparent"))
        assertEquals(argb(0xFF101010), p.resolve("nope"))
    }

    @Test
    fun fontShorthand() {
        assertEquals(CanvasFontSpec(10f, 400, false, CanvasFontSpec.Family.SANS), CanvasFontSpec.parse("10px sans-serif"))
        assertEquals(CanvasFontSpec(40f, 700, false, CanvasFontSpec.Family.SANS), CanvasFontSpec.parse("bold 40px sans-serif"))
        assertEquals(CanvasFontSpec(18f, 600, true, CanvasFontSpec.Family.SERIF), CanvasFontSpec.parse("italic 600 18px serif"))
        assertEquals(CanvasFontSpec(12f, 400, false, CanvasFontSpec.Family.MONO), CanvasFontSpec.parse("12px/1.5 'Roboto Mono', monospace"))
        assertEquals(CanvasFontSpec(16f, 400, false, CanvasFontSpec.Family.SANS), CanvasFontSpec.parse("12pt Helvetica, Arial"))
        assertEquals(CanvasFontSpec(14f, 300, false, CanvasFontSpec.Family.SERIF), CanvasFontSpec.parse("lighter 14px Georgia"))
        assertEquals(CanvasFontSpec.Family.SERIF, CanvasFontSpec.parse("20px \"Times New Roman\"")!!.family)
        assertEquals(400f, CanvasFontSpec.parse("900px sans-serif")!!.sizePx)
        assertNull(CanvasFontSpec.parse("12 Arial"))
        assertNull(CanvasFontSpec.parse("bold 12px"))
        assertNull(CanvasFontSpec.parse("huge 12px Arial"))
    }
}
