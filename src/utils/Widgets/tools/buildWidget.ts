import { type IWidgetCreatedAction } from '@/database/models/WorkspaceChat';
import { type ToolExecutionContext } from '@/utils/ToolsManager';
import ToolApproval from '@/utils/ToolsManager/toolApproval';
import { WidgetsNative } from '@/utils/Widgets/native';
import { WIDGET_AUTHORING_GUIDE } from '@/utils/Widgets/prompt';
import { WIDGET_CREATED_ACTION, WIDGET_LIMITS, WIDGET_TOOL_IDS } from '@/utils/Widgets/types';
import {
    errorMessage,
    parseHosts,
    parseRefresh,
    parseSecrets,
    parseSize,
    parseToolArgs,
    setupItems,
    toolResult,
    validationFailure,
    widgetsBlockedMessage,
    type StreamEmitter,
} from './shared';
import i18n from '@/i18n';
import Telemetry from '@/utils/Telemetry';

type ThreadModule = typeof import('@/utils/Widgets/thread');

type Args = {
    name?: string;
    code?: string;
    description?: string;
    initial_state?: Record<string, unknown>;
    allowed_hosts?: string[];
    secrets?: { name: string; label: string; host: string }[];
    refresh_interval_mins?: number;
    default_size?: string;
};

/**
 * Creates a home screen widget from a full script. From the main chat it starts a new edit thread
 * for the widget and asks the user to approve first; inside a new widget's own thread the user is
 * already on the edit page, so it saves straight into that thread. A widget that exists is never
 * rebuilt here: further changes go through the edit-thread tools.
 */
