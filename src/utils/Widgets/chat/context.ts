import { WIDGET_TOOL_IDS, type WidgetRecord } from '../types';

/**
 * Pure builders for what the model is told in a widget's edit thread. Kept free of React Native and
 * the database so they can be tested on their own. Nothing here may ever print a saved state value
 * or a secret value: the model gets shapes, names and flags only.
 */

/** How deep `describeStateShape` follows nested objects and arrays. */
const SHAPE_MAX_DEPTH = 4;
/** Keys listed per object before the rest are summarised as a count. */
const SHAPE_MAX_KEYS = 20;

export const WEB_SEARCH_TOOL_ID = 'webSearch';
export const WEB_SCRAPING_TOOL_ID = 'webScraping';

/** Tool ids offered for one send. The build tool only until the widget exists; the edit tools after. */
export function widgetThreadToolIds(hasWidget: boolean): string[] {
    const widgetTools = hasWidget
        ? [WIDGET_TOOL_IDS.view, WIDGET_TOOL_IDS.edit, WIDGET_TOOL_IDS.settings]
        : [WIDGET_TOOL_IDS.build];
    return [...widgetTools, WEB_SEARCH_TOOL_ID, WEB_SCRAPING_TOOL_ID];
}

/** The script with 1-based line numbers, right-aligned so the code columns line up. */
export function numberLines(code: string): string {
    const lines = String(code ?? '').replace(/\r\n?/g, '\n').split('\n');
    const width = String(lines.length).length;
    return lines.map((line, index) => `${String(index + 1).padStart(width, ' ')}| ${line}`).join('\n');
}

/** Type name of one value - never the value itself. */
function typeName(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    const type = typeof value;
    if (type === 'number') return Number.isInteger(value) ? 'integer' : 'number';
    return type;
}

function shapeOf(value: unknown, depth: number): string {
    if (Array.isArray(value)) {
        if (value.length === 0) return 'empty array';
        if (depth >= SHAPE_MAX_DEPTH) return 'array';
        const itemShapes = Array.from(new Set(value.map((item) => shapeOf(item, depth + 1))));
        return `array of ${itemShapes.length === 1 ? itemShapes[0] : `(${itemShapes.join(' | ')})`}`;
    }
    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>);
        if (entries.length === 0) return 'empty object';
        if (depth >= SHAPE_MAX_DEPTH) return 'object';
        const listed = entries.slice(0, SHAPE_MAX_KEYS).map(([key, item]) => `${JSON.stringify(key)}: ${shapeOf(item, depth + 1)}`);
        if (entries.length > SHAPE_MAX_KEYS) listed.push(`... ${entries.length - SHAPE_MAX_KEYS} more keys`);
        return `{ ${listed.join(', ')} }`;
    }
    return typeName(value);
}

/**
 * The saved state as one line per top-level key with its value type, eg. `- "score": integer`.
 * Values (and array lengths) are never included: state can hold anything the user typed.
 */
export function describeStateShape(state: Record<string, unknown> | null | undefined): string {
    const entries = state && typeof state === 'object' && !Array.isArray(state) ? Object.entries(state) : [];
    if (entries.length === 0) return '(empty)';
    const lines = entries.slice(0, SHAPE_MAX_KEYS).map(([key, value]) => `- ${JSON.stringify(key)}: ${shapeOf(value, 1)}`);
    if (entries.length > SHAPE_MAX_KEYS) lines.push(`- ... ${entries.length - SHAPE_MAX_KEYS} more keys`);
    return lines.join('\n');
}

/**
 * Facts about the widget as it is right now, rebuilt on every send so the model never works from a
 * stale copy of the script (an edit may have happened in a reply that was stopped and not saved).
 */
export function buildWidgetContextBlock(widget: WidgetRecord | null): string {
    if (!widget) {
        return [
            '## Current widget',
            'No widget exists yet. The first step is to call `build_widget` with a complete script once you know what the user wants. Until it succeeds there is nothing to view or edit.',
        ].join('\n');
    }

    const isDraft = widget.draftCode !== null && widget.draftCode !== undefined;
    const script = isDraft ? (widget.draftCode as string) : widget.code;
    const hosts = widget.hosts.length
        ? widget.hosts.map((host) => `- ${host.host}: ${host.approved ? 'approved' : 'not approved yet'}`).join('\n')
        : '(none)';
    const secrets = widget.secrets.length
        ? widget.secrets
            .map((secret) => `- ${secret.name} ("${secret.label}"), sent only to ${secret.host}: ${secret.isSet ? 'set' : 'not set yet'}`)
            .join('\n')
        : '(none)';

    const lines = [
        '## Current widget',
        `Name: ${widget.name}`,
        `Description: ${widget.description?.trim() || '(none)'}`,
        `Refresh interval: every ${widget.refreshIntervalMins} minutes`,
        `Needs setup by the user: ${widget.needsSetup ? 'yes (a host is not approved or a key is not entered yet)' : 'no'}`,
        `Last error: ${widget.lastError?.trim() || 'none'}`,
        '',
        'Hosts:',
        hosts,
        '',
        'Secrets (values are never shown to you):',
        secrets,
        '',
        'Saved state shape (key: value type; values are never shown to you):',
        describeStateShape(widget.state),
        '',
        isDraft
            ? 'Working script: UNVALIDATED DRAFT. It failed validation; the home screen still runs the last valid version. Fix the draft with more `edit_widget_code` edits.'
            : 'Working script (validated, live on the home screen):',
        'Line numbers are for reference only and are not part of the script; never put them in `old_string`.',
        '```js',
        numberLines(script),
        '```',
    ];
    return lines.join('\n');
}

const ROLE = 'You build and edit one Android home screen widget with the user, inside the AnythingLLM app on their phone. This conversation belongs to that one widget.';

const WORKING_RULES = [
    '## Working rules',
    '- Make changes with `edit_widget_code` using small, targeted replacements. Never resend the whole script.',
    '- If you are not sure of the exact current text, call `view_widget_code` before editing.',
    '- If an edit fails validation, the result is kept as a draft. Fix the draft with further `edit_widget_code` edits until it validates.',
    '- Use `update_widget_settings` when the widget needs a new site (host) or an API key. Then tell the user plainly what they must allow or enter in the widget\'s settings sheet.',
    '- Never ask the user to paste an API key into this chat, and never write a literal key into the script. Always reference keys as `{{secret:NAME}}`.',
    '- Before writing requests to an outside API, use web search to find a suitable public API and web scraping to read its documentation. Do not guess endpoints or response shapes.',
    '- Prefer APIs that need no key.',
    '- When the user asks for something more visual or animated, draw it with a `canvas` node rather than adding more text.',
    '- Keep replies short: say what changed. Do not paste the script back to the user.',
].join('\n');

/**
 * The whole system prompt for one send. Replaces the workspace prompt entirely: no workspace prompt,
 * memories or documents. `authoringGuide` is the script contract written for the model.
 */
export function buildWidgetSystemPrompt(authoringGuide: string, widget: WidgetRecord | null): string {
    return [ROLE, authoringGuide?.trim(), WORKING_RULES, buildWidgetContextBlock(widget)].filter(Boolean).join('\n\n');
}
