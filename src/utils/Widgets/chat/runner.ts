import WorkspaceChat from '@/database/models/WorkspaceChat';
import { type DynamicChatMessage } from '@/screens/WorkspaceChat/ChatHistory';
import AssistantTurn from '@/hooks/useChatHandler/turn';
import getLLM, { type LLMProvider } from '@/utils/AiProviders';
import { type IStreamEvent, type IStreamResponse } from '@/utils/AiProviders/baseOpenAILikeProvider';
import ToolsManager, { type ToolManagerTool } from '@/utils/ToolsManager';
import { isAbortError } from '@/utils/chat/abort';
import ActiveChatTurns from '@/utils/chat/activeTurns';
import ActiveCompactions from '@/utils/chat/compaction/registry';
import { answeredChats, chatsAfterSummary, compactThread, COMPACT_OFFERED_AT, type CompactionOutcome } from '@/utils/chat/compaction';
import { reportedUsage } from '@/utils/chat/contextUsage';
import WorkspaceChatSummary from '@/database/models/WorkspaceChatSummary';
import { activateKeepAwake, deactivateKeepAwake } from '@/utils/keepAwake';
import uiStore from '@/store/UIStore';
import i18n from '@/i18n';
import { WidgetsNative } from '../native';
import { type WidgetSessionState } from '../session';
import { WIDGET_TOOL_IDS, WIDGETS_WORKSPACE_SLUG, type WidgetRecord } from '../types';
import { getWidgetsBlockedReason, type WidgetsBlockedReason } from '../gating';
import Telemetry from '@/utils/Telemetry';
import { WIDGET_AUTHORING_GUIDE } from '../prompt';
import { widgetThreadObject, widgetsWorkspace } from '../thread';
import { buildWidgetSystemPrompt, widgetThreadToolIds } from './context';
import { widgetToolCallLabel } from './labels';

export type { WidgetsBlockedReason };

export type WidgetTurnOutcome = {
    /**
     * `completed`/`failed`: the reply was saved (a failed one with its error text). `stopped`: the user
     * stopped it and nothing was saved. `blocked`/`busy`: nothing was sent.
     */
    status: 'completed' | 'failed' | 'stopped' | 'blocked' | 'busy';
    blocked?: WidgetsBlockedReason;
    /** The widget the thread edits after the turn - set by `build_widget` when the turn created it */
    widgetId: string | null;
    /** Set only when this turn created the widget */
    createdWidgetId: string | null;
    /** A widget tool ran, so the widget may have changed */
    usedWidgetTools: boolean;
    /** Why the turn could not start at all. A reply that failed carries its error in the saved chat instead. */
    error?: string;
};

/**
 * Minimum gap between UI publishes while a reply streams - same reasoning and value as the main
 * chat handler: tokens arrive faster than the markdown can be laid out.
 */
const STREAM_FLUSH_INTERVAL_MS = 60;
/** Answered chats since the last summary before an automatic compaction is worth it. */
const MIN_CHATS_TO_AUTO_COMPACT = 2;

const WIDGET_TOOL_ID_SET = new Set<string>(Object.values(WIDGET_TOOL_IDS));

function log(text: string, ...args: any[]) {
    console.log(`\x1b[36m[WidgetChat]\x1b[0m ${text}`, ...args);
}

/**
 * Thread slug of the widget turn running now. Only one edit-thread turn runs at a time, whichever
 * thread it is in, so two widgets are never being rebuilt and redrawn at once.
 */
let runningThreadSlug: string | null = null;

/** Whether a widget turn is running anywhere, and in which thread. */
export function runningWidgetThread(): string | null {
    return runningThreadSlug;
}

async function providerPreference(): Promise<{ provider: string; config: Record<string, any> }> {
    const preferences = await uiStore.getFromStorage('llmPreference', { provider: 'unknown', config: {} as Record<string, any> });
    return { provider: preferences?.provider ?? 'unknown', config: preferences?.config ?? {} };
}

