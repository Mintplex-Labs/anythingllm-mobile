import { WIDGET_TOOL_IDS } from '../types';
import { WEB_SCRAPING_TOOL_ID, WEB_SEARCH_TOOL_ID } from './context';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** `web_search(query: cats, page: 2)` -> `cats`, for the argument named `name`. */
function argumentFrom(signature: string, name: string): string | null {
    const open = signature.indexOf('(');
    if (open === -1 || !signature.endsWith(')')) return null;
    const args = signature.slice(open + 1, -1);
    const marker = `${name}: `;
    const start = args.indexOf(marker);
    if (start === -1) return null;
    const rest = args.slice(start + marker.length);
    // Values are joined with ", " - a value containing one is cut there, which is fine for a label.
    const end = rest.search(/, [a-zA-Z_]+: /);
    const value = (end === -1 ? rest : rest.slice(0, end)).trim();
    return value || null;
}

/**
 * The line a tool call shows in the reply's activity chain. The chain prints a call's signature as
 * is, which for these tools would be `edit_widget_code(edits: [object Object])`, so the edit
 * thread swaps it for a sentence before it reaches the chat row. Returns null for tools it does not
 * know, which keep their signature.
 */
export function widgetToolCallLabel(signature: string, toolId: string | null | undefined, t: Translate): string | null {
    switch (toolId) {
        case WIDGET_TOOL_IDS.build: return t('widgets.chat.tool_labels.build');
        case WIDGET_TOOL_IDS.view: return t('widgets.chat.tool_labels.view');
        case WIDGET_TOOL_IDS.edit: return t('widgets.chat.tool_labels.edit');
        case WIDGET_TOOL_IDS.settings: return t('widgets.chat.tool_labels.settings');
        case WEB_SEARCH_TOOL_ID: {
            const query = argumentFrom(signature, 'query');
            return query ? t('widgets.chat.tool_labels.web_search_query', { query }) : t('widgets.chat.tool_labels.web_search');
        }
        case WEB_SCRAPING_TOOL_ID: {
            const url = argumentFrom(signature, 'url');
            return url ? t('widgets.chat.tool_labels.web_scraping_url', { url }) : t('widgets.chat.tool_labels.web_scraping');
        }
        default: return null;
    }
}
