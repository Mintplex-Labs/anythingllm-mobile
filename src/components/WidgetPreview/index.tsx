import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions, type FlexAlignType, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import ErrorBoundary from '@/components/ErrorBoundary';
import usePalette, { useIsLightMode } from '@/hooks/usePalette';
import { WIDGET_SIZE_DP, type WidgetAction, type WidgetCanvasNode, type WidgetNode, type WidgetSize } from '@/utils/Widgets/types';
import { resolveWidgetColor, widgetTokenColors, type WidgetTokenColors } from './colors';
import { widgetIcon } from './icons';
import { CanvasNode } from './canvas';
import { Watermark, watermarkReserve } from './watermark';
import { UiFit, UiMeasure, type FittedTree } from './uiFit';
import { UiLayout, UiTree, fills, formatTimerMs, isStack, type UiAlign, type UiAxis, type UiNode, type UiStack, type UiTap } from './uiTree';

/** Corner radius of a home screen widget on current Android launchers. */
const FRAME_RADIUS = 24;

interface RenderContext {
    tokens: WidgetTokenColors;
    onAction?: (action: WidgetAction) => void;
    playKey: number;
    /** True only in the render that brought a new `playKey`. */
    playFresh: boolean;
}

/** The press handler for a node, or undefined when a tap does nothing here. */
function pressFor(tap: UiTap | null, { onAction }: RenderContext): (() => void) | undefined {
    if (!tap || !onAction) return undefined;
    const { url, actionId, payload } = tap;
    if (url) return () => { Linking.openURL(url).catch((error) => console.warn('[Widgets] could not open a link', error)); };
    return actionId ? () => onAction({ id: actionId, payload }) : undefined;
}

/**
 * Draws a widget layout tree with React Native views, as close to the Glance widget on the home
 * screen as practical. The content is fitted to the widget's nominal size with the home screen's own
 * rules (uiFit.ts); that frame is then scaled down uniformly to the space it is given. A null tree
 * shows a neutral placeholder with the widget's name.
 */
export default memo(function WidgetPreview({
    tree,
    size,
    onAction,
    name,
    placeholder,
    maxHeight,
    playKey = 0,
}: {
    tree: WidgetNode | null;
    size: WidgetSize;
    onAction?: (action: WidgetAction) => void;
    /** Shown in the placeholder frame when there is no tree. */
    name?: string;
    /** One muted line under the name in the placeholder frame. */
    placeholder?: string;
    /** Scale down further so the frame is never taller than this. */
    maxHeight?: number;
    /**
     * Change it to play animated drawings once, the way the home screen does after a tap. Change it
     * in the same update that delivers the tree to play, so drawings new to that tree play too.
     */
    playKey?: number;
}) {
    const { t } = useTranslation();
    const palette = usePalette();
    const isLight = useIsLightMode();
    const tokens = useMemo(() => widgetTokenColors(palette, isLight), [palette, isLight]);
    const [availableWidth, setAvailableWidth] = useState(0);
    const lastPlayKey = useRef(playKey);
    const playFresh = lastPlayKey.current !== playKey;
    useEffect(() => { lastPlayKey.current = playKey; }, [playKey]);
    const { widthDp, heightDp } = WIDGET_SIZE_DP[size] ?? WIDGET_SIZE_DP.small;
    const scale = availableWidth > 0 ? Math.min(1, availableWidth / widthDp, maxHeight ? maxHeight / heightDp : 1) : 0;
    // React Native sizes text in sp like the home screen does, so the fit has to count the user's font
    // size too. From the hook, not PixelRatio, so that changing the setting fits again.
    const { fontScale } = useWindowDimensions();
    const fitted = useMemo(() => (tree ? fitTree(tree, widthDp, heightDp, fontScale) : null), [tree, widthDp, heightDp, fontScale]);

    const onLayout = (event: LayoutChangeEvent) => {
        const width = Math.floor(event.nativeEvent.layout.width);
        if (width !== availableWidth) setAvailableWidth(width);
    };

    const ctx: RenderContext = { tokens, onAction, playKey, playFresh };
    const rootStack = fitted && isStack(fitted.root) ? fitted.root : null;
    const onRootPress = rootStack ? pressFor(rootStack.tap, ctx) : undefined;
    const Frame = onRootPress ? TouchableOpacity : View;
    const rootBg = fitted && isStack(fitted.root) ? resolveWidgetColor(fitted.root.bg, tokens, tokens.surface) : tokens.surface;
    const frame = (
        <Frame onPress={onRootPress} activeOpacity={0.8} style={{ width: widthDp, height: heightDp, borderRadius: FRAME_RADIUS, overflow: 'hidden', backgroundColor: rootBg }}>
            {tree ? (
                <ErrorBoundary name="widget-preview" fallback={() => null}>
                    {rootStack?.backdrop && <Backdrop node={rootStack.backdrop} widthDp={widthDp} heightDp={heightDp} ctx={ctx} />}
                    {fitted && <View style={{ flex: 1, paddingBottom: fitted.reserve }}>{renderRoot(fitted, ctx)}</View>}
                    {fitted && <Watermark root={fitted.root} size={size} tokens={tokens} isLight={isLight} />}
                </ErrorBoundary>
            ) : (
                <View style={{ flex: 1, padding: 16, gap: 4 }} className="justify-center">
                    <Text numberOfLines={2} style={{ color: tokens.onSurface }} className="text-base font-medium">
                        {name || t('widgets.edit.untitled')}
                    </Text>
                    {!!placeholder && (
                        <Text numberOfLines={2} style={{ color: tokens.muted }} className="text-sm">{placeholder}</Text>
                    )}
                </View>
            )}
        </Frame>
    );

    return (
        <View onLayout={onLayout} style={{ width: '100%', alignItems: 'center' }}>
            {scale > 0 && (
                <View
                    style={{ width: widthDp * scale, height: heightDp * scale }}
                    accessibilityLabel={name}>
                    {/* Scaling keeps the centre fixed, so shift the full-size frame back into the scaled box. */}
                    <View style={{ position: 'absolute', left: (widthDp * scale - widthDp) / 2, top: (heightDp * scale - heightDp) / 2, transform: [{ scale }] }}>
                        {frame}
                    </View>
                </View>
            )}
        </View>
    );
});