/**
 * Builds a provider whose system prompt is exactly `systemPrompt` (plus the thread's summary once it
 * has been compacted). The base provider would add the user's memories and full-context documents to
 * any workspace prompt; an edit thread is about one widget and gets neither.
 */
function widgetProvider(preference: { provider: string; config: Record<string, any> }, systemPrompt: string): LLMProvider {
    const provider = getLLM(preference.provider, preference.config);
    provider.attachWorkspaceToProvider(widgetsWorkspace(systemPrompt));
    provider.defaultSystemMessage = (summary: string | null = null) => {
        if (!summary) return systemPrompt;
        return `${systemPrompt}\n\nSummary of the conversation so far (earlier messages are not shown):\n${summary}`;
    };
    return provider;
}

/** The tools for one send. Tools that are not registered or not available are left out, never fatal. */
function resolveToolset(hasWidget: boolean): ToolManagerTool[] {
    const ids = widgetThreadToolIds(hasWidget);
    const tools = ToolsManager.getToolsByIds(ids);
    const missing = ids.filter((id) => !tools.some((tool) => tool.id === id));
    if (missing.length) log(`Tools not available for this turn: ${missing.join(', ')}`);
    return tools;
}

async function loadWidget(widgetId: string | null): Promise<WidgetRecord | null> {
    if (!widgetId) return null;
    try {
        return await WidgetsNative.get(widgetId);
    } catch (error) {
        log('Could not load the widget for the context block', error);
        return null;
    }
}

class TurnStopped extends Error {
    constructor() {
        super('WIDGET_TURN_STOPPED');
        this.name = 'TurnStopped';
    }
}

/**
 * Runs one LLM turn in a widget's edit thread: the same sequence the main chat and scheduled jobs
 * use (`AssistantTurn` fed by `provider.chat`), with a fixed widget system prompt and an explicit
 * tool set, so the user's own tool toggles do not apply.
 *
 * The reply is published through `ActiveChatTurns`, so it keeps streaming and is saved when the edit
 * page is left mid-reply, and an edit page opened again picks it up. It is saved as an ordinary
 * `workspace_chats` row on the thread, which is what the history and compaction read.
 * Never throws.
 */
