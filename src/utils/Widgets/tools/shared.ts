import { getWidgetsBlockedReason } from '@/utils/Widgets/gating';
import { type ToolExecutionContext } from '@/utils/ToolsManager';
import { type WidgetSessionState } from '@/utils/Widgets/session';
import { WidgetsNative } from '@/utils/Widgets/native';
import {
    WIDGET_TOOL_IDS,
    type WidgetRecord,
    type WidgetSecretInput,
    type WidgetSize,
    type WidgetValidationResult,
} from '@/utils/Widgets/types';

export { parseToolArgs, type StreamEmitter } from '@/utils/ToolsManager/tools/createFiles/shared';

/** Tool results go back to the model as JSON. Never put a secret value in one. */
export function toolResult(result: Record<string, unknown>): string {
    return JSON.stringify(result);
}

/** A model-facing reason the widget tools cannot run, or null when they can. */
export async function widgetsBlockedMessage(): Promise<string | null> {
    const reason = await getWidgetsBlockedReason().catch(() => 'unsupported' as const);
    switch (reason) {
        case null: return null;
        case 'unsupported': return 'Home screen widgets need Android 14 or newer, so they are not available on this device. Tell the user.';
        case 'no_provider': return 'Widgets need an LLM provider to be set up. Tell the user to choose a cloud or self-hosted provider in settings.';
        case 'on_device_provider': return 'Widgets cannot be built with the on-device model. Tell the user to switch to a cloud or self-hosted provider in settings.';
    }
}

/**
 * The last failed validation of each widget's draft, kept so `view_widget_code` can repeat it.
 * Memory only: after a restart the draft is still flagged as unvalidated, just without the message.
 */
const lastDraftErrors = new Map<string, WidgetValidationResult>();
export const DraftErrors = {
    get: (widgetId: string) => lastDraftErrors.get(widgetId) ?? null,
    set: (widgetId: string, result: WidgetValidationResult) => { lastDraftErrors.set(widgetId, result); },
    clear: (widgetId: string) => { lastDraftErrors.delete(widgetId); },
};

/** The widget the current edit thread belongs to, or a model-facing error string. */
export async function sessionWidget(context: ToolExecutionContext = {}): Promise<{ session: WidgetSessionState; widget: WidgetRecord } | string> {
    const session = context.widgetSession;
    if (!session?.widgetId) return toolResult({ ok: false, error: `There is no widget yet. Call ${WIDGET_TOOL_IDS.build} with the full script first.` });
    const widget = await WidgetsNative.get(session.widgetId);
    if (!widget) return toolResult({ ok: false, error: 'This widget was deleted. Tell the user; nothing can be changed.' });
    return { session, widget };
}

/** Accepts "api.example.com" as well as the "https://api.example.com/v1" models sometimes send. */
export function toHost(value: unknown): string {
    return String(value ?? '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0];
}

export function parseHosts(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    return [...new Set(value.map(toHost).filter(Boolean))];
}

export function parseSecrets(value: unknown): WidgetSecretInput[] | undefined {
    if (!Array.isArray(value)) return undefined;
    return value
        .filter((item) => item && typeof item === 'object')
        .map((item: any) => ({ name: String(item.name ?? '').trim(), label: String(item.label ?? '').trim(), host: toHost(item.host) }));
}

export function parseSize(value: unknown): WidgetSize | undefined {
    return value === 'small' || value === 'medium' || value === 'large' ? value : undefined;
}

export function parseRefresh(value: unknown): number | undefined {
    const mins = Number(value);
    return Number.isFinite(mins) && mins > 0 ? Math.round(mins) : undefined;
}

/** What the user still has to do in the app before the widget can show live data. */
export function setupItems(widget: WidgetRecord): string[] {
    return [
        ...widget.hosts.filter((host) => !host.approved).map((host) => `Approve network access to ${host.host}`),
        ...widget.secrets.filter((secret) => !secret.isSet).map((secret) => `Enter ${secret.label || secret.name} (${secret.name}, sent only to ${secret.host})`),
    ];
}

/** The fields of a failed validation the model needs to find and fix the problem. */
export function validationFailure(result: WidgetValidationResult): Record<string, unknown> {
    return {
        phase: result.phase,
        size: result.size,
        error: result.error ?? 'Validation failed.',
        line: result.line,
        column: result.column,
        warnings: result.warnings ?? [],
    };
}

export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? 'unknown error');
}