/** Covers the widget behind its content, cropping when the shapes differ, as the home screen does. */
function Backdrop({ node, widthDp, heightDp, ctx }: { node: WidgetCanvasNode; widthDp: number; heightDp: number; ctx: RenderContext }) {
    return (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
            <CanvasNode
                node={node}
                scale={Math.max(widthDp / node.width, heightDp / node.height)}
                fill={false}
                tokens={ctx.tokens}
                playKey={ctx.playKey}
                playOnMount={false}
            />
        </View>
    );
}

/** Null when the tree cannot be read at all. An odd tree that only breaks the fitting is drawn unscaled. */
function fitTree(tree: WidgetNode, widthDp: number, heightDp: number, fontScale: number): (FittedTree & { reserve: number }) | null {
    let root: UiNode | null = null;
    try {
        root = UiTree.parse(tree);
        if (!root) return null;
        // From the unscaled root: fitting shrinks the padding this is based on.
        const reserve = watermarkReserve(root);
        return { ...UiFit.fit(root, widthDp, heightDp - reserve, fontScale, Date.now()), reserve };
    } catch (error) {
        console.warn('[Widgets] could not fit a preview', error);
        return root && { ...UiFit.unscaled(root), reserve: watermarkReserve(root) };
    }
}

/** Only accepts `never`, so a node type without a case in renderNode is a compile error. */
function unhandledNode(_node: never): null {
    return null;
}

function flexAlign(align: UiAlign | null): Extract<FlexAlignType, 'flex-start' | 'center' | 'flex-end'> {
    if (align === 'center') return 'center';
    if (align === 'end') return 'flex-end';
    return 'flex-start';
}

/** Where a node sits in its parent. */
interface Slot {
    axis: UiAxis;
    /**
     * Whether the parent has a length of its own along its main axis. Only then is there leftover
     * space to share: in a row or column sized to its content, a child that fills adds nothing.
     */
    definite: boolean;
    /** flexShrink for a child of a row that keeps its own width; see `rowShrink`. */
    shrink: number;
}

