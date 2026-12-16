/**
 * Fitting a layout tree to the size it is drawn at: estimate the content's size, multiply every
 * size by one factor when it would not fit (or would look lost), and centre what is left over. The
 * TypeScript half of UiFit.kt (android/app/src/main/java/com/anythingllm/widgets/surface/), which
 * explains the choices; names, constants and rules match it one for one, so that the preview and
 * the home screen agree. Both are tested against
 * android/app/src/test/resources/widgets/fit-cases.json. No React imports.
 */
import {
    UiDefaults,
    UiLayout,
    fills,
    formatTimerMs,
    isStack,
    type UiAxis,
    type UiButton,
    type UiNode,
    type UiStack,
    type UiWeight,
} from './uiTree';

/** An estimated size in dp. */
export interface UiSize { width: number; height: number }

/** A tree ready to draw at one size: scaled, with the root padding and placement that go with it. */
export interface FittedTree {
    root: UiNode;
    /** The root padding after scaling; the root's own `padding` (or the default) times `factor`. */
    rootPadding: number;
    factor: number;
    /** Centre the content block in the widget instead of packing it at the top start. */
    centre: boolean;
    /** Content would not fit even at UiFit.MIN_FACTOR; it is drawn at that factor and may clip. */
    clipped: boolean;
}

/** Advance widths of Roboto in em. The same table as `WIDTHS` in UiFit.kt and CanvasRecorder.kt. */
const WIDTHS: Record<string, number | undefined> = {
    ' ': 0.25, '!': 0.26, '"': 0.32, '#': 0.62, '%': 0.73, '&': 0.62, "'": 0.17, '(': 0.34, ')': 0.34, '*': 0.43,
    '+': 0.57, ',': 0.2, '-': 0.28, '.': 0.26, '/': 0.41, ':': 0.24, ';': 0.21, '<': 0.51, '=': 0.55, '>': 0.51,
    '?': 0.47, '@': 0.9, '[': 0.27, ']': 0.27, '_': 0.45, '|': 0.24, A: 0.65, B: 0.62, C: 0.65, D: 0.66, E: 0.57,
    F: 0.56, G: 0.68, H: 0.71, I: 0.27, J: 0.55, K: 0.63, L: 0.54, M: 0.87, N: 0.71, O: 0.69, P: 0.63, Q: 0.69,
    R: 0.62, S: 0.59, T: 0.6, U: 0.65, V: 0.64, W: 0.89, X: 0.63, Y: 0.6, Z: 0.6, a: 0.54, b: 0.56, c: 0.52, d: 0.56,
    e: 0.53, f: 0.35, g: 0.56, h: 0.55, i: 0.24, j: 0.24, k: 0.51, l: 0.24, m: 0.88, n: 0.55, o: 0.57, p: 0.56,
    q: 0.57, r: 0.34, s: 0.52, t: 0.33, u: 0.55, v: 0.48, w: 0.75, x: 0.5, y: 0.47, z: 0.5,
};

export const UiTextMetrics = {
    LINE_HEIGHT: 1.2,
    FONT_PADDING: 0.15,
    WIDTH_SLACK: 1.05,
    BOLD_WIDTH: 1.06,
    MEDIUM_WIDTH: 1.03,
    MONO_WIDTH: 0.6,
    WIDE_WIDTH: 1,
    EMOJI_WIDTH: 1.2,
    DEFAULT_WIDTH: 0.56,

    /** Width in dp of one line of `text` at `sizeDp` (already in dp, font scale applied). */
    width(text: string, sizeDp: number, weight: UiWeight, mono: boolean): number {
        let em = 0;
        for (let i = 0; i < text.length; i++) {
            const code = text.charCodeAt(i);
            if (code >= 0xd800 && code <= 0xdbff) {
                // A surrogate pair is one glyph: skip its second half.
                em += UiTextMetrics.EMOJI_WIDTH;
                i++;
            } else if (code >= 0x2e80) em += UiTextMetrics.WIDE_WIDTH;
            else if (mono) em += UiTextMetrics.MONO_WIDTH;
            else em += WIDTHS[text[i]] ?? UiTextMetrics.DEFAULT_WIDTH;
        }
        if (!mono) em *= weight === 'bold' ? UiTextMetrics.BOLD_WIDTH : weight === 'medium' ? UiTextMetrics.MEDIUM_WIDTH : 1;
        return em * sizeDp * UiTextMetrics.WIDTH_SLACK;
    },

    /** Height in dp of `lines` lines at `sizeDp`. */
    height: (lines: number, sizeDp: number): number => sizeDp * (UiTextMetrics.LINE_HEIGHT * lines + UiTextMetrics.FONT_PADDING),

    /** Lines `text` takes when wrapped at `wrapDp`: greedy word wrap, breaking words wider than a line. */
    lines(text: string, sizeDp: number, weight: UiWeight, mono: boolean, wrapDp: number): number {
        const space = UiTextMetrics.width(' ', sizeDp, weight, mono);
        let total = 0;
        for (const paragraph of text.split('\n')) {
            let lines = 1;
            let used = 0;
            for (const word of paragraph.split(' ')) {
                if (!word) {
                    used += space;
                    continue;
                }
                const w = UiTextMetrics.width(word, sizeDp, weight, mono);
                if (used > 0 && used + space + w <= wrapDp) {
                    used += space + w;
                    continue;
                }
                if (used > 0) lines++;
                let rest = w;
                while (rest > wrapDp) {
                    lines++;
                    rest -= wrapDp;
                }
                used = rest;
            }
            total += lines;
        }
        return total;
    },
} as const;

