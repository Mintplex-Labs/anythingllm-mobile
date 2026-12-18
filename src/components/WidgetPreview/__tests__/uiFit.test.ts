import { WIDGET_SIZE_DP, type WidgetNode } from '@/utils/Widgets/types';
import { UiFit, UiMeasure, UiTextMetrics } from '../uiFit';
import { UiLayout, UiTree, type UiNode, type UiStack } from '../uiTree';

/** Shared with UiFitCasesTest.kt, so a change to one renderer's fitting fails the other's test. */
const FIXTURE = require('../../../../android/app/src/test/resources/widgets/fit-cases.json') as {
    trees: Record<string, WidgetNode>;
    cases: { tree: string; widthDp: number; heightDp: number; fontScale: number; factor: number; rootPadding: number; centre: boolean; clipped: boolean }[];
};
const NOW = 1_700_000_000_000;

const parse = (tree: unknown): UiNode => UiTree.parse(tree as WidgetNode)!;
const fit = (tree: UiNode, width: number, height: number, fontScale = 1) => UiFit.fit(tree, width, height, fontScale, NOW);

describe('fit-cases.json', () => {
    it.each(FIXTURE.cases.map((c) => [`${c.tree} at ${c.widthDp}x${c.heightDp}, font ${c.fontScale}`, c] as const))('%s', (_name, c) => {
        const fitted = fit(parse(FIXTURE.trees[c.tree]), c.widthDp, c.heightDp, c.fontScale);
        expect({ factor: fitted.factor, rootPadding: fitted.rootPadding, centre: fitted.centre, clipped: fitted.clipped })
            .toEqual({ factor: expect.closeTo(c.factor, 3), rootPadding: c.rootPadding, centre: c.centre, clipped: c.clipped });
    });

    it('covers every nominal size', () => {
        for (const { widthDp, heightDp } of Object.values(WIDGET_SIZE_DP)) {
            expect(FIXTURE.cases.some((c) => c.widthDp === widthDp && c.heightDp === heightDp)).toBe(true);
        }
    });
});

describe('UiTree', () => {
    it('truncates and clamps sizes, fills in defaults and drops what cannot be drawn', () => {
        const root = parse({
            type: 'vstack',
            gap: 4.9,
            align: 'sideways',
            children: [
                { type: 'text', value: 7, size: 900 },
                { type: 'icon', name: 'star' },
                { type: 'button', actionId: 'go' },
                { type: 'mystery' },
                null,
                { type: 'spacer', size: -3 },
            ],
        }) as UiStack;
        expect(root).toMatchObject({ gap: 4, align: 'start', alignSet: false, padding: null });
        expect(root.children).toEqual([
            expect.objectContaining({ type: 'text', value: '7', size: 200, maxLines: null }),
            { type: 'spacer', size: 0, fill: false },
        ]);
        expect(UiTree.parse({ type: 'mystery' } as never)).toBeNull();
    });
});

describe('UiFit.scale', () => {
    it('reaches every size and keeps the canvas node it came from', () => {
        const canvas = { type: 'canvas', width: 100, height: 50, frames: [[['fr', 0, 0, 10, 10]]] };
        const tree = parse({
            type: 'vstack', gap: 10, padding: 20, children: [
                { type: 'hstack', gap: 8, padding: 6, radius: 10, children: [
                    { type: 'spacer', size: 20 },
                    { type: 'spacer', size: 1 },
                    { type: 'progress', value: 0.5 },
                    { type: 'button', label: 'Go', actionId: 'go', radius: 12 },
                ] },
                { type: 'timer', mode: 'up', at: 0, running: false, pausedMs: 61000, size: 20 },
                canvas,
            ],
        });
        expect(UiFit.scale(tree, 0.5)).toMatchObject({
            gap: 5, padding: 10, children: [
                { gap: 4, padding: 3, radius: 5, children: [{ size: 10 }, { size: 1 }, { scale: 0.5 }, { scale: 0.5, radius: 6 }] },
                { size: 10 },
                { width: 100, height: 50, scale: 0.5 },
            ],
        });
        const drawn = (UiFit.scale(tree, 0.5) as UiStack).children[2];
        expect(drawn.type === 'canvas' && drawn.source).toBe(canvas);
    });
});

describe('UiMeasure', () => {
    it('wraps text and honours maxLines', () => {
        const value = 'The quick brown fox jumps over the lazy dog again and again';
        const measure = new UiMeasure(1, NOW);
        const oneLine = measure.measure(parse({ type: 'text', value }), 1000, 'column');
        const wrapped = measure.measure(parse({ type: 'text', value }), 120, 'column');
        expect(wrapped.width).toBeLessThanOrEqual(120);
        expect(wrapped.height).toBeGreaterThan(oneLine.height * 3);
        expect(measure.measure(parse({ type: 'text', value, maxLines: 2 }), 120, 'column').height).toBeCloseTo(UiTextMetrics.height(2, 14));
    });

    it('gives weighted children of a row equal shares', () => {
        const column = (size: number) => ({ type: 'vstack', fill: true, children: [{ type: 'canvas', width: size, height: size, frames: [[['fr', 0, 0, 10, 10]]] }] });
        expect(new UiMeasure(1, NOW).measure(parse({ type: 'hstack', children: [column(100), column(20)] }), 400, 'none').width).toBe(200);
    });
});

describe('UiLayout', () => {
    it('shares a row between columns that stretch, without stretching the row', () => {
        const column = { type: 'vstack', children: [{ type: 'text', value: 'Home', align: 'center' }] };
        const row = parse({ type: 'hstack', gap: 8, children: [column, column] }) as UiStack;
        expect(row.children.every((child) => UiLayout.weighted(child, 'row'))).toBe(true);
        expect(UiLayout.stretchesWidth(row)).toBe(false);
        expect(UiFit.claimsSpace(row)).toBe(false);
    });

    it('gives a nested row the full width when its children ask for leftover width', () => {
        const spacer = { type: 'spacer', fill: true };
        const header = { type: 'hstack', children: [{ type: 'text', value: 'Score' }, spacer, { type: 'text', value: 'x' }] };
        const spreads = (json: object) => UiLayout.spreads(parse(json));
        expect(spreads(header)).toBe(true);
        expect(spreads({ type: 'vstack', children: [header] })).toBe(true);
        expect(spreads({ type: 'hstack', children: [{ type: 'vstack', fill: true, children: [] }] })).toBe(true);
        expect(spreads({ type: 'vstack', children: [spacer] })).toBe(false);
        expect(spreads({ type: 'hstack', children: [{ type: 'text', value: 'Score' }] })).toBe(false);
        expect(UiLayout.weighted(parse(header), 'row')).toBe(true);
    });

    it('treats a filling canvas at any depth as claiming the space', () => {
        const tree = (fill: boolean) => parse({
            type: 'vstack',
            children: [{ type: 'hstack', children: [{ type: 'canvas', width: 100, height: 50, fill, frames: [[]] }] }, { type: 'text', value: 'Pace' }],
        });
        expect(fit(tree(true), 370, 400)).toMatchObject({ factor: 1, centre: false });
        expect(fit(tree(false), 370, 400).centre).toBe(true);
    });
});
