package com.anythingllm.widgets.surface

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.color.ColorProvider
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.unit.ColorProvider
import com.anythingllm.R
import com.anythingllm.widgets.WidgetSize
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The AnythingLLM mark in the bottom start corner of every widget: the wordmark, or just the symbol
 * on a small one. The host draws it over the script's tree, so a script can neither remove nor move it.
 * The images are white at 45% opacity; only their colour changes to suit what is behind them.
 * Mirrored by src/components/WidgetPreview/watermark.tsx; change both together.
 */
object UiWatermark {
    const val START_DP = 14f
    const val BOTTOM_DP = 6f
    const val WORDMARK_HEIGHT_DP = 8f
    const val WORDMARK_WIDTH_DP = WORDMARK_HEIGHT_DP * 698 / 78
    const val SYMBOL_HEIGHT_DP = 7f
    const val SYMBOL_WIDTH_DP = SYMBOL_HEIGHT_DP * 108 / 68

    /** Height the content stays clear of at the bottom edge. */
    private const val CLEAR_DP = 16

    /**
     * Extra room kept under the content: what its own bottom padding, at its most shrunk, leaves
     * uncovered. None for a root without padding, which means to reach the edges.
     */
    fun reserve(root: UiNode): Int {
        val padding = UiFit.rootPadding(root)
        return if (padding == 0) 0 else max(0, CLEAR_DP - (padding * UiFit.MIN_FACTOR).roundToInt())
    }

    /** Whether the corner shows a drawing, whose colours are not known here, rather than the root's background. */
    fun overDrawing(root: UiNode): Boolean = root is UiNode.Canvas ||
        (root is UiNode.Stack && (root.backdrop != null || (UiFit.rootPadding(root) == 0 && root.children.any { it is UiNode.Canvas })))

    /** Whether a mark on an opaque ARGB colour should be light. */
    fun lightOn(argb: Int): Boolean {
        val luma = 0.299 * (argb shr 16 and 0xFF) + 0.587 * (argb shr 8 and 0xFF) + 0.114 * (argb and 0xFF)
        return luma < 150
    }
}

@Composable
internal fun Watermark(root: UiNode, bucket: WidgetSize) {
    val small = bucket == WidgetSize.SMALL
    val image = if (small) R.drawable.widget_symbol else R.drawable.widget_wordmark
    val width = (if (small) UiWatermark.SYMBOL_WIDTH_DP else UiWatermark.WORDMARK_WIDTH_DP).dp
    val height = (if (small) UiWatermark.SYMBOL_HEIGHT_DP else UiWatermark.WORDMARK_HEIGHT_DP).dp

    @Composable
    fun mark(color: ColorProvider, shift: Dp) {
        Box(
            GlanceModifier.fillMaxSize().padding(start = UiWatermark.START_DP.dp + shift, bottom = UiWatermark.BOTTOM_DP.dp - shift),
            contentAlignment = Alignment.BottomStart,
        ) {
            Image(ImageProvider(image), null, GlanceModifier.width(width).height(height), colorFilter = ColorFilter.tint(color))
        }
    }

    if (UiWatermark.overDrawing(root)) {
        // A dark copy just behind keeps the light one readable whatever the drawing looks like.
        mark(DARK, 0.5.dp)
        mark(LIGHT, 0.dp)
    } else {
        mark(markColor((root as? UiNode.Stack)?.bg), 0.dp)
    }
}

private val LIGHT = ColorProvider(Color.White)
private val DARK = ColorProvider(Color(0xFF0E0F0F))

private fun markColor(bg: String?): ColorProvider = when (bg) {
    null, "surface", "transparent" -> WidgetColors.scheme.onSurface
    "accent" -> DARK
    "onSurface" -> ColorProvider(day = Color.White, night = Color(0xFF0E0F0F))
    "muted", "good", "warning", "critical" -> ColorProvider(day = Color.White, night = Color(0xFF0E0F0F))
    else -> when (val argb = WidgetColors.parseHex(bg)) {
        null -> WidgetColors.scheme.onSurface
        else -> if (UiWatermark.lightOn(argb)) LIGHT else DARK
    }
}
