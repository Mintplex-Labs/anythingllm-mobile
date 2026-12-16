package com.anythingllm.widgets.surface

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class UiFitTest {

    private fun parse(json: String): UiNode = UiTree.node(JSONObject(json))!!

    private fun fit(tree: UiNode, w: Float, h: Float, fontScale: Float = 1f) = UiFit.fit(tree, w, h, fontScale, NOW)

    /** The scaled tree, measured the way the fit measures it, must sit inside the copy. */
    private fun assertDrawnInside(fitted: FittedTree, w: Float, h: Float, fontScale: Float = 1f) {
        val drawn = UiMeasure(fontScale, NOW).root(withPadding(fitted.root, fitted.rootPadding), w)
        assertTrue("width ${drawn.width} > $w", drawn.width <= w)
        assertTrue("height ${drawn.height} > $h", drawn.height <= h)
    }

    private fun withPadding(root: UiNode, padding: Int): UiNode = (root as? UiNode.Stack)?.copy(padding = padding) ?: root

    /** Modelled on the tennis score widget in the product owner's screenshot. */
    private val tennis by lazy {
        fun column(name: String, id: String) = """
            {"type":"vstack","gap":4,"align":"center","children":[
              {"type":"text","value":"$name","size":14,"weight":"medium","color":"muted"},
              {"type":"text","value":"0","size":40,"weight":"bold"},
              {"type":"text","value":"Games: 0 | Sets: 0","size":12,"color":"muted"},
              {"type":"button","icon":"plus","label":"+ Point","actionId":"$id"}
            ]}
        """
        parse(
            """
            {"type":"vstack","gap":12,"children":[
              {"type":"hstack","gap":6,"align":"center","children":[
                {"type":"icon","name":"tennis-ball","size":18,"color":"accent"},
                {"type":"text","value":"TENNIS SCORE","size":14,"weight":"bold","color":"muted"},
                {"type":"button","icon":"trash","actionId":"reset","bg":"transparent","color":"muted"}
              ]},
              {"type":"hstack","gap":16,"children":[${column("Player 1", "p1")}, ${column("Player 2", "p2")}]}
            ]}
            """,
        )
    }

    @Test
    fun overflowIsReportedOnlyWhenShrinkingCannotFix() {
        fun rows(n: Int, text: String) = UiTree.node(org.json.JSONObject().put("type", "vstack").put("gap", 4).put("children", org.json.JSONArray(List(n) {
            org.json.JSONObject("""{"type":"vstack","fill":true,"children":[{"type":"text","value":"$text","size":14,"weight":"bold"},{"type":"text","value":"42 points","size":11}]}""")
        })))!!
        val long = "Redis confirms breach: 8.4 MB of backups from 26 customer databases taken"
        org.junit.Assert.assertNull(UiFit.overflow(rows(3, "Short title"), 370, 190, NOW))
        org.junit.Assert.assertTrue(UiFit.overflow(rows(6, long), 370, 190, NOW)!!.contains("too tall"))
        org.junit.Assert.assertNull(UiFit.overflow(rows(6, long), 370, 400, NOW))
    }

    @Test
    fun watermarkKeepsContentClearUnlessItReachesTheEdges() {
        fun root(json: String) = UiTree.node(org.json.JSONObject(json))!!
        // Reserved height plus the padding at its most shrunk always covers the mark.
        for (padding in listOf(4, 12, 16, 24)) {
            val node = root("""{"type":"vstack","padding":$padding,"children":[]}""")
            val clear = UiWatermark.reserve(node) + padding * UiFit.MIN_FACTOR
            org.junit.Assert.assertTrue("padding $padding leaves $clear", clear >= UiWatermark.BOTTOM_DP + UiWatermark.WORDMARK_HEIGHT_DP)
        }
        assertEquals(0, UiWatermark.reserve(root("""{"type":"vstack","padding":0,"children":[]}""")))
        org.junit.Assert.assertTrue(UiWatermark.lightOn(0xFF1B1464.toInt()))
        org.junit.Assert.assertFalse(UiWatermark.lightOn(0xFFF6F6EF.toInt()))
    }

    @Test
    fun nestedRowSpreadsWhenItsChildrenAskForLeftoverWidth() {
        fun spreads(json: String) = UiLayout.spreads(UiTree.node(org.json.JSONObject(json))!!)
        val spacer = """{"type":"spacer","fill":true}"""
        val header = """{"type":"hstack","children":[{"type":"text","value":"Score"},$spacer,{"type":"icon","name":"trash"}]}"""
        org.junit.Assert.assertTrue(spreads(header))
        org.junit.Assert.assertTrue(spreads("""{"type":"vstack","children":[$header]}"""))
        org.junit.Assert.assertTrue(spreads("""{"type":"hstack","children":[{"type":"vstack","fill":true,"children":[]}]}"""))
        org.junit.Assert.assertFalse(spreads("""{"type":"vstack","children":[$spacer]}"""))
        org.junit.Assert.assertFalse(spreads("""{"type":"hstack","children":[{"type":"text","value":"Score"}]}"""))
    }

    @Test
    fun tennisAtSamsungFourByTwoShrinksToFit() {
        val natural = UiMeasure(1f, NOW).root(tennis, 401f)
        assertTrue("the unscaled content is taller than the copy: ${natural.height}", natural.height > 208f * UiFit.MARGIN)
        val fitted = fit(tennis, 401f, 208f)
        assertTrue("factor ${fitted.factor}", fitted.factor < 1f && fitted.factor > UiFit.MIN_FACTOR)
        assertFalse(fitted.clipped)
        assertTrue("centred: nothing fills", fitted.centre)
        assertDrawnInside(fitted, 401f, 208f)
        // Every size came down together.
        val score = (((fitted.root as UiNode.Stack).children[1] as UiNode.Stack).children[0] as UiNode.Stack).children[1] as UiNode.Text
        assertEquals(40f * fitted.factor, score.size, 0.001f)
    }

    @Test
    fun tennisAtThreeByThreeIsCentredAndNotGrown() {
        val fitted = fit(tennis, 294f, 325f)
        // Height has room to spare, but two columns side by side leave too little width to grow past
        // the threshold without wrapping a caption, so it stays as written and is centred instead.
        assertEquals(1f, fitted.factor)
        assertSame(tennis, fitted.root)
        assertTrue(fitted.centre)
        assertFalse(fitted.clipped)
        assertDrawnInside(fitted, 294f, 325f)
    }

    @Test
    fun tennisAtTwoByTwoFitsJustAboveTheFloor() {
        val fitted = fit(tennis, 195f, 208f)
        assertTrue("factor ${fitted.factor}", fitted.factor >= UiFit.MIN_FACTOR && fitted.factor < 0.8f)
        assertFalse(fitted.clipped)
        assertDrawnInside(fitted, 195f, 208f)
        // It fits because the second player's caption wraps; only that text takes two lines.
        val measure = UiMeasure(1f, NOW)
        measure.root(withPadding(fitted.root, fitted.rootPadding), 195f * UiFit.MARGIN)
        assertEquals(1, measure.lineCounts.count { it > 1 })
    }

    @Test
    fun tennisInATinyCopyStopsAtTheFloorAndMayClip() {
        val fitted = fit(tennis, 160f, 160f)
        assertEquals(UiFit.MIN_FACTOR, fitted.factor)
        assertTrue(fitted.clipped)
        // Clipped content is not centred, so the top stays visible.
        assertFalse(fitted.centre)
    }

    @Test
    fun largerFontScaleGivesASmallerFactor() {
        val normal = fit(tennis, 401f, 208f, fontScale = 1f)
        val large = fit(tennis, 401f, 208f, fontScale = 1.3f)
        assertTrue("${large.factor} < ${normal.factor}", large.factor < normal.factor)
        assertDrawnInside(large, 401f, 208f, 1.3f)
    }

    @Test
    fun smallContentGrowsUpToTheCap() {
        val tree = parse("""{"type":"vstack","gap":4,"children":[{"type":"text","value":"72°","size":32,"weight":"bold"},{"type":"text","value":"Berlin"}]}""")
        val fitted = fit(tree, 401f, 208f)
        assertEquals(UiFit.MAX_FACTOR, fitted.factor)
        assertTrue(fitted.centre)
        assertEquals(16, fitted.rootPadding)
        assertDrawnInside(fitted, 401f, 208f)
    }

    @Test
    fun growthStopsWhereTheContentFills() {
        // Four lines of 20 sp take most of a short copy: room to grow, but not to the cap.
        val tree = parse(
            """{"type":"vstack","children":[
                {"type":"text","value":"One","size":20},{"type":"text","value":"Two","size":20},{"type":"text","value":"Three","size":20},
                {"type":"text","value":"Four","size":20}
            ]}""",
        )
        val fitted = fit(tree, 300f, 165f)
        assertTrue("factor ${fitted.factor}", fitted.factor >= UiFit.GROW_THRESHOLD && fitted.factor < UiFit.MAX_FACTOR)
        assertDrawnInside(fitted, 300f, 165f)
    }

    @Test
    fun fillSpacerTreeIsNeverGrownOrCentred() {
        val tree = parse(
            """{"type":"vstack","children":[{"type":"text","value":"Steps"},{"type":"spacer","fill":true},{"type":"text","value":"4,210","size":24}]}""",
        )
        val fitted = fit(tree, 401f, 400f)
        assertEquals(1f, fitted.factor)
        assertSame(tree, fitted.root)
        assertFalse(fitted.centre)
    }

    @Test
    fun rootListIsNeverGrownOrCentred() {
        val rows = (1..3).joinToString(",") { """{"type":"text","value":"Item $it"}""" }
        val tree = parse("""{"type":"list","gap":4,"children":[$rows]}""")
        val fitted = fit(tree, 401f, 400f)
        assertEquals(1f, fitted.factor)
        assertFalse(fitted.centre)
    }

    @Test
    fun listUnderTheRootStillShrinksWhenEvenOneRowDoesNotFit() {
        val tree = parse(
            """{"type":"vstack","gap":8,"children":[
                {"type":"text","value":"Inbox","size":40},
                {"type":"list","children":[{"type":"text","value":"A long first row","size":40}]}
            ]}""",
        )
        val fitted = fit(tree, 300f, 120f)
        assertTrue("factor ${fitted.factor}", fitted.factor < 1f)
        assertFalse(fitted.centre)
    }

    @Test
    fun treeThatFitsWithLittleToSpareStaysExactlyAsWritten() {
        // Room to spare, but less than the grow threshold: drawn exactly as the script returned it.
        val tree = parse("""{"type":"vstack","children":[{"type":"text","value":"Next train","size":14},{"type":"text","value":"12:40","size":40,"weight":"bold"}]}""")
        val natural = UiMeasure(1f, NOW).root(tree, 300f)
        val fitted = fit(tree, 300f, natural.height / UiFit.MARGIN * 1.1f)
        assertEquals(1f, fitted.factor)
        assertSame(tree, fitted.root)
        assertEquals(UiDefaults.ROOT_PADDING, fitted.rootPadding)
    }

    @Test
    fun explicitAlignIsKept() {
        val tree = parse("""{"type":"vstack","align":"start","children":[{"type":"text","value":"Hi"}]}""") as UiNode.Stack
        assertTrue(tree.alignSet)
        assertFalse((parse("""{"type":"vstack","children":[]}""") as UiNode.Stack).alignSet)
    }

    @Test
    fun scaleReachesEverySize() {
        val tree = parse(
            """{"type":"vstack","gap":10,"padding":20,"children":[
                {"type":"hstack","gap":8,"padding":6,"radius":10,"children":[
                  {"type":"icon","name":"star","size":20},
                  {"type":"spacer","size":10},
                  {"type":"progress","value":0.5},
                  {"type":"button","label":"Go","actionId":"go","radius":12}
                ]},
                {"type":"timer","at":0,"running":false,"pausedMs":61000,"size":20},
                {"type":"canvas","width":100,"height":50,"frames":[[["fs","accent"],["fr",0,0,10,10]]]}
            ]}""",
        ) as UiNode.Stack
        val scaled = UiFit.scale(tree, 0.5f) as UiNode.Stack
        assertEquals(5, scaled.gap)
        assertEquals(10, scaled.padding)
        val row = scaled.children[0] as UiNode.Stack
        assertEquals(4, row.gap)
        assertEquals(3, row.padding)
        assertEquals(5, row.radius)
        assertEquals(10, (row.children[0] as UiNode.Icon).size)
        assertEquals(5, (row.children[1] as UiNode.Spacer).size)
        assertEquals(0.5f, (row.children[2] as UiNode.Progress).scale)
        val button = row.children[3] as UiNode.Button
        assertEquals(0.5f, button.scale)
        assertEquals(6, button.radius)
        assertEquals(10f, (scaled.children[1] as UiNode.Timer).size)
        val canvas = scaled.children[2] as UiNode.Canvas
        val original = tree.children[2] as UiNode.Canvas
        assertEquals(0.5f, canvas.scale)
        // The drawing keeps its own coordinate space; bitmaps are found through the parsed node.
        assertEquals(100f, canvas.widthDp)
        assertSame(original, canvas.source)
        assertSame(original, (UiFit.scale(canvas, 2f) as UiNode.Canvas).source)
    }

    @Test
    fun wrappingTextIsMeasuredOnSeveralLines() {
        val m = UiMeasure(1f, NOW)
        val text = parse("""{"type":"text","value":"The quick brown fox jumps over the lazy dog again and again"}""")
        val oneLine = m.measure(text, 1000f, UiAxis.COLUMN)
        val wrapped = m.measure(text, 120f, UiAxis.COLUMN)
        assertTrue(wrapped.width <= 120f)
        assertTrue(wrapped.height > oneLine.height * 3)
        val capped = parse("""{"type":"text","value":"The quick brown fox jumps over the lazy dog again and again","maxLines":2}""")
        assertEquals(UiTextMetrics.height(2, 14f), m.measure(capped, 120f, UiAxis.COLUMN).height, 0.001f)
    }

    @Test
    fun stretchingColumnsShareARowInsteadOfPushingSiblingsOut() {
        val column = """{"type":"vstack","children":[{"type":"text","value":"Home","align":"center"},{"type":"text","value":"2","size":30,"align":"center"}]}"""
        val row = parse("""{"type":"hstack","gap":8,"children":[$column,$column]}""") as UiNode.Stack
        assertTrue(row.children.all { UiLayout.weighted(it, UiAxis.ROW) })
        // The row keeps its content's width, so a root around it can still be centred and grown.
        assertFalse(UiLayout.stretchesWidth(row))
        assertFalse(UiFit.claimsSpace(row))
        val plain = parse("""{"type":"vstack","children":[{"type":"text","value":"Home"}]}""")
        assertFalse(UiLayout.weighted(plain, UiAxis.ROW))
    }

    @Test
    fun nestedFillCanvasClaimsTheSpace() {
        fun canvas(fill: Boolean) = """{"type":"canvas","width":100,"height":50,"fill":$fill,"frames":[[["fr",0,0,10,10]]]}"""
        fun tree(fill: Boolean) = parse("""{"type":"vstack","children":[{"type":"hstack","children":[${canvas(fill)}]},{"type":"text","value":"Pace"}]}""") as UiNode.Stack
        assertTrue(UiLayout.weighted(tree(true).children[0], UiAxis.COLUMN))
        val fitted = fit(tree(true), 401f, 400f)
        assertEquals(1f, fitted.factor)
        assertFalse(fitted.centre)
        assertFalse(UiLayout.weighted(tree(false).children[0], UiAxis.COLUMN))
        assertTrue(fit(tree(false), 401f, 400f).centre)
    }

    @Test
    fun fillChildrenOfARowShareItsWidthEqually() {
        val m = UiMeasure(1f, NOW)
        // Weighted children get equal shares, so the row needs two of the wider one.
        val row = parse(
            """{"type":"hstack","children":[
                {"type":"vstack","fill":true,"children":[{"type":"icon","name":"star","size":100}]},
                {"type":"vstack","fill":true,"children":[{"type":"icon","name":"star","size":20}]}
            ]}""",
        )
        assertEquals(200f, m.measure(row, 400f, UiAxis.NONE).width, 0.001f)
    }

    private companion object {
        const val NOW = 1_700_000_000_000L
    }
}
