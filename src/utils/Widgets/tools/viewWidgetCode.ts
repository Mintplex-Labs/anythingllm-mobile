import { WIDGET_TOOL_IDS, type WidgetRecord } from '@/utils/Widgets/types';
import { DraftErrors, errorMessage, parseToolArgs, sessionWidget, toolResult, widgetsBlockedMessage } from './shared';
import { type ToolExecutionContext } from '@/utils/ToolsManager';
import i18n from '@/i18n';

type Args = { start_line?: number; end_line?: number };

/** Hosts and keys as the model needs to see them: names and status, never key values. */
function settingsSummary(widget: WidgetRecord): string {
    const hosts = widget.hosts.length ? widget.hosts.map((host) => `${host.host} (${host.approved ? 'approved' : 'not approved yet'})`).join(', ') : 'none';
    const secrets = widget.secrets.length ? widget.secrets.map((secret) => `${secret.name} for ${secret.host} (${secret.isSet ? 'set' : 'not entered yet'})`).join(', ') : 'none';
    return `Name: ${widget.name}\nHosts: ${hosts}\nSecrets: ${secrets}\nRefresh: every ${widget.refreshIntervalMins} min`;
}

/** Shows the widget's working script with line numbers, so the model can quote exact text for edits. */
const tool = {
    id: WIDGET_TOOL_IDS.view,
    get name() { return i18n.t('widgets.tools.view.name'); },
    get description() { return i18n.t('widgets.tools.view.description'); },
    defaultEnabled: false,
    category: 'default' as const,
    supportsOnDevice: false,
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function' as const,
        function: {
            name: WIDGET_TOOL_IDS.view,
            description:
                'Show the widget\'s current script with 1-based line numbers, plus its hosts, secrets and refresh interval. ' +
                `Call this before ${WIDGET_TOOL_IDS.edit} so old_string matches the script exactly. The line numbers are not part of the code.`,
            parameters: {
                type: 'object' as const,
                properties: {
                    start_line: { type: 'number', description: 'First line to show. Defaults to 1.' },
                    end_line: { type: 'number', description: 'Last line to show. Defaults to the end.' },
                },
                required: [] as const,
            },
        },
    },
    config: {},
    execute: async (args: unknown, _streamEmitter: unknown, context: ToolExecutionContext = {}): Promise<string> => {
        try {
            const blocked = await widgetsBlockedMessage();
            if (blocked) return toolResult({ ok: false, error: blocked });
            const found = await sessionWidget(context);
            if (typeof found === 'string') return found;
            const { widget } = found;

            const parsed = parseToolArgs<Args>(args, {});
            const isDraft = widget.draftCode !== null && widget.draftCode !== undefined;
            const lines = (widget.draftCode ?? widget.code).split('\n');
            const start = Math.max(1, Math.floor(Number(parsed.start_line) || 1));
            const end = Math.min(lines.length, Math.floor(Number(parsed.end_line) || lines.length));
            const width = String(lines.length).length;
            const numbered = lines
                .slice(start - 1, end)
                .map((line, index) => `${String(start + index).padStart(width, ' ')}| ${line}`)
                .join('\n');

            const header: string[] = [settingsSummary(widget)];
            if (isDraft) {
                header.push('This is an unvalidated draft: it failed validation, so the home screen still runs the last valid version. Keep editing until it validates.');
                const lastError = DraftErrors.get(widget.id);
                if (lastError?.error) {
                    const where = [lastError.phase && `phase ${lastError.phase}`, lastError.size && `size ${lastError.size}`, lastError.line && `line ${lastError.line}${lastError.column ? `:${lastError.column}` : ''}`].filter(Boolean).join(', ');
                    header.push(`Last validation error${where ? ` (${where})` : ''}: ${lastError.error}`);
                }
            } else {
                header.push('This is the live script.');
            }
            if (widget.lastError) header.push(`Last error on the home screen: ${widget.lastError}`);
            header.push(start > end ? `The script has ${lines.length} lines; nothing in that range.` : `Lines ${start}-${end} of ${lines.length}:`);
            return `${header.join('\n')}\n${numbered}`;
        } catch (error) {
            console.error('[view_widget_code] failed', error);
            return toolResult({ ok: false, error: `Could not read the widget: ${errorMessage(error)}` });
        }
    },
};

export default tool;