export async function runWidgetTurn({ threadSlug, widgetId, prompt }: {
    threadSlug: string;
    widgetId: string | null;
    prompt: string;
}): Promise<WidgetTurnOutcome> {
    const outcome: WidgetTurnOutcome = { status: 'busy', widgetId, createdWidgetId: null, usedWidgetTools: false };
    // Handed to the tool loop so the widget tools act on this thread's widget and no other.
    const session: WidgetSessionState = { threadSlug, widgetId };
    const text = prompt.trim();
    if (!threadSlug || !text) return outcome;
    if (runningThreadSlug || ActiveChatTurns.get(threadSlug) || ActiveCompactions.get(threadSlug)) return outcome;
    // Claimed before the first await so two sends fired together cannot both start.
    runningThreadSlug = threadSlug;

    let provider: LLMProvider | null = null;
    let turn: AssistantTurn | null = null;
    let endedWith: DynamicChatMessage | null = null;
    let keepingAwake = false;
    const abortController = new AbortController();
    const { signal } = abortController;

    try {
        const blocked = await getWidgetsBlockedReason();
        if (blocked) return { ...outcome, status: 'blocked', blocked };

        const widget = await loadWidget(widgetId);
        session.widgetId = widget?.id ?? null;
        const toolset = resolveToolset(!!widget);
        const functionToToolId = new Map(toolset.map((tool) => [tool.definition.function.name, tool.id]));
        provider = widgetProvider(await providerPreference(), buildWidgetSystemPrompt(WIDGET_AUTHORING_GUIDE, widget));

        const history = await WorkspaceChat.find(
            [{ field: 'workspace_thread_slug', value: threadSlug }],
            [{ field: 'created_at', direction: 'asc' }],
        );
        const chat = WorkspaceChat.newChatItem({ workspaceThreadSlug: threadSlug, prompt: text }) as DynamicChatMessage;
        const activeTurn = new AssistantTurn(chat);
        turn = activeTurn;

        let flushTimer: ReturnType<typeof setTimeout> | null = null;
        const clearFlushTimer = () => {
            if (flushTimer) clearTimeout(flushTimer);
            flushTimer = null;
        };
        const flush = () => {
            clearFlushTimer();
            if (signal.aborted) return;
            ActiveChatTurns.update(threadSlug, activeTurn.uuid, activeTurn.snapshot());
        };

        const onStream = (event: IStreamEvent, data: IStreamResponse) => {
            let payload: any = data;
            if (event === 'report_tool_call' || event === 'report_tool_call_result') {
                const signature = String((data as any)?.signature ?? '');
                const functionName = signature.split('(')[0].trim();
                const toolId = functionToToolId.get(functionName) ?? null;
                if (event === 'report_tool_call' && toolId && WIDGET_TOOL_ID_SET.has(toolId)) outcome.usedWidgetTools = true;
                const label = widgetToolCallLabel(signature, toolId, (key, options) => i18n.t(key, options) as string);
                // A copy: the tool loop keeps using its own object's signature for the model.
                if (label) payload = { ...(data as object), signature: label };
            }
            const { changed, immediate } = activeTurn.applyEvent(event, payload);
            if (!changed) return;
            if (immediate) flush();
            else if (!flushTimer) flushTimer = setTimeout(flush, STREAM_FLUSH_INTERVAL_MS);
        };

        ActiveChatTurns.begin({
            uuid: activeTurn.uuid,
            workspaceSlug: WIDGETS_WORKSPACE_SLUG,
            threadSlug,
            chat: activeTurn.snapshot(),
            provider,
            awaitingApproval: false,
            abort: () => abortController.abort(),
        });
        try {
            activateKeepAwake();
            keepingAwake = true;
        } catch { /* the reply still runs; the screen may just sleep */ }

        provider.attachAbortSignal(signal);
        log(`Turn in ${threadSlug} (${widget ? `widget ${widget.id}` : 'no widget yet'}) tools: ${toolset.map((tool) => tool.id).join(', ') || 'none'}`);
        let callerError: unknown = null;
        try {
            await Promise.race([
                provider.chat({
                    messages: [...history, chat],
                    streaming: true,
                    onStream,
                    toolset,
                    // The user is watching this thread, so this is not an unattended turn: `build_widget`
                    // refuses unattended runs. None of the thread's tools ask for approval here anyway
                    // (`build_widget` only asks outside an edit thread).
                    autoApproveTools: false,
                    toolContext: { widgetSession: session },
                }),
                // Tools holding native or network work do not all observe the signal - stop waiting
                // on the provider the moment the user stops the reply.
                new Promise<never>((_, reject) => {
                    signal.addEventListener('abort', () => reject(new TurnStopped()), { once: true });
                }),
            ]);
        } catch (error) {
            callerError = error;
        }
        clearFlushTimer();

        if (signal.aborted || isAbortError(callerError) || callerError instanceof TurnStopped) {
            log(`Turn in ${threadSlug} stopped by the user - nothing saved`);
            outcome.status = 'stopped';
            return outcome;
        }
        if (callerError) {
            log('Turn failed', callerError);
            activeTurn.fail((callerError as Error)?.message || i18n.t('chat.errors.processing'));
        }
        endedWith = activeTurn.finalize();
        // Published before the write so the row never flickers back to its streaming state.
        ActiveChatTurns.update(threadSlug, activeTurn.uuid, endedWith);
        await WorkspaceChat.create(endedWith).catch((error) => log('Could not save the reply', error));
        outcome.status = endedWith.type === 'error' || endedWith.response?.error ? 'failed' : 'completed';
        return outcome;
    } catch (error) {
        if (signal.aborted) {
            outcome.status = 'stopped';
            return outcome;
        }
        log('Turn could not run', error);
        if (!turn) return { ...outcome, status: 'failed', error: (error as Error)?.message || i18n.t('chat.errors.processing') };
        // Save the failure like any other reply so the user's message is not lost with it.
        turn.fail((error as Error)?.message || i18n.t('chat.errors.processing'));
        endedWith = turn.finalize();
        await WorkspaceChat.create(endedWith).catch((saveError) => log('Could not save the failed reply', saveError));
        outcome.status = 'failed';
        return outcome;
    } finally {
        if (session.widgetId && session.widgetId !== widgetId) {
            outcome.createdWidgetId = session.widgetId;
            outcome.widgetId = session.widgetId;
        }
        if (turn) ActiveChatTurns.end(threadSlug, turn.uuid, endedWith);
        // Only a turn that started: a blocked or busy send never reached the model.
        if (turn) {
            Telemetry.logEvent(Telemetry.CUSTOM_EVENTS.ACTIONS.WIDGET_CHAT_SENT, {
                status: outcome.status,
                usedWidgetTools: outcome.usedWidgetTools,
                llmProvider: provider?.name ?? 'unknown',
            });
        }
        provider?.attachAbortSignal(null);
        if (keepingAwake) {
            try { deactivateKeepAwake(); } catch { /* see activateKeepAwake above */ }
        }
        runningThreadSlug = null;
        if (provider && endedWith && outcome.status === 'completed') {
            maybeAutoCompact(threadSlug, provider, endedWith).catch((error) => log('Automatic compaction failed', error));
        }
    }
}

