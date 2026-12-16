import { buildWidgetContextBlock, buildWidgetSystemPrompt, describeStateShape, numberLines, widgetThreadToolIds } from '../context';
import { widgetToolCallLabel } from '../labels';
import { WIDGET_TOOL_IDS, type WidgetRecord } from '../../types';

const SECRET_STATE_VALUE = 'my-private-note-4471';

function widget(overrides: Partial<WidgetRecord> = {}): WidgetRecord {
    return {
        id: 'w1',
        name: 'Flight tracker',
        description: 'Shows my next flight',
        code: 'function render(ctx) {\n  return { type: "text", value: "hi" };\n}',
        draftCode: null,
        state: {
            note: SECRET_STATE_VALUE,
            count: 12,
            ratio: 0.5,
            done: true,
            missing: null,
            tags: ['alpha', 'beta'],
            nested: { pin: '9876', items: [{ label: 'zeta' }] },
            empty: [],
        },
        refreshIntervalMins: 30,
        defaultSize: 'medium',
        threadSlug: 't1',
        hosts: [{ host: 'api.example.com', approved: true }, { host: 'other.example.com', approved: false }],
        secrets: [{ name: 'API_KEY', label: 'Example key', host: 'api.example.com', isSet: false }],
        needsSetup: true,
        pinnedCount: 1,
        lastError: 'render failed at line 2',
        lastRefreshedAt: null,
        createdAt: 0,
        updatedAt: 0,
        ...overrides,
    };
}

describe('describeStateShape', () => {
    it('lists keys with value types and never the values', () => {
        const shape = describeStateShape(widget().state);
        expect(shape).toContain('"note": string');
        expect(shape).toContain('"count": integer');
        expect(shape).toContain('"ratio": number');
        expect(shape).toContain('"done": boolean');
        expect(shape).toContain('"missing": null');
        expect(shape).toContain('"tags": array of string');
        expect(shape).toContain('"nested": { "pin": string, "items": array of { "label": string } }');
        expect(shape).toContain('"empty": empty array');
        for (const value of [SECRET_STATE_VALUE, '12', '0.5', 'true', 'alpha', 'beta', '9876', 'zeta']) {
            expect(shape).not.toContain(value);
        }
    });

    it('says when there is no state', () => {
        expect(describeStateShape({})).toBe('(empty)');
        expect(describeStateShape(null)).toBe('(empty)');
    });
});

describe('numberLines', () => {
    it('numbers lines from 1 and aligns them', () => {
        const code = Array.from({ length: 10 }, (_, i) => `line${i + 1}`).join('\n');
        const numbered = numberLines(code).split('\n');
        expect(numbered[0]).toBe(' 1| line1');
        expect(numbered[9]).toBe('10| line10');
    });
});

describe('buildWidgetContextBlock', () => {
    it('describes a new thread with no widget', () => {
        const block = buildWidgetContextBlock(null);
        expect(block).toContain('No widget exists yet');
        expect(block).toContain('build_widget');
    });

    it('describes the widget without state values', () => {
        const block = buildWidgetContextBlock(widget());
        expect(block).toContain('Name: Flight tracker');
        expect(block).toContain('api.example.com: approved');
        expect(block).toContain('other.example.com: not approved yet');
        expect(block).toContain('API_KEY ("Example key"), sent only to api.example.com: not set yet');
        expect(block).toContain('every 30 minutes');
        expect(block).toContain('Last error: render failed at line 2');
        expect(block).toContain('1| function render(ctx) {');
        expect(block).toContain('validated, live');
        expect(block).not.toContain(SECRET_STATE_VALUE);
        expect(block).not.toContain('9876');
    });

    it('uses and flags the draft when there is one', () => {
        const block = buildWidgetContextBlock(widget({ draftCode: 'function render(ctx) { return DRAFT; }' }));
        expect(block).toContain('UNVALIDATED DRAFT');
        expect(block).toContain('return DRAFT;');
        expect(block).not.toContain('value: "hi"');
    });
});

describe('buildWidgetSystemPrompt', () => {
    it('puts the guide and rules before the context block', () => {
        const prompt = buildWidgetSystemPrompt('GUIDE TEXT', widget());
        expect(prompt.indexOf('You build and edit one Android home screen widget')).toBe(0);
        expect(prompt.indexOf('GUIDE TEXT')).toBeLessThan(prompt.indexOf('## Working rules'));
        expect(prompt.indexOf('## Working rules')).toBeLessThan(prompt.indexOf('## Current widget'));
        expect(prompt).toContain('{{secret:NAME}}');
        expect(prompt).not.toContain(SECRET_STATE_VALUE);
    });
});

describe('widgetThreadToolIds', () => {
    it('offers build before the widget exists and the edit tools after', () => {
        expect(widgetThreadToolIds(false)).toEqual([WIDGET_TOOL_IDS.build, 'webSearch', 'webScraping']);
        expect(widgetThreadToolIds(true)).toEqual([WIDGET_TOOL_IDS.view, WIDGET_TOOL_IDS.edit, WIDGET_TOOL_IDS.settings, 'webSearch', 'webScraping']);
    });
});

describe('widgetToolCallLabel', () => {
    const t = (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key);

    it('labels widget tools and web tools', () => {
        expect(widgetToolCallLabel('edit_widget_code(edits: [object Object])', WIDGET_TOOL_IDS.edit, t)).toBe('widgets.chat.tool_labels.edit');
        expect(widgetToolCallLabel('web_search(query: tennis api)', 'webSearch', t)).toBe('widgets.chat.tool_labels.web_search_query {"query":"tennis api"}');
        expect(widgetToolCallLabel('web_scraper(url: https://a.example/docs)', 'webScraping', t)).toBe('widgets.chat.tool_labels.web_scraping_url {"url":"https://a.example/docs"}');
        expect(widgetToolCallLabel('web_search()', 'webSearch', t)).toBe('widgets.chat.tool_labels.web_search');
    });

    it('leaves unknown tools alone', () => {
        expect(widgetToolCallLabel('get_location()', 'getLocation', t)).toBeNull();
    });
});
