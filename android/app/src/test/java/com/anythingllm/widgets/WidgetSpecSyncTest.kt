package com.anythingllm.widgets

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** The Kotlin mirrors in WidgetSpec.kt must match src/utils/Widgets/types.ts. */
class WidgetSpecSyncTest {
    private val types: String by lazy {
        // Unit tests run with the app module as the working directory.
        File("../../src/utils/Widgets/types.ts").readText()
    }

    private fun constArray(name: String): List<String> {
        val body = Regex("export const $name = \\[(.*?)] as const", RegexOption.DOT_MATCHES_ALL).find(types)!!.groupValues[1]
        return Regex("'([^']+)'").findAll(body).map { it.groupValues[1] }.toList()
    }

    private fun limit(name: String): Int {
        val expr = Regex("\\b$name:\\s*([0-9* ]+),").find(types)!!.groupValues[1]
        return expr.split('*').map { it.trim().toInt() }.reduce { a, b -> a * b }
    }

    @Test
    fun iconNames() = assertEquals(constArray("WIDGET_ICON_NAMES"), WIDGET_ICON_NAMES)

    @Test
    fun colorTokens() = assertEquals(constArray("WIDGET_COLOR_TOKENS"), WIDGET_COLOR_TOKENS)

    @Test
    fun nodeTypes() = assertEquals(constArray("WIDGET_NODE_TYPES"), WIDGET_NODE_TYPES)

    @Test
    fun limits() {
        assertEquals(limit("codeBytes"), WidgetLimits.CODE_BYTES)
        assertEquals(limit("cpuMsPerCall").toLong(), WidgetLimits.CPU_MS_PER_CALL)
        assertEquals(limit("requestsPerRefresh"), WidgetLimits.REQUESTS_PER_REFRESH)
        assertEquals(limit("loadRounds"), WidgetLimits.LOAD_ROUNDS)
        assertEquals(limit("dataBytes"), WidgetLimits.DATA_BYTES)
        assertEquals(limit("requestTimeoutMs").toLong(), WidgetLimits.REQUEST_TIMEOUT_MS)
        assertEquals(limit("responseBytes"), WidgetLimits.RESPONSE_BYTES)
        assertEquals(limit("stateBytes"), WidgetLimits.STATE_BYTES)
        assertEquals(limit("treeDepth"), WidgetLimits.TREE_DEPTH)
        assertEquals(limit("treeNodes"), WidgetLimits.TREE_NODES)
        assertEquals(limit("childrenPerStack"), WidgetLimits.CHILDREN_PER_STACK)
        assertEquals(limit("listItems"), WidgetLimits.LIST_ITEMS)
        assertEquals(limit("hostsPerWidget"), WidgetLimits.HOSTS_PER_WIDGET)
        assertEquals(limit("secretsPerWidget"), WidgetLimits.SECRETS_PER_WIDGET)
        assertEquals(limit("minRefreshMins"), WidgetLimits.MIN_REFRESH_MINS)
        assertEquals(limit("defaultRefreshMins"), WidgetLimits.DEFAULT_REFRESH_MINS)
        assertEquals(limit("nameLength"), WidgetLimits.NAME_LENGTH)
        assertEquals(limit("descriptionLength"), WidgetLimits.DESCRIPTION_LENGTH)
        assertEquals(limit("canvasPerTree"), WidgetLimits.CANVAS_PER_TREE)
        assertEquals(limit("canvasMaxDp"), WidgetLimits.CANVAS_MAX_DP)
        assertEquals(limit("canvasOpsPerFrame"), WidgetLimits.CANVAS_OPS_PER_FRAME)
        assertEquals(limit("canvasFrames"), WidgetLimits.CANVAS_FRAMES)
        assertEquals(limit("canvasMaxFps"), WidgetLimits.CANVAS_MAX_FPS)
        assertEquals(limit("canvasMaxDurationMs"), WidgetLimits.CANVAS_MAX_DURATION_MS)
    }

    @Test
    fun sizes() {
        WidgetSize.entries.forEach { s ->
            val m = Regex("${s.key}: \\{ widthDp: (\\d+), heightDp: (\\d+) }").find(types)!!
            assertEquals(m.groupValues[1].toInt(), s.widthDp)
            assertEquals(m.groupValues[2].toInt(), s.heightDp)
        }
    }
}