const largestOf = (values: number[]): number => values.reduce((a, b) => Math.max(a, b), 0);

/**
 * Estimates the natural size of a tree, following the rules the home screen draws with. Sizes in a
 * tree are dp, text sizes sp; `fontScale` turns sp into dp.
 */
export class UiMeasure {
    /** Main-axis room assumed for a filling canvas or a progress bar in a row: they take what is left. */
    static readonly FILL_MIN_DP = 24;
    static readonly PROGRESS_HEIGHT_DP = 6;
    static readonly BUTTON_PAD_LABEL_DP = 12;
    static readonly BUTTON_PAD_ICON_DP = 8;
    static readonly BUTTON_PAD_V_DP = 8;
    static readonly BUTTON_ICON_DP = 18;
    static readonly BUTTON_ICON_GAP_DP = 6;
    static readonly BUTTON_TEXT_SP = 14;

    /** Lines each text took in the last `root` call, in measuring order. */
    lineCounts: number[] = [];

    constructor(private readonly fontScale: number, private readonly nowMs: number) {}

    /** The whole widget content, root padding included, laid out in `widthDp`. */
    root(node: UiNode, widthDp: number): UiSize {
        this.lineCounts = [];
        const pad = UiFit.rootPadding(node);
        const inner = Math.max(0, widthDp - 2 * pad);
        const content = isStack(node)
            ? this.stackContent(node, inner)
            : node.type === 'canvas' && node.fill
                // A filling root canvas scales into whatever is left.
                ? { width: UiMeasure.FILL_MIN_DP, height: UiMeasure.FILL_MIN_DP }
                : this.measure(node, inner, 'none');
        return { width: content.width + 2 * pad, height: content.height + 2 * pad };
    }

    measure(node: UiNode, availW: number, parent: UiAxis): UiSize {
        switch (node.type) {
            case 'vstack':
            case 'hstack':
            case 'zstack': {
                const pad = node.padding ?? 0;
                const content = this.stackContent(node, Math.max(0, availW - 2 * pad));
                return { width: content.width + 2 * pad, height: content.height + 2 * pad };
            }
            case 'list': {
                // A list scrolls within whatever height it gets; it needs room for one row, not all.
                const rows = node.children.map((child) => this.measure(child, availW, 'column'));
                return { width: largestOf(rows.map((row) => row.width)), height: rows[0]?.height ?? 0 };
            }
            case 'spacer':
                if (node.fill && parent !== 'none') return { width: 0, height: 0 };
                return { width: parent === 'column' ? 0 : node.size, height: parent === 'row' ? 0 : node.size };
            case 'text':
                return this.text(node.value, node.size * this.fontScale, node.weight, node.mono, node.maxLines, availW);
            case 'icon':
                return { width: node.size, height: node.size };
            case 'progress':
                // In a row the bar takes the leftover width; elsewhere it spans its column.
                return { width: parent === 'row' ? UiMeasure.FILL_MIN_DP : 0, height: UiMeasure.PROGRESS_HEIGHT_DP * node.scale };
            case 'button':
                return this.button(node);
            case 'timer': {
                const ms = node.running ? Math.abs(this.nowMs - node.at) : node.pausedMs;
                return this.text(formatTimerMs(ms), node.size * this.fontScale, 'normal', false, 1, Number.MAX_VALUE);
            }
            case 'canvas':
                if (node.fill && parent !== 'none') return { width: UiMeasure.FILL_MIN_DP, height: UiMeasure.FILL_MIN_DP };
                return { width: node.width * node.scale, height: node.height * node.scale };
        }
    }

