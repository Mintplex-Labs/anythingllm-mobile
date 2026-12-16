package com.anythingllm.widgets.surface

import android.os.SystemClock
import android.util.TypedValue
import android.widget.RemoteViews
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.action.Action
import androidx.glance.action.actionParametersOf
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.AndroidRemoteViews
import androidx.glance.appwidget.LinearProgressIndicator
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontFamily
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.anythingllm.R

/**
 * Draws a parsed layout tree with Glance, making the same visual choices as the in-app preview
 * (src/components/WidgetPreview): same defaults, button and progress metrics, and timer text.
 *
 * Only what the script makes tappable reacts to a tap; the rest of the widget does nothing. [art] holds the bitmaps of canvas nodes, made off the
 * main thread before composition (see [CanvasArtwork]).
 */
class TreeRenderer(
    private val widgetId: String,
    private val art: Map<UiNode.Canvas, CanvasArt> = emptyMap(),
) {

    /** Covers the widget behind [Root], edge to edge. */
    @Composable
    fun Backdrop(node: UiNode.Canvas) {
        val still = art[node] as? CanvasArt.Still ?: return
        AndroidRemoteViews(CanvasViews.still(LocalContext.current, still, R.layout.widget_canvas_backdrop), GlanceModifier.fillMaxSize())
    }

    /** What a tap does, for a container drawn outside this renderer (the widget frame, for the root). */
    fun action(tap: UiTap): Action = if (tap.url != null) {
        actionStartActivity<WidgetOpenActivity>(actionParametersOf(WidgetOpenActivity.LINK to tap.url))
    } else {
        actionRunCallback<WidgetActionCallback>(
            actionParametersOf(
                WidgetActionCallback.WIDGET_ID to widgetId,
                WidgetActionCallback.ACTION_ID to tap.actionId.orEmpty(),
                *listOfNotNull(tap.payloadJson?.let { WidgetActionCallback.PAYLOAD to it }).toTypedArray(),
            ),
        )
    }

    private fun GlanceModifier.tappable(tap: UiTap?): GlanceModifier = if (tap == null) this else clickable(action(tap))

    /** The root fills the widget; its background is painted by the widget frame, not here. */
    @Composable
    fun Root(fitted: FittedTree) {
        val node = fitted.root
        val modifier = GlanceModifier.fillMaxSize().padding(fitted.rootPadding.dp)
        when (node) {
            is UiNode.Stack -> if (fitted.centre) CentredRoot(node, modifier) else Stack(node, modifier, isRoot = true)
            is UiNode.ListNode -> ListNode(node, modifier)
            is UiNode.Canvas -> Box(modifier, contentAlignment = Alignment.Center) {
                CanvasNode(node, if (node.fill) GlanceModifier.fillMaxSize() else GlanceModifier, UiAxis.NONE, root = true)
            }
            else -> Box(modifier) { Node(node, GlanceModifier, UiAxis.NONE) }
        }
    }

    @Composable
    private fun Node(node: UiNode, outer: GlanceModifier, parent: UiAxis) {
        when (node) {
            is UiNode.Stack -> Stack(node, definite(node, outer, parent), isRoot = false)
            is UiNode.ListNode -> ListNode(node, outer)
            is UiNode.Spacer -> Spacer(
                when {
                    node.fill && parent != UiAxis.NONE -> outer
                    parent == UiAxis.ROW -> outer.width(node.size.dp)
                    parent == UiAxis.COLUMN -> outer.height(node.size.dp)
                    else -> outer.size(node.size.dp)
                },
            )
            is UiNode.Gap -> Spacer(if (parent == UiAxis.ROW) GlanceModifier.width(node.size.dp) else GlanceModifier.height(node.size.dp))
            is UiNode.Text -> TextNode(node, outer, parent)
            is UiNode.Icon -> IconNode(node, outer)
            is UiNode.Progress -> ProgressNode(node, outer, parent)
            is UiNode.Button -> ButtonNode(node, outer)
            is UiNode.Timer -> TimerNode(node, outer)
            is UiNode.Canvas -> CanvasNode(node, outer, parent, root = false)
            is UiNode.Group -> Group(node, definite(node, outer, parent))
        }
    }

    /**
     * Gives a container around a `fill` canvas a definite size (its main axis is weighted by the
     * parent), and a row that spreads its children the full width to spread them over.
     */
    private fun definite(node: UiNode, outer: GlanceModifier, parent: UiAxis): GlanceModifier = when {
        !UiLayout.hasFillCanvas(node) ->
            if (parent != UiAxis.ROW && node is UiNode.Stack && node.kind == UiNode.Stack.Kind.HORIZONTAL && UiLayout.spreads(node)) outer.fillMaxWidth() else outer
        parent == UiAxis.ROW -> outer.fillMaxHeight()
        parent == UiAxis.COLUMN -> outer.fillMaxWidth()
        else -> outer.fillMaxSize()
    }

    @Composable
    private fun Stack(node: UiNode.Stack, outer: GlanceModifier, isRoot: Boolean) {
        var modifier = outer
        if (!isRoot) {
            if (node.bg != null) modifier = modifier.background(WidgetColors.resolve(node.bg, TRANSPARENT))
            if (node.radius > 0) modifier = modifier.cornerRadius(node.radius.dp)
            node.padding?.takeIf { it > 0 }?.let { modifier = modifier.padding(it.dp) }
            modifier = modifier.tappable(node.tap)
        }
        when (node.kind) {
            UiNode.Stack.Kind.VERTICAL -> Linear(true, UiLayout.mainAxisItems(node.children, node.gap, true, node.align), node.align, modifier)
            UiNode.Stack.Kind.HORIZONTAL -> Linear(false, UiLayout.mainAxisItems(node.children, node.gap, false, node.align), node.align, modifier)
            UiNode.Stack.Kind.LAYERED -> {
                val alignment = Alignment(node.align.horizontal(), node.align.vertical())
                Box(modifier, contentAlignment = alignment) {
                    node.children.take(UiLayout.MAX_CHILDREN).forEach { Node(it, GlanceModifier, UiAxis.NONE) }
                }
            }
        }
    }

    /**
     * A root stack that leaves space over ([UiFit.claimsSpace] is false): the content sits in the
     * middle of the widget instead of the top start corner. Along the cross axis the block as a
     * whole is centred, keeping its children's alignment to each other, unless the script set
     * `align`, which then applies across the full width or height.
     */
    @Composable
    private fun CentredRoot(node: UiNode.Stack, modifier: GlanceModifier) {
        when (node.kind) {
            UiNode.Stack.Kind.VERTICAL -> {
                val items = UiLayout.mainAxisItems(node.children, node.gap, true, node.align)
                // These need a column of the full width: sized to its content, it would collapse them.
                val stretches = items.any(UiLayout::stretchesWidth)
                if (node.alignSet || stretches) {
                    Linear(true, items, node.align, modifier, centreMain = true)
                } else {
                    Box(modifier, contentAlignment = Alignment.Center) { Linear(true, items, node.align, GlanceModifier) }
                }
            }
            UiNode.Stack.Kind.HORIZONTAL -> {
                val items = UiLayout.mainAxisItems(node.children, node.gap, false, node.align)
                if (node.alignSet) {
                    Linear(false, items, node.align, modifier, centreMain = true)
                } else {
                    val row = if (UiLayout.spreads(node)) GlanceModifier.fillMaxWidth() else GlanceModifier
                    Box(modifier, contentAlignment = Alignment.Center) { Linear(false, items, node.align, row) }
                }
            }
            UiNode.Stack.Kind.LAYERED -> {
                val align = if (node.alignSet) node.align else UiAlign.CENTER
                Box(modifier, contentAlignment = Alignment(align.horizontal(), align.vertical())) {
                    node.children.take(UiLayout.MAX_CHILDREN).forEach { Node(it, GlanceModifier, UiAxis.NONE) }
                }
            }
        }
    }

    @Composable
    private fun Group(node: UiNode.Group, outer: GlanceModifier) {
        // Overflow groups of a column span its width so stretched children (progress bars, aligned
        // text) still measure against the column, not against the group's widest child.
        val modifier = if (node.vertical) outer.fillMaxWidth() else outer
        Linear(node.vertical, node.children, node.align, modifier)
    }

    /** A row or column whose [items] already fit Glance's child limit (see [UiLayout]). */
    @Composable
    private fun Linear(vertical: Boolean, items: List<UiNode>, align: UiAlign, modifier: GlanceModifier, centreMain: Boolean = false) {
        if (vertical) {
            Column(modifier, verticalAlignment = if (centreMain) Alignment.CenterVertically else Alignment.Top, horizontalAlignment = align.horizontal()) {
                val weighted = GlanceModifier.defaultWeight()
                items.forEach { child ->
                    // A list takes the column's leftover height and scrolls within it, as in the preview.
                    val fill = UiLayout.weighted(child, UiAxis.COLUMN)
                    Node(child, if (fill) weighted else GlanceModifier, UiAxis.COLUMN)
                }
            }
        } else {
            Row(modifier, horizontalAlignment = if (centreMain) Alignment.CenterHorizontally else Alignment.Start, verticalAlignment = align.vertical()) {
                val weighted = GlanceModifier.defaultWeight()
                items.forEach { child ->
                    // A progress bar in a row takes the leftover width, as in the preview.
                    val fill = UiLayout.weighted(child, UiAxis.ROW)
                    Node(child, if (fill) weighted else GlanceModifier, UiAxis.ROW)
                }
            }
        }
    }

    @Composable
    private fun ListNode(node: UiNode.ListNode, outer: GlanceModifier) {
        LazyColumn(outer.fillMaxWidth()) {
            node.children.forEachIndexed { index, child ->
                item(index.toLong()) {
                    val spacing = if (index > 0 && node.gap > 0) GlanceModifier.padding(top = node.gap.dp) else GlanceModifier
                    Box(spacing.fillMaxWidth()) {
                        Node(child, GlanceModifier, UiAxis.COLUMN)
                    }
                }
            }
        }
    }

    @Composable
    private fun TextNode(node: UiNode.Text, outer: GlanceModifier, parent: UiAxis) {
        // Aligned text needs the full width to align within (same rule as the preview).
        val modifier = if (node.align != null && node.align != UiAlign.START && parent != UiAxis.ROW) outer.fillMaxWidth() else outer
        Text(
            text = node.value,
            modifier = modifier.tappable(node.tap),
            style = TextStyle(
                color = WidgetColors.resolve(node.color, GlanceTheme.colors.onSurface),
                fontSize = node.size.sp,
                fontWeight = when (node.weight) {
                    UiNode.Text.Weight.BOLD -> FontWeight.Bold
                    UiNode.Text.Weight.MEDIUM -> FontWeight.Medium
                    UiNode.Text.Weight.NORMAL -> FontWeight.Normal
                },
                textAlign = when (node.align) {
                    UiAlign.CENTER -> TextAlign.Center
                    UiAlign.END -> TextAlign.End
                    else -> TextAlign.Start
                },
                fontFamily = if (node.mono) FontFamily.Monospace else null,
            ),
            maxLines = node.maxLines ?: Int.MAX_VALUE,
        )
    }

    @Composable
    private fun IconNode(node: UiNode.Icon, outer: GlanceModifier) {
        val res = WidgetIcons.resource(node.name) ?: return
        Image(
            provider = ImageProvider(res),
            contentDescription = null,
            modifier = outer.size(node.size.dp).tappable(node.tap),
            colorFilter = ColorFilter.tint(WidgetColors.resolve(node.color, GlanceTheme.colors.onSurface)),
        )
    }

    @Composable
    private fun ProgressNode(node: UiNode.Progress, outer: GlanceModifier, parent: UiAxis) {
        val context = LocalContext.current
        val track = node.trackColor?.let { WidgetColors.resolve(it, TRANSPARENT) }
            ?: WidgetColors.withAlpha(context, GlanceTheme.colors.onSurfaceVariant, TRACK_ALPHA)
        LinearProgressIndicator(
            progress = node.value,
            modifier = (if (parent == UiAxis.ROW) outer else outer.fillMaxWidth())
                .height((UiMeasure.PROGRESS_HEIGHT_DP * node.scale).dp)
                .cornerRadius((UiMeasure.PROGRESS_HEIGHT_DP / 2 * node.scale).dp),
            color = WidgetColors.resolve(node.color, GlanceTheme.colors.primary),
            backgroundColor = track,
        )
    }

    @Composable
    private fun ButtonNode(node: UiNode.Button, outer: GlanceModifier) {
        val color = WidgetColors.resolve(node.color, GlanceTheme.colors.onPrimary)
        // Metrics shared with the size estimate (UiMeasure), times the fit factor.
        val s = node.scale
        val padH = if (node.label != null) UiMeasure.BUTTON_PAD_LABEL_DP else UiMeasure.BUTTON_PAD_ICON_DP
        var modifier = outer
            .background(WidgetColors.resolve(node.bg, GlanceTheme.colors.primary))
            .cornerRadius(node.radius.dp)
            .padding(horizontal = (padH * s).dp, vertical = (UiMeasure.BUTTON_PAD_V_DP * s).dp)
        modifier = modifier.tappable(node.tap)
        Row(modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalAlignment = Alignment.CenterVertically) {
            val icon = WidgetIcons.resource(node.icon)
            if (icon != null) {
                Image(
                    provider = ImageProvider(icon),
                    contentDescription = if (node.label == null) node.icon else null,
                    modifier = GlanceModifier.size((UiMeasure.BUTTON_ICON_DP * s).dp),
                    colorFilter = ColorFilter.tint(color),
                )
            }
            if (icon != null && node.label != null) Spacer(GlanceModifier.width((UiMeasure.BUTTON_ICON_GAP_DP * s).dp))
            if (node.label != null) {
                Text(node.label, style = TextStyle(color = color, fontSize = (UiMeasure.BUTTON_TEXT_SP * s).sp, fontWeight = FontWeight.Medium), maxLines = 1)
            }
        }
    }

    @Composable
    private fun TimerNode(node: UiNode.Timer, outer: GlanceModifier) {
        val context = LocalContext.current
        val color = WidgetColors.resolve(node.color, GlanceTheme.colors.onSurface)
        if (!node.running) {
            Text(formatTimerMs(node.pausedMs), outer, style = TextStyle(color = color, fontSize = node.size.sp))
            return
        }
        // Chronometer ticks in the launcher without us waking every second. Its base is on the
        // elapsed-realtime clock, so the epoch time from the script is converted here, at draw time.
        val views = RemoteViews(context.packageName, R.layout.widget_chronometer)
        // Counting up shows now - base; counting down shows base - now. Both put base at `at`.
        val base = SystemClock.elapsedRealtime() - (System.currentTimeMillis() - node.at)
        views.setChronometer(R.id.widget_chronometer, base, null, true)
        views.setChronometerCountDown(R.id.widget_chronometer, node.countDown)
        views.setTextViewTextSize(R.id.widget_chronometer, TypedValue.COMPLEX_UNIT_SP, node.size)
        WidgetColors.applyTextColor(context, views, R.id.widget_chronometer, color)
        AndroidRemoteViews(views, outer)
    }

    /**
     * A drawing. With `fill` in a row or column it takes its share of the main axis and the whole
     * cross axis, and the image keeps its aspect ratio inside; in a zstack there is no size to fill,
     * so it keeps its own size, as the in-app preview does.
     */
    @Composable
    private fun CanvasNode(node: UiNode.Canvas, outer: GlanceModifier, parent: UiAxis, root: Boolean) {
        val context = LocalContext.current
        var modifier = when {
            root && node.fill -> outer
            node.fill && parent == UiAxis.ROW -> outer.fillMaxHeight()
            node.fill && parent == UiAxis.COLUMN -> outer.fillMaxWidth()
            else -> outer.width((node.widthDp * node.scale).dp).height((node.heightDp * node.scale).dp)
        }
        modifier = modifier.tappable(node.tap)
        val views = when (val a = art[node.source]) {
            null -> null
            is CanvasArt.Still -> CanvasViews.still(context, a)
            is CanvasArt.Animated -> try {
                CanvasViews.animated(context, a)
            } catch (e: Exception) {
                android.util.Log.w("TreeRenderer", "Animated canvas failed, showing its last frame", e)
                CanvasViews.still(context, CanvasArt.Still(a.frames.last(), null))
            }
        }
        if (views == null) Spacer(modifier) else AndroidRemoteViews(views, modifier)
    }

    private companion object {
        val TRANSPARENT = ColorProvider(androidx.compose.ui.graphics.Color.Transparent)

        /** The preview's track is `muted` at hex alpha 40. */
        const val TRACK_ALPHA = 0x40 / 255f
    }
}

private fun UiAlign.horizontal(): Alignment.Horizontal = when (this) {
    UiAlign.START -> Alignment.Start
    UiAlign.CENTER -> Alignment.CenterHorizontally
    UiAlign.END -> Alignment.End
}

private fun UiAlign.vertical(): Alignment.Vertical = when (this) {
    UiAlign.START -> Alignment.Top
    UiAlign.CENTER -> Alignment.CenterVertically
    UiAlign.END -> Alignment.Bottom
}
