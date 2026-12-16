/**
 * The layout tree as the renderer reads it: defaults filled in, sizes rounded and clamped, nodes
 * that cannot be drawn dropped. The TypeScript half of UiTree.kt
 * (android/app/src/main/java/com/anythingllm/widgets/surface/), which the home screen uses; names
 * and rules match it one for one, so change both together. No React imports.
 */
import { WIDGET_ICON_NAMES, WIDGET_LIMITS, type WidgetCanvasNode, type WidgetIconName, type WidgetNode } from '@/utils/Widgets/types';

export type UiAlign = 'start' | 'center' | 'end';
/** Which way the parent lays out a node, for the choices that depend on it. */
export type UiAxis = 'row' | 'column' | 'none';

/** A tap: open `url`, or run the script's onAction. */
export interface UiTap { url: string | null; actionId: string | null; payload: unknown }

export interface UiStack {
    type: 'vstack' | 'hstack' | 'zstack';
    children: UiNode[];
    gap: number;
    align: UiAlign;
    /** Null when the node sets none; the root then gets UiDefaults.ROOT_PADDING. */
    padding: number | null;
    bg: unknown;
    radius: number;
    fill: boolean;
    /** Whether the script set `align`: centring a root stack leaves an explicit choice alone. */
    alignSet: boolean;
    tap: UiTap | null;
    /** Root only: covers the whole widget behind the content, outside the padding and the fit. */
    backdrop: WidgetCanvasNode | null;
}
export interface UiList { type: 'list'; children: UiNode[]; gap: number }
export interface UiSpacer { type: 'spacer'; size: number; fill: boolean }
export interface UiText {
    type: 'text';
    value: string;
    size: number;
    weight: UiWeight;
    mono: boolean;
    color: unknown;
    maxLines: number | null;
    align: UiAlign | null;
    tap: UiTap | null;
}
export type UiWeight = 'normal' | 'medium' | 'bold';
export interface UiIcon { type: 'icon'; name: WidgetIconName; size: number; color: unknown; tap: UiTap | null }
/** `scale` multiplies the bar's fixed thickness; set only by UiFit. */
export interface UiProgress { type: 'progress'; value: number; color: unknown; trackColor: unknown; scale: number }
export interface UiButton {
    type: 'button';
    label: string | null;
    icon: WidgetIconName | null;
    tap: UiTap;
    bg: unknown;
    color: unknown;
    radius: number;
    /** Multiplies the button's built-in padding, icon and label sizes; set only by UiFit. */
    scale: number;
}
export interface UiTimer {
    type: 'timer';
    countDown: boolean;
    at: number;
    running: boolean;
    pausedMs: number;
    size: number;
    color: unknown;
}
export interface UiCanvas {
    type: 'canvas';
    width: number;
    height: number;
    fill: boolean;
    tap: UiTap | null;
    /** Shown at width x height times this; the drawing's own coordinates do not change. */
    scale: number;
    /** The node as the script returned it: the same object at every scale, which is what is rasterised. */
    source: WidgetCanvasNode;
}
export type UiNode = UiStack | UiList | UiSpacer | UiText | UiIcon | UiProgress | UiButton | UiTimer | UiCanvas;

export const UiDefaults = {
    TEXT_SIZE: 14,
    ICON_SIZE: 20,
    BUTTON_RADIUS: 12,
    ROOT_PADDING: 12,
} as const;

const ICONS = new Set<unknown>(WIDGET_ICON_NAMES);

const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const coerceIn = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const dp = (value: unknown): number => coerceIn(Math.trunc(number(value) ?? 0), 0, 1000);
const align = (value: unknown): UiAlign | null => (value === 'start' || value === 'center' || value === 'end' ? value : null);
const textSize = (value: unknown): number => coerceIn(number(value) ?? UiDefaults.TEXT_SIZE, 1, 200);
const filledString = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