const ROOT_SLOT: Slot = { axis: 'none', definite: true, shrink: 0 };

/**
 * A row on the home screen gives each child what the ones before it left over, so when the content is
 * too wide the last child gives way first. Flexbox shrinks all of them at once; a shrink factor that
 * grows steeply from one child to the next gives the same order. Capped to stay within a float.
 */
function rowShrink(index: number, count: number): number {
    return Math.min(1e6, 10 ** (30 / Math.max(1, count - 1))) ** index;
}

/** How a node is laid out by its parent, following UiLayout as the home screen renderer does. */
function slotStyle(node: UiNode, { axis, definite, shrink }: Slot): ViewStyle {
    const style: ViewStyle = { minWidth: 0, flexShrink: axis === 'row' ? shrink : 0 };
    const hasFillCanvas = UiLayout.hasFillCanvas(node);
    if (definite && UiLayout.weighted(node, axis)) Object.assign(style, { flex: 1, flexShrink: undefined, minHeight: 0 });
    if (axis !== 'row' && (UiLayout.stretchesWidth(node) || (node.type === 'vstack' && UiLayout.splitsIntoGroups(node)))) style.alignSelf = 'stretch';
    // A drawing that fills has no size to fall back on, so everything around it needs a definite one.
    if (hasFillCanvas) style.alignSelf = 'stretch';
    if (hasFillCanvas && axis === 'none') Object.assign(style, { flex: 1, flexShrink: undefined, minHeight: 0 });
    return style;
}

/** Whether a row's width, or a column's height, is set from outside rather than by its content. */
function hasDefiniteMainAxis(node: UiStack, slot: Slot): boolean {
    const main: UiAxis = node.type === 'hstack' ? 'row' : 'column';
    if (slot.axis === main) return slot.definite && UiLayout.weighted(node, main);
    return UiLayout.hasFillCanvas(node) || (main === 'row' && UiLayout.spreads(node));
}

function renderChildren(node: UiStack, key: string, definite: boolean, ctx: RenderContext): React.ReactNode {
    const axis: UiAxis = node.type === 'hstack' ? 'row' : 'column';
    const fixed = node.children.filter((child) => !UiLayout.weighted(child, axis));
    return node.children.map((child, index) => renderNode(child, `${key}.${index}`, { axis, definite, shrink: rowShrink(Math.max(0, fixed.indexOf(child)), fixed.length) }, ctx));
}

/**
 * A zstack's children. The first one sizes the box; the rest are layered over it with the same
 * alignment, inside the padding.
 */
function renderLayers(node: UiStack, key: string, padding: number, align: UiAlign, ctx: RenderContext): React.ReactNode {
    const [first, ...rest] = node.children;
    const alignment = flexAlign(align);
    return (
        <>
            {first && renderNode(first, `${key}.0`, ROOT_SLOT, ctx)}
            {rest.map((child, index) => (
                <View
                    key={`${key}.${index + 1}`}
                    pointerEvents="box-none"
                    style={{ position: 'absolute', top: padding, bottom: padding, left: padding, right: padding, alignItems: alignment, justifyContent: alignment }}>
                    {renderNode(child, `${key}.${index + 1}.c`, ROOT_SLOT, ctx)}
                </View>
            ))}
        </>
    );
}

/**
 * The root fills the frame, which paints its background. Mirrors `Root` and `CentredRoot` in
 * TreeRenderer.kt: content that leaves space over sits in the middle as one block, keeping its
 * children's alignment to each other, unless the script set `align`, which then applies across the
 * full width or height.
 */