/**
 * Edit threads are long-running, and there is no context window sheet on the edit page to offer a
 * summary from, so the thread is summarized on its own once a reply shows the window is nearly full
 * (the same threshold at which the main chat offers it). Only worth it when there are chats since
 * the last summary to fold in - the script itself sits in the system prompt and cannot be summarized.
 */
async function maybeAutoCompact(threadSlug: string, provider: LLMProvider, lastChat: DynamicChatMessage): Promise<void> {
    const { contextTokens } = reportedUsage(lastChat as any);
    if (contextTokens <= 0) return;
    const window = await provider.contextWindow().catch(() => null);
    if (!window || contextTokens / window < COMPACT_OFFERED_AT) return;

    const previous = await WorkspaceChatSummary.latest(threadSlug);
    const chats = await WorkspaceChat.find([{ field: 'workspace_thread_slug', value: threadSlug }], [{ field: 'created_at', direction: 'asc' }]);
    if (answeredChats(chatsAfterSummary(chats, previous)).length < MIN_CHATS_TO_AUTO_COMPACT) return;

    log(`Context window ${Math.round((contextTokens / window) * 100)}% full - summarizing ${threadSlug}`);
    const result = await compactThread({ workspace: widgetsWorkspace(''), thread: widgetThreadObject(threadSlug), provider });
    log(`Automatic compaction of ${threadSlug}: ${result.status}`);
}

/**
 * Summarizes the thread now (/compact, or the Summarize button under a reply that ran out of room).
 * Returns `busy` while a reply runs, and the blocked reason as a failure when no usable provider is set.
 */
export async function compactWidgetThread(threadSlug: string): Promise<CompactionOutcome | { status: 'blocked'; blocked: WidgetsBlockedReason }> {
    const blocked = await getWidgetsBlockedReason();
    if (blocked) return { status: 'blocked', blocked };
    if (runningThreadSlug === threadSlug) return { status: 'busy', reason: 'replying' };
    let keepingAwake = false;
    try {
        activateKeepAwake();
        keepingAwake = true;
    } catch { /* summarizing still works with the screen off */ }
    try {
        const provider = widgetProvider(await providerPreference(), '');
        return await compactThread({ workspace: widgetsWorkspace(''), thread: widgetThreadObject(threadSlug), provider });
    } finally {
        if (keepingAwake) {
            try { deactivateKeepAwake(); } catch { /* see above */ }
        }
    }
}

/** Stops the reply (or summary) running in the thread. Nothing of it is saved. */
export function stopWidgetTurn(threadSlug: string): void {
    if (ActiveChatTurns.get(threadSlug)) return ActiveChatTurns.abort(threadSlug);
    ActiveCompactions.get(threadSlug)?.abort();
}