const tool = {
    id: WIDGET_TOOL_IDS.build,
    get name() { return i18n.t('widgets.tools.build.name'); },
    get description() { return i18n.t('widgets.tools.build.description'); },
    defaultEnabled: false,
    category: 'default' as const,
    supportsOnDevice: false,
    hiddenFromScheduledJobs: true,
    definition: {
        type: 'function' as const,
        function: {
            name: WIDGET_TOOL_IDS.build,
            description:
                'Create an Android home screen widget from a script you write. Use when the user asks for a widget, a home screen ' +
                'tile or a glanceable display (a counter, tracker, timer, scoreboard, price, weather, status...). The script is ' +
                'dry-run before saving; if the result has ok: false, fix the reported problem and call again. Do not show the code ' +
                'to the user unless they ask.\n\n' + WIDGET_AUTHORING_GUIDE,
            parameters: {
                type: 'object' as const,
                properties: {
                    name: { type: 'string', description: `Short widget name, at most ${WIDGET_LIMITS.nameLength} characters.` },
                    code: { type: 'string', description: 'The complete widget script: render(ctx), and optionally load(ctx) and onAction(ctx, action).' },
                    description: { type: 'string', description: `One sentence on what it shows, at most ${WIDGET_LIMITS.descriptionLength} characters.` },
                    initial_state: { type: 'object', description: 'Starting value of ctx.state. Defaults to {}.' },
                    allowed_hosts: {
                        type: 'array',
                        items: { type: 'string' },
                        description: `Hostnames load() may call, eg: "api.example.com" (max ${WIDGET_LIMITS.hostsPerWidget}). The user approves each in the app.`,
                    },
                    secrets: {
                        type: 'array',
                        description: `API keys the script needs (max ${WIDGET_LIMITS.secretsPerWidget}). The user enters each value in the app.`,
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string', description: 'Uppercase identifier used as {{secret:NAME}}, eg: "WEATHER_KEY".' },
                                label: { type: 'string', description: 'What the user sees next to the input, eg: "OpenWeather API key".' },
                                host: { type: 'string', description: 'The one host this key may be sent to. Must be in allowed_hosts.' },
                            },
                            required: ['name', 'label', 'host'],
                        },
                    },
                    refresh_interval_mins: {
                        type: 'number',
                        description: `How often load() runs in the background, minimum ${WIDGET_LIMITS.minRefreshMins}. Defaults to ${WIDGET_LIMITS.defaultRefreshMins}. Leave unset for widgets with no load().`,
                    },
                    default_size: { type: 'string', enum: ['small', 'medium', 'large'], description: 'The size the widget is designed for first. Defaults to small.' },
                },
                required: ['name', 'code'] as const,
            },
        },
    },
    config: {},
    execute: async (args: unknown, streamEmitter: StreamEmitter, context: ToolExecutionContext = {}): Promise<string> => {
        let createdThreadSlug: string | null = null;
        try {
            const blocked = await widgetsBlockedMessage();
            if (blocked) return toolResult({ ok: false, error: blocked });
            if (context.autoApproveTools) return toolResult({ ok: false, error: 'Widgets cannot be created from an unattended run. Ask the user to do this from a chat.' });

            const parsed = parseToolArgs<Args>(args, {});
            const name = String(parsed.name ?? '').trim();
            const code = String(parsed.code ?? '');
            const description = String(parsed.description ?? '').trim() || undefined;
            if (!name) return toolResult({ ok: false, saved: false, error: 'name is required.' });
            if (!code.trim()) return toolResult({ ok: false, saved: false, error: 'code is required: the complete widget script.' });

            const session = context.widgetSession;
            if (session?.widgetId) {
                return toolResult({ ok: false, saved: false, error: `This thread's widget already exists. Use ${WIDGET_TOOL_IDS.view} and ${WIDGET_TOOL_IDS.edit} to change its code, or ${WIDGET_TOOL_IDS.settings} for its name, hosts, keys and refresh interval.` });
            }

            const initialState = parsed.initial_state && typeof parsed.initial_state === 'object' && !Array.isArray(parsed.initial_state) ? parsed.initial_state : undefined;
            const allowedHosts = parseHosts(parsed.allowed_hosts);
            const secrets = parseSecrets(parsed.secrets);

            streamEmitter('report_status', i18n.t('widgets.tools.build.status_checking', { name }));
            const validation = await WidgetsNative.validate({ code, initialState, allowedHosts, secrets });
            if (!validation.ok) {
                return toolResult({ ok: false, saved: false, ...validationFailure(validation), note: 'Nothing was saved. Fix the problem and call build_widget again with the full script.' });
            }

            if (!session) {
                streamEmitter('report_status', i18n.t('widgets.tools.build.status_asking', { name }));
                const approval = await ToolApproval.request({
                    skillName: WIDGET_TOOL_IDS.build,
                    description: allowedHosts?.length
                        ? i18n.t('widgets.tools.build.approval_hosts', { name, hosts: allowedHosts.join(', ') })
                        : i18n.t('widgets.tools.build.approval', { name }),
                    payload: { name, ...(description ? { description } : {}), ...(allowedHosts?.length ? { hosts: allowedHosts } : {}), ...(secrets?.length ? { keys: secrets.map((secret) => secret.label || secret.name) } : {}) },
                    streamEmitter,
                    signal: context.signal,
                });
                if (!approval.approved) {
                    streamEmitter('report_status', i18n.t('widgets.tools.build.status_not_approved'));
                    return toolResult({ ok: false, saved: false, error: `${approval.message} The widget was not created.` });
                }
            }

            let threadSlug: string;
            if (session) {
                threadSlug = session.threadSlug;
            } else {
                // Lazy: the thread helpers reach into the chat layer, which imports ToolsManager.
                const { createWidgetThread } = require('@/utils/Widgets/thread') as ThreadModule;
                threadSlug = createdThreadSlug = await createWidgetThread(name);
            }

            const widget = await WidgetsNative.create({
                name,
                description,
                code,
                initialState,
                allowedHosts,
                secrets,
                refreshIntervalMins: parseRefresh(parsed.refresh_interval_mins),
                defaultSize: parseSize(parsed.default_size),
                threadSlug,
            });
            createdThreadSlug = null;
            Telemetry.logEvent(Telemetry.CUSTOM_EVENTS.ACTIONS.WIDGET_CREATED, { source: session ? 'editor' : 'chat', usesApi: widget.hosts.length > 0 });

            if (session) {
                session.widgetId = widget.id;
            } else {
                const action: IWidgetCreatedAction = {
                    type: WIDGET_CREATED_ACTION,
                    action: { widgetId: widget.id, name: widget.name, description: widget.description },
                };
                streamEmitter('report_action', action);
            }
            streamEmitter('report_status', i18n.t('widgets.tools.build.status_created', { name: widget.name }));

            const needsSetup = setupItems(widget);
            return toolResult({
                ok: true,
                widget_id: widget.id,
                needs_setup: needsSetup,
                warnings: validation.warnings ?? [],
                note: (session
                    ? 'The widget is saved and its preview is on screen.'
                    : 'The user sees a card in the chat that opens the widget, where they can preview it and add it to their home screen.') +
                    (needsSetup.length ? ' Tell the user briefly what it shows and what they need to set up in the app (needs_setup).' : ' Tell the user briefly what it shows.') +
                    ' Do not paste the code.',
            });
        } catch (error) {
            console.error('[build_widget] failed', error);
            if (createdThreadSlug) {
                const { deleteWidgetThread } = require('@/utils/Widgets/thread') as ThreadModule;
                await deleteWidgetThread(createdThreadSlug).catch((cleanupError) => console.error('[build_widget] could not delete the unused thread', cleanupError));
            }
            return toolResult({ ok: false, saved: false, error: `The widget could not be saved: ${errorMessage(error)}` });
        }
    },
};

export default tool;
