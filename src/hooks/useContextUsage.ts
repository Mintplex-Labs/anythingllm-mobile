import { useCallback, useEffect, useRef, useState } from 'react';
import { InteractionManager } from 'react-native';
import type { WorkspaceType } from '@/database/models/Workspace';
import type { WorkspaceThreadType } from '@/database/models/WorkspaceThread';
import type { LLMProvider } from '@/utils/AiProviders';
import Document from '@/database/models/Document';
import WorkspaceChat from '@/database/models/WorkspaceChat';
import WorkspaceChatSummary, { type ChatSummaryType } from '@/database/models/WorkspaceChatSummary';
import { estimateContextUsage, type ContextUsage } from '@/utils/chat/contextUsage';
import ActiveChatTurns from '@/utils/chat/activeTurns';
import { contextUsageRatio } from '@/components/ContextWindow/ContextUsageRing';
import { CHAT_HANDLER_EVENTS } from '@/hooks/useChatHandler';
import useLlmPreference from '@/hooks/useLLMPreference';
import useTableChanges, { changesInclude } from '@/hooks/useTableChanges';
import uiStore from '@/store/UIStore';

/** Changes that come in bursts (a reply saved, then its thread updated) are folded into one estimate. */
const REFRESH_DEBOUNCE_MS = 250;

export type ContextUsageState = {
    /** Estimated usage of the context window, null until estimated or when it cannot be */
    usage: ContextUsage | null;
    /** Context window of the model, null when unknown */
    contextWindow: number | null;
    /** How full the window is, 0 to 1 - 0 when the usage or the window is unknown */
    ratio: number;
    /** Whether the window of the model is known, so the ratio means something */
    known: boolean;
    /** Newest summary of the thread, null when it was never compacted */
    latestSummary: ChatSummaryType | null;
    /** Estimate again (debounced) */
    refresh: () => void;
};

type Estimate = Pick<ContextUsageState, 'usage' | 'contextWindow' | 'latestSummary'>;
const EMPTY: Estimate = { usage: null, contextWindow: null, latestSummary: null };

/**
 * How much of the model's context window the thread uses. Estimated again when the thread, model or
 * provider changes, when a reply finishes, when the chat is reset, and when the thread's chats,
 * summaries (a compaction saved one) or documents change in the database.
 *
 * Does nothing for a remote workspace or thread: those are answered by the remote server, which does
 * not tell how much of its window they use.
 */
export default function useContextUsage({ workspace, thread, provider }: {
    workspace: WorkspaceType | null | undefined;
    thread: WorkspaceThreadType | null | undefined;
    provider: LLMProvider | null | undefined;
}): ContextUsageState {
    const { llmPreferences } = useLlmPreference();
    const enabled = !!workspace && !!thread && !workspace.isRemote && !thread.isRemote;
    const threadSlug = enabled ? thread!.slug : null;
    const workspaceSlug = enabled ? workspace!.slug : null;
    // The on-device provider is one instance whatever model is loaded, so watch the model as well.
    const modelKey = `${llmPreferences.provider}:${llmPreferences.config?.model ?? ''}:${provider?.model ?? ''}`;

    const [estimate, setEstimate] = useState<Estimate>(EMPTY);
    const inputs = useRef({ workspace, thread, provider });
    inputs.current = { workspace, thread, provider };
    /** Bumped for every estimate started and when the thread changes, so a stale estimate is dropped */
    const runRef = useRef(0);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const taskRef = useRef<{ cancel: () => void } | null>(null);

    const cancelPending = useCallback(() => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = null;
        taskRef.current?.cancel();
        taskRef.current = null;
    }, []);

    const run = useCallback(async () => {
        const { workspace: ws, thread: th, provider: llm } = inputs.current;
        if (!ws || !th) return;
        // Tokenizing competes with a reply streaming into this thread; its end estimates again.
        if (ActiveChatTurns.get(th.slug)) return;
        const id = ++runRef.current;
        const latestSummary = await WorkspaceChatSummary.latest(th.slug);
        const [usage, contextWindow] = await Promise.all([
            estimateContextUsage({ workspace: ws, thread: th, provider: llm ?? null, summary: latestSummary }),
            llm ? llm.contextWindow().catch(() => null) : Promise.resolve(null),
        ]);
        if (id !== runRef.current) return;
        setEstimate({ usage, contextWindow, latestSummary });
    }, []);

    const refresh = useCallback(() => {
        if (!enabled) return;
        cancelPending();
        // After interactions, so it never runs during a navigation or sheet animation.
        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            taskRef.current = InteractionManager.runAfterInteractions(() => {
                taskRef.current = null;
                run().catch((error) => console.error('[useContextUsage] estimate failed', error));
            });
        }, REFRESH_DEBOUNCE_MS);
    }, [enabled, cancelPending, run]);

    // A new thread (or one that turned remote) starts empty, and anything still running for the old one is dropped.
    useEffect(() => {
        runRef.current++;
        setEstimate(EMPTY);
        return cancelPending;
    }, [threadSlug, cancelPending]);

    useEffect(() => {
        refresh();
    }, [refresh, threadSlug, workspaceSlug, provider, modelKey]);

    useEffect(() => {
        if (!enabled) return;
        const subscriptions = [
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.ASSISTANT_RESPONSE_COMPLETE, refresh),
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.RESET_CHAT, refresh),
        ];
        // Estimates are skipped while this thread replies; the reply leaving the registry is the cue to catch up.
        const unwatch = ActiveChatTurns.watch((event) => {
            if (event.type === 'end' && event.turn.threadSlug === threadSlug) refresh();
        });
        return () => {
            subscriptions.forEach((subscription) => subscription.remove());
            unwatch();
        };
    }, [enabled, refresh, threadSlug]);

    useTableChanges([WorkspaceChat.table, WorkspaceChatSummary.table, Document.table], (changes) => {
        if (!enabled) return;
        // Documents shared by the whole workspace count too, so match those on the workspace.
        if (changesInclude(changes, 'workspace_thread_slug', threadSlug)
            || changesInclude(changes, 'thread_slug', threadSlug)
            || changesInclude(changes, 'workspace_slug', workspaceSlug)) refresh();
    });

    if (!enabled) return { ...EMPTY, ratio: 0, known: false, refresh };
    const known = typeof estimate.contextWindow === 'number' && Number.isFinite(estimate.contextWindow) && estimate.contextWindow > 0;
    return {
        ...estimate,
        ratio: contextUsageRatio(estimate.usage?.total, estimate.contextWindow),
        known,
        refresh,
    };
}