    private stackContent(node: UiStack, innerW: number): UiSize {
        if (node.type !== 'zstack') return this.linear(node.type === 'vstack', node.children, node.gap, innerW);
        const sizes = node.children.slice(0, UiLayout.MAX_CHILDREN).map((child) => this.measure(child, innerW, 'none'));
        return { width: largestOf(sizes.map((s) => s.width)), height: largestOf(sizes.map((s) => s.height)) };
    }

    /**
     * A row or column. Weighted children share the leftover main axis equally, so the container
     * needs room for each of them at the size of the largest. A row hands its fixed children what is
     * left of its width in order, as LinearLayout does, then splits the rest.
     */
    private linear(vertical: boolean, children: UiNode[], gap: number, innerW: number): UiSize {
        if (children.length === 0) return { width: 0, height: 0 };
        const gaps = gap * (children.length - 1);
        const axis: UiAxis = vertical ? 'column' : 'row';
        const flexible = children.filter((child) => UiLayout.weighted(child, axis));
        const fixed = children.filter((child) => !UiLayout.weighted(child, axis));
        let share = 0;
        if (vertical) {
            let height = gaps;
            let width = 0;
            for (const child of fixed) {
                const s = this.measure(child, innerW, axis);
                height += s.height;
                width = Math.max(width, s.width);
            }
            for (const child of flexible) {
                const s = this.measure(child, innerW, axis);
                share = Math.max(share, s.height);
                width = Math.max(width, s.width);
            }
            return { width, height: height + share * flexible.length };
        }
        let used = 0;
        let height = 0;
        for (const child of fixed) {
            const s = this.measure(child, Math.max(0, innerW - used - gaps), axis);
            used += s.width;
            height = Math.max(height, s.height);
        }
        for (const child of flexible) {
            const s = this.measure(child, Math.max(0, innerW - used - gaps) / flexible.length, axis);
            share = Math.max(share, s.width);
            height = Math.max(height, s.height);
        }
        return { width: used + gaps + share * flexible.length, height };
    }

    private text(value: string, sizeDp: number, weight: UiWeight, mono: boolean, maxLines: number | null, availW: number): UiSize {
        const paragraphs = value.split('\n');
        const natural = largestOf(paragraphs.map((line) => UiTextMetrics.width(line, sizeDp, weight, mono)));
        // No narrower than one em: a squeezed text still shows a character per line.
        const wrap = Math.max(availW, sizeDp);
        const lines = natural <= wrap ? paragraphs.length : UiTextMetrics.lines(value, sizeDp, weight, mono, wrap);
        const shown = maxLines !== null ? Math.min(lines, maxLines) : lines;
        this.lineCounts.push(lines);
        return { width: Math.min(natural, wrap), height: UiTextMetrics.height(shown, sizeDp) };
    }

    private button(node: UiButton): UiSize {
        const s = node.scale;
        const padH = (node.label ? UiMeasure.BUTTON_PAD_LABEL_DP : UiMeasure.BUTTON_PAD_ICON_DP) * s;
        const padV = UiMeasure.BUTTON_PAD_V_DP * s;
        const icon = node.icon ? UiMeasure.BUTTON_ICON_DP * s : 0;
        const spacing = node.icon && node.label ? UiMeasure.BUTTON_ICON_GAP_DP * s : 0;
        const labelSize = UiMeasure.BUTTON_TEXT_SP * s * this.fontScale;
        const labelW = node.label ? UiTextMetrics.width(node.label, labelSize, 'medium', false) : 0;
        const labelH = node.label ? UiTextMetrics.height(1, labelSize) : 0;
        return { width: 2 * padH + icon + spacing + labelW, height: 2 * padV + Math.max(icon, labelH) };
    }
}

const SEARCH_STEPS = 16;

/** The largest factor in [lo, hi] that fits, given that `lo` does; rounded down to a hundredth. */
function largest(lo: number, hi: number, fits: (f: number) => boolean): number {
    let good = lo;
    let bad = hi;
    for (let i = 0; i < SEARCH_STEPS; i++) {
        const mid = (good + bad) / 2;
        if (fits(mid)) good = mid;
        else bad = mid;
    }
    return Math.max(lo, Math.floor(good * 100) / 100);
}

/**
 * A dp size times `f`, kept at 1 or more when it was set, so a thin rule does not vanish. In single
 * precision, as Kotlin multiplies, so that a product ending in .5 rounds to the same whole dp.
 */