function renderRoot({ root, rootPadding, centre }: FittedTree, ctx: RenderContext): React.ReactElement | null {
    const box: ViewStyle = { flex: 1, alignSelf: 'stretch', padding: rootPadding };
    if (!isStack(root)) {
        if (root.type === 'list') return renderNode(root, 'root', ROOT_SLOT, ctx, box);
        // A drawing as the root is centred; anything else starts at the top.
        const place: ViewStyle = root.type === 'canvas' ? { alignItems: 'center', justifyContent: 'center' } : { alignItems: 'flex-start' };
        return <View style={[box, place]}>{renderNode(root, 'root', ROOT_SLOT, ctx)}</View>;
    }
    if (root.type === 'zstack') {
        const align = centre && !root.alignSet ? 'center' : root.align;
        return <View style={[box, { alignItems: flexAlign(align), justifyContent: flexAlign(align) }]}>{renderLayers(root, 'root', rootPadding, align, ctx)}</View>;
    }
    const vertical = root.type === 'vstack';
    const linear: ViewStyle = { flexDirection: vertical ? 'column' : 'row', alignItems: flexAlign(root.align), gap: root.gap };
    // These need a column of the full width: sized to its content, it would collapse them.
    const stretches = vertical && (UiLayout.splitsIntoGroups(root) || root.children.some(UiLayout.stretchesWidth));
    const spreads = !vertical && UiLayout.spreads(root);
    if (centre && !root.alignSet && !stretches) {
        return (
            <View style={[box, { alignItems: 'center', justifyContent: 'center' }]}>
                <View style={[linear, spreads && { alignSelf: 'stretch' }]}>{renderChildren(root, 'root', spreads, ctx)}</View>
            </View>
        );
    }
    return <View style={[box, linear, centre && { justifyContent: 'center' }]}>{renderChildren(root, 'root', true, ctx)}</View>;
}