const WEB_LINK = /^https?:\/\/[^\s/?#@]+([/?#]\S*)?$/i;

/** What tapping a node does, or null when it is not tappable. Same rules as WidgetLinks in SavedResponses.kt. */
function tap(o: { url?: unknown; actionId?: unknown; payload?: unknown }): UiTap | null {
    const url = filledString(o.url)?.trim();
    if (url && url.length <= 2048 && WEB_LINK.test(url)) return { url, actionId: null, payload: undefined };
    const actionId = filledString(o.actionId);
    return actionId ? { url: null, actionId, payload: o.payload } : null;
}

/** Size of a recorded drawing, or null when it cannot be drawn. */
function canvasSize(o: WidgetCanvasNode): { width: number; height: number } | null {
    const width = number(o.width);
    const height = number(o.height);
    if (width === null || height === null || !Array.isArray(o.frames) || o.frames.length === 0) return null;
    return { width: coerceIn(width, 1, WIDGET_LIMITS.canvasMaxDp), height: coerceIn(height, 1, WIDGET_LIMITS.canvasMaxDp) };
}

/** Only accepts `never`, so a node type without a case in `node` is a compile error. */
function unhandledNode(_node: never): null {
    return null;
}

function children(value: unknown): UiNode[] {
    if (!Array.isArray(value)) return [];
    return value.map(node).filter((child): child is UiNode => child !== null);
}

/** Null for anything that cannot be drawn: trees come from scripts, so the types are only a promise. */
function node(o: WidgetNode): UiNode | null {
    if (!o || typeof o !== 'object') return null;
    switch (o.type) {
        case 'vstack':
        case 'hstack':
        case 'zstack': {
            const padding = number(o.padding);
            return {
                type: o.type,
                children: children(o.children),
                gap: o.type === 'zstack' ? 0 : dp(o.gap),
                align: align(o.align) ?? 'start',
                padding: padding === null ? null : dp(padding),
                bg: o.bg,
                radius: dp(o.radius),
                fill: o.fill === true,
                alignSet: align(o.align) !== null,
                tap: tap(o),
                backdrop: o.backdrop && canvasSize(o.backdrop) ? o.backdrop : null,
            };
        }
        case 'list':
            return { type: 'list', children: children(o.children), gap: dp(o.gap) };
        case 'spacer':
            return { type: 'spacer', size: dp(o.size), fill: o.fill === true };
        case 'text': {
            if (typeof o.value !== 'string' && typeof o.value !== 'number') return null;
            const maxLines = Math.trunc(number(o.maxLines) ?? 0);
            return {
                type: 'text',
                value: String(o.value),
                size: textSize(o.size),
                weight: o.weight === 'bold' || o.weight === 'medium' ? o.weight : 'normal',
                mono: o.mono === true,
                color: o.color,
                maxLines: maxLines > 0 ? maxLines : null,
                align: align(o.align),
                tap: tap(o),
            };
        }
        case 'icon': {
            if (!ICONS.has(o.name)) return null;
            return { type: 'icon', name: o.name, size: coerceIn(Math.trunc(number(o.size) ?? UiDefaults.ICON_SIZE), 1, 400), color: o.color, tap: tap(o) };
        }
        case 'progress':
            return { type: 'progress', value: coerceIn(number(o.value) ?? 0, 0, 1), color: o.color, trackColor: o.trackColor, scale: 1 };
        case 'button': {
            const onTap = tap(o);
            const label = filledString(o.label);
            const icon = o.icon && ICONS.has(o.icon) ? o.icon : null;
            if (!onTap || (!label && !icon)) return null;
            const radius = number(o.radius);
            return {
                type: 'button',
                label,
                icon,
                tap: onTap,
                bg: o.bg,
                color: o.color,
                radius: radius === null ? UiDefaults.BUTTON_RADIUS : Math.max(0, Math.trunc(radius)),
                scale: 1,
            };
        }
        case 'timer': {
            const at = number(o.at);
            if (at === null) return null;
            return {
                type: 'timer',
                countDown: o.mode === 'down',
                at: Math.trunc(at),
                running: o.running === true,
                pausedMs: Math.trunc(number(o.pausedMs) ?? 0),
                size: textSize(o.size),
                color: o.color,
            };
        }
        case 'canvas': {
            const size = canvasSize(o);
            return size && { type: 'canvas', ...size, fill: o.fill === true, tap: tap(o), scale: 1, source: o };
        }
        default:
            return unhandledNode(o);
    }
}

export const UiTree = {
    /** Null when the root itself cannot be drawn. */
    parse: (tree: WidgetNode): UiNode | null => node(tree),
};

export function isStack(n: UiNode): n is UiStack {
    return n.type === 'vstack' || n.type === 'hstack' || n.type === 'zstack';
}

/** Takes a share of the leftover main-axis space of its parent row or column. */
export function fills(n: UiNode): boolean {
    return 'fill' in n && n.fill;
}

export const UiLayout = {
    /** Glance truncates a Row, Column or Box beyond this many children. */
    MAX_CHILDREN: 10,

    /**
     * Children that take a share of the leftover main axis instead of their own size: `fill`, lists,
     * progress bars in a row, and anything that stretches along the main axis, which would otherwise
     * push every sibling after it out of the widget.
     */
    weighted(n: UiNode, axis: UiAxis): boolean {
        if (axis === 'none') return false;
        if (fills(n) || UiLayout.hasFillCanvas(n)) return true;
        return axis === 'column' ? n.type === 'list' : UiLayout.stretchesWidth(n);
    },

    /** Spans the width of a column it is in: aligned text, a progress bar, a row that `spreads`, or a stack around one. */
    stretchesWidth(n: UiNode): boolean {
        if (n.type === 'progress') return true;
        if (n.type === 'text') return n.align !== null && n.align !== 'start';
        // Aligned text inside a row only shares out the row's own width; it does not widen the row.
        if (n.type === 'hstack') return UiLayout.spreads(n);
        return isStack(n) && n.children.some(UiLayout.stretchesWidth);
    },

    /**
     * A row whose children ask for leftover width (`fill`, a progress bar), or a stack around one.
     * Sized to its content such a row has nothing left over to hand out, and its children bunch up at
     * the start, so it must take the full width.
     */
    spreads(n: UiNode): boolean {
        if (n.type === 'progress') return true;
        return isStack(n) && n.children.some((child) => (n.type === 'hstack' && fills(child)) || UiLayout.spreads(child));
    },

    /** A `fill` canvas somewhere inside. In a zstack `fill` does nothing. */
    hasFillCanvas(n: UiNode): boolean {
        return isStack(n) && n.children.some((child) => (child.type === 'canvas' && child.fill && n.type !== 'zstack') || UiLayout.hasFillCanvas(child));
    },

    /**
     * Whether the home screen splits this column into nested groups, because its children and the gap
     * spacers between them are more than MAX_CHILDREN. Groups span the column's width, so the column
     * does too. Flexbox has no such limit; only that side effect matters here (`mainAxisItems`).
     */
    splitsIntoGroups(n: UiStack): boolean {
        const items = n.gap > 0 && n.children.length > 1 ? n.children.length * 2 - 1 : n.children.length;
        return items > UiLayout.MAX_CHILDREN;
    },
};

/** `m:ss`, or `h:mm:ss` from an hour up. */
export function formatTimerMs(ms: number): string {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const ss = String(seconds).padStart(2, '0');
    return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${ss}` : `${minutes}:${ss}`;
}