function scaled(dp: number, f: number): number {
    return dp <= 0 ? dp : Math.max(1, Math.round(Math.fround(dp * Math.fround(f))));
}

export const UiFit = {
    /** Fit into this share of the widget, for what the estimate gets wrong. */
    MARGIN: 0.94,
    MIN_FACTOR: 0.75,
    GROW_THRESHOLD: 1.15,
    MAX_FACTOR: 1.3,

    rootPadding: (root: UiNode): number => (isStack(root) ? root.padding : null) ?? UiDefaults.ROOT_PADDING,

    /** The tree as the script returned it, for when fitting fails. */
    unscaled: (root: UiNode): FittedTree => ({ root, rootPadding: UiFit.rootPadding(root), factor: 1, centre: false, clipped: false }),

    fit(tree: UiNode, widthDp: number, heightDp: number, fontScale: number, nowMs: number): FittedTree {
        if (!(widthDp > 0 && heightDp > 0 && fontScale > 0)) return UiFit.unscaled(tree);
        const { value, clipped } = UiFit.factor(tree, widthDp, heightDp, fontScale, nowMs);
        return {
            root: value === 1 ? tree : UiFit.scale(tree, value),
            rootPadding: scaled(UiFit.rootPadding(tree), value),
            factor: value,
            // Centred content that overflows clips at both ends; at the start, at least the top shows.
            centre: isStack(tree) && !UiFit.claimsSpace(tree) && !clipped,
            clipped,
        };
    },

    factor(tree: UiNode, widthDp: number, heightDp: number, fontScale: number, nowMs: number): { value: number; clipped: boolean } {
        const measure = new UiMeasure(fontScale, nowMs);
        // Scaling everything by f and laying out in W is the same as laying out unscaled in W / f.
        const fitsAt = (f: number): boolean => {
            const s = measure.root(tree, (widthDp * UiFit.MARGIN) / f);
            return s.width * f <= widthDp * UiFit.MARGIN && s.height * f <= heightDp * UiFit.MARGIN;
        };
        if (fitsAt(1)) {
            if (UiFit.claimsSpace(tree)) return { value: 1, clipped: false };
            const unscaled = measure.lineCounts;
            // A label on one line must stay on one line; see UiFit.kt.
            const grows = (f: number): boolean => fitsAt(f) && !measure.lineCounts.some((n, i) => n > 1 && unscaled[i] === 1);
            if (!grows(UiFit.GROW_THRESHOLD)) return { value: 1, clipped: false };
            if (grows(UiFit.MAX_FACTOR)) return { value: UiFit.MAX_FACTOR, clipped: false };
            return { value: largest(UiFit.GROW_THRESHOLD, UiFit.MAX_FACTOR, grows), clipped: false };
        }
        if (!fitsAt(UiFit.MIN_FACTOR)) return { value: UiFit.MIN_FACTOR, clipped: true };
        return { value: largest(UiFit.MIN_FACTOR, 1, fitsAt), clipped: false };
    },

    /**
     * Whether the script already made the content take the space: a filling root, a root list, a
     * direct child of the root that fills or is a list (or a progress bar in a root row), or a
     * filling canvas at any depth. Those trees are never grown or centred.
     */
    claimsSpace(root: UiNode): boolean {
        if (root.type === 'list') return true;
        if (!isStack(root)) return fills(root);
        return root.fill || UiLayout.hasFillCanvas(root)
            || root.children.some((child) => fills(child) || child.type === 'list' || (root.type === 'hstack' && child.type === 'progress'));
    },

    /** Every size in `node` times `f`. The root padding is not part of the node; see FittedTree.rootPadding. */
    scale(node: UiNode, f: number): UiNode {
        switch (node.type) {
            case 'vstack':
            case 'hstack':
            case 'zstack':
                return {
                    ...node,
                    children: node.children.map((child) => UiFit.scale(child, f)),
                    gap: scaled(node.gap, f),
                    padding: node.padding === null ? null : scaled(node.padding, f),
                    radius: scaled(node.radius, f),
                };
            case 'list':
                return { ...node, children: node.children.map((child) => UiFit.scale(child, f)), gap: scaled(node.gap, f) };
            case 'spacer':
            case 'icon':
                return { ...node, size: scaled(node.size, f) };
            case 'text':
            case 'timer':
                return { ...node, size: node.size * f };
            case 'progress':
            case 'canvas':
                return { ...node, scale: node.scale * f };
            case 'button':
                return { ...node, radius: scaled(node.radius, f), scale: node.scale * f };
        }
    },
};