/** `listStyle` replaces the list's own placement when it is the root. */
function renderNode(node: UiNode, key: string, slot: Slot, ctx: RenderContext, listStyle?: ViewStyle): React.ReactElement | null {
    const { tokens } = ctx;
    const style = slotStyle(node, slot);

    switch (node.type) {
        case 'vstack':
        case 'hstack':
        case 'zstack': {
            const layered = node.type === 'zstack';
            const padding = node.padding ?? 0;
            const onPress = pressFor(node.tap, ctx);
            const Container = onPress ? TouchableOpacity : View;
            return (
                <Container
                    key={key}
                    onPress={onPress}
                    activeOpacity={0.7}
                    style={[
                        {
                            flexDirection: node.type === 'hstack' ? 'row' : 'column',
                            alignItems: flexAlign(node.align),
                            justifyContent: layered ? flexAlign(node.align) : undefined,
                            gap: node.gap,
                            padding,
                            borderRadius: node.radius,
                            backgroundColor: resolveWidgetColor(node.bg, tokens),
                            overflow: node.radius ? 'hidden' : undefined,
                        },
                        style,
                    ]}>
                    {layered ? renderLayers(node, key, padding, node.align, ctx) : renderChildren(node, key, hasDefiniteMainAxis(node, slot), ctx)}
                </Container>
            );
        }
        case 'list':
            return (
                <ScrollView
                    key={key}
                    nestedScrollEnabled
                    showsVerticalScrollIndicator={false}
                    style={listStyle ?? { flexGrow: 1, flexShrink: 1, alignSelf: 'stretch' }}
                    contentContainerStyle={{ gap: node.gap, alignItems: 'flex-start' }}>
                    {node.children.map((child, index) => renderNode(child, `${key}.${index}`, { axis: 'column', definite: false, shrink: 0 }, ctx))}
                </ScrollView>
            );
        case 'spacer': {
            if (node.fill && slot.axis !== 'none') return <View key={key} style={style} />;
            return <View key={key} style={[{ width: slot.axis === 'column' ? undefined : node.size, height: slot.axis === 'row' ? undefined : node.size }, style]} />;
        }
        case 'text':
            return (
                <Text
                    key={key}
                    onPress={pressFor(node.tap, ctx)}
                    numberOfLines={node.maxLines ?? undefined}
                    ellipsizeMode="tail"
                    style={[
                        {
                            fontSize: node.size,
                            color: resolveWidgetColor(node.color, tokens, tokens.onSurface),
                            fontWeight: node.weight === 'bold' ? '700' : node.weight === 'medium' ? '500' : '400',
                            fontFamily: node.mono ? 'monospace' : undefined,
                            textAlign: node.align === 'center' ? 'center' : node.align === 'end' ? 'right' : 'left',
                        },
                        style,
                    ]}>
                    {node.value}
                </Text>
            );
        case 'icon': {
            const IconComponent = widgetIcon(node.name);
            if (!IconComponent) return null;
            const onPress = pressFor(node.tap, ctx);
            const Container = onPress ? TouchableOpacity : View;
            return (
                <Container key={key} onPress={onPress} activeOpacity={0.7} style={[{ width: node.size, height: node.size, overflow: 'hidden' }, style]}>
                    <IconComponent size={node.size} color={resolveWidgetColor(node.color, tokens, tokens.onSurface)} />
                </Container>
            );
        }
        case 'progress': {
            const height = UiMeasure.PROGRESS_HEIGHT_DP * node.scale;
            const color = resolveWidgetColor(node.color, tokens, tokens.accent);
            const track = resolveWidgetColor(node.trackColor, tokens, `${tokens.muted}40`);
            return (
                <View
                    key={key}
                    accessibilityRole="progressbar"
                    accessibilityValue={{ min: 0, max: 100, now: Math.round(node.value * 100) }}
                    style={[style, { height, minHeight: height, borderRadius: height / 2, backgroundColor: track, overflow: 'hidden' }]}>
                    <View style={{ width: `${node.value * 100}%`, height: '100%', borderRadius: height / 2, backgroundColor: color }} />
                </View>
            );
        }
        case 'button': {
            const IconComponent = node.icon ? widgetIcon(node.icon) : null;
            const color = resolveWidgetColor(node.color, tokens, tokens.onAccent);
            const onPress = pressFor(node.tap, ctx);
            const s = node.scale;
            return (
                <TouchableOpacity
                    key={key}
                    activeOpacity={0.7}
                    disabled={!onPress}
                    onPress={onPress}
                    accessibilityRole="button"
                    accessibilityLabel={node.label ?? node.icon ?? undefined}
                    style={[
                        {
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: UiMeasure.BUTTON_ICON_GAP_DP * s,
                            paddingHorizontal: (node.label ? UiMeasure.BUTTON_PAD_LABEL_DP : UiMeasure.BUTTON_PAD_ICON_DP) * s,
                            paddingVertical: UiMeasure.BUTTON_PAD_V_DP * s,
                            borderRadius: node.radius,
                            backgroundColor: resolveWidgetColor(node.bg, tokens, tokens.accent),
                        },
                        style,
                    ]}>
                    {IconComponent && <IconComponent size={UiMeasure.BUTTON_ICON_DP * s} color={color} />}
                    {node.label && <Text numberOfLines={1} style={{ color, fontSize: UiMeasure.BUTTON_TEXT_SP * s, fontWeight: '500', flexShrink: 1 }}>{node.label}</Text>}
                </TouchableOpacity>
            );
        }
        case 'timer':
            return (
                <TimerText
                    key={key}
                    countDown={node.countDown}
                    at={node.at}
                    running={node.running}
                    pausedMs={node.pausedMs}
                    fontSize={node.size}
                    color={resolveWidgetColor(node.color, tokens, tokens.onSurface)}
                    style={style}
                />
            );
        case 'canvas': {
            // Without a definite length to fill (in a zstack, or a list) the drawing keeps its own size.
            const isRoot = key === 'root';
            const fill = fills(node) && slot.definite && (isRoot || slot.axis !== 'none');
            return (
                <CanvasNode
                    key={key}
                    node={node.source}
                    scale={node.scale}
                    fill={fill}
                    style={isRoot && fill ? { flex: 1 } : style}
                    tokens={tokens}
                    onPress={pressFor(node.tap, ctx)}
                    playKey={ctx.playKey}
                    playOnMount={ctx.playFresh}
                />
            );
        }
        default:
            return unhandledNode(node);
    }
}

function TimerText({ countDown, at, running, pausedMs, fontSize, color, style }: { countDown: boolean; at: number; running: boolean; pausedMs: number; fontSize: number; color?: string; style: ViewStyle }) {
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        if (!running) return;
        setNow(Date.now());
        const interval = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(interval);
    }, [running]);
    const ms = running ? (countDown ? at - now : now - at) : pausedMs;
    return <Text numberOfLines={1} style={[{ fontSize, color, fontVariant: ['tabular-nums'] }, style]}>{formatTimerMs(ms)}</Text>;
}
