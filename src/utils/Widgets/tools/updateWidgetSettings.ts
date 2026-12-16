import { WidgetsNative } from '@/utils/Widgets/native';
import { WIDGET_LIMITS, WIDGET_TOOL_IDS, type UpdateWidgetInput } from '@/utils/Widgets/types';
import {
    errorMessage,
    parseHosts,
    parseRefresh,
    parseSecrets,
    parseToolArgs,
    sessionWidget,
    setupItems,
    toolResult,
    widgetsBlockedMessage,
    type StreamEmitter,
} from './shared';
import { type ToolExecutionContext } from '@/utils/ToolsManager';
import i18n from '@/i18n';

type Args = {
    name?: string;
    description?: string | null;
    allowed_hosts?: string[];
    secrets?: { name: string; label: string; host: string }[];
    refresh_interval_mins?: number;
};

/** Changes a widget's name, description, network hosts, API keys or refresh interval. */
const tool = {
    id: WIDGET_TOOL_IDS.settings,
    get name() { return i18n.t('widgets.tools.settings.name'); },
    get description() { return i18n.t('widgets.tools.settings.description'); },
    defaultEnabled: false,
    category: 'default' as const,
    supportsOnDevice: false,
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function' as const,
        function: {
            name: WIDGET_TOOL_IDS.settings,
            description:
                'Change the widget\'s name, description, allowed hosts, API keys or refresh interval. Pass only what changes. ' +
                'allowed_hosts and secrets replace the whole list: include the ones to keep (approved hosts stay approved, kept keys keep their value). ' +
                'Add a host or key here before code that uses it, then tell the user what they need to approve or enter (needs_setup).',
            parameters: {
                type: 'object' as const,
                properties: {
                    name: { type: 'string', description: `At most ${WIDGET_LIMITS.nameLength} characters.` },
                    description: { type: 'string', description: `At most ${WIDGET_LIMITS.descriptionLength} characters. Empty string clears it.` },
                    allowed_hosts: { type: 'array', items: { type: 'string' }, description: `Full list of hostnames load() may call (max ${WIDGET_LIMITS.hostsPerWidget}).` },
                    secrets: {
                        type: 'array',
                        description: `Full list of API keys (max ${WIDGET_LIMITS.secretsPerWidget}). Each host must be in the widget's hosts.`,
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string', description: 'Uppercase identifier used as {{secret:NAME}}.' },
                                label: { type: 'string', description: 'What the user sees next to the input.' },
                                host: { type: 'string', description: 'The one host this key may be sent to.' },
                            },
                            required: ['name', 'label', 'host'],
                        },
                    },
                    refresh_interval_mins: { type: 'number', description: `Minutes between background refreshes, minimum ${WIDGET_LIMITS.minRefreshMins}.` },
                },
                required: [] as const,
            },
        },
    },
    config: {},
    execute: async (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> => {
        try {
            const blocked = await widgetsBlockedMessage();
            if (blocked) return toolResult({ ok: false, error: blocked });
            const found = await sessionWidget(context);
            if (typeof found === 'string') return found;
            const { widget } = found;

            const parsed = parseToolArgs<Args>(args, {});
            const patch: UpdateWidgetInput = {};
            if (typeof parsed.name === 'string' && parsed.name.trim()) patch.name = parsed.name.trim();
            if (parsed.description !== undefined) patch.description = String(parsed.description ?? '').trim() || null;
            const hosts = parseHosts(parsed.allowed_hosts);
            if (hosts) patch.allowedHosts = hosts;
            const secrets = parseSecrets(parsed.secrets);
            if (secrets) patch.secrets = secrets;
            const refresh = parseRefresh(parsed.refresh_interval_mins);
            if (refresh !== undefined) patch.refreshIntervalMins = refresh;

            const changed = Object.keys(patch);
            if (changed.length === 0) return toolResult({ ok: false, error: 'Nothing to change. Pass at least one of name, description, allowed_hosts, secrets, refresh_interval_mins.' });

            const updated = await WidgetsNative.update(widget.id, patch);
            streamEmitter('report_status', i18n.t('widgets.tools.settings.status_updated', { name: updated.name }));
            const needsSetup = setupItems(updated);
            return toolResult({
                ok: true,
                updated: changed,
                needs_setup: needsSetup,
                note: needsSetup.length
                    ? 'Tell the user what they need to do in the widget\'s setup section (needs_setup). Requests to unapproved hosts or with missing keys fail until then.'
                    : 'Nothing else is needed from the user.',
            });
        } catch (error) {
            console.error('[update_widget_settings] failed', error);
            return toolResult({ ok: false, error: `The settings could not be saved: ${errorMessage(error)}` });
        }
    },
};

export default tool;
