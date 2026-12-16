package com.anythingllm.widgets.surface

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The fit both renderers must choose for the same trees. The in-app preview's copy of the fitting
 * (src/components/WidgetPreview/uiFit.ts) is tested against the same file.
 */
class UiFitCasesTest {
    @Test
    fun sharedCases() {
        val fixture = JSONObject(javaClass.classLoader!!.getResource("widgets/fit-cases.json")!!.readText())
        val cases = fixture.getJSONArray("cases")
        val wrong = (0 until cases.length()).mapNotNull { i ->
            val c = cases.getJSONObject(i)
            val tree = UiTree.node(fixture.getJSONObject("trees").getJSONObject(c.getString("tree")))!!
            val width = c.getDouble("widthDp").toFloat()
            val height = c.getDouble("heightDp").toFloat()
            val fitted = UiFit.fit(tree, width, height, c.getDouble("fontScale").toFloat(), NOW)
            val got = describe(fitted.factor.toDouble(), fitted.rootPadding, fitted.centre, fitted.clipped)
            val want = describe(c.getDouble("factor"), c.getInt("rootPadding"), c.getBoolean("centre"), c.getBoolean("clipped"))
            if (got == want) null else "${c.getString("tree")} at ${width}x$height: expected $want, got $got"
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    private fun describe(factor: Double, rootPadding: Int, centre: Boolean, clipped: Boolean) =
        "factor %.3f, padding %d, centre %b, clipped %b".format(java.util.Locale.ROOT, factor, rootPadding, centre, clipped)

    private companion object {
        const val NOW = 1_700_000_000_000L
    }
}
