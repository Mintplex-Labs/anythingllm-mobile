import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import WorkspaceChat from '@/database/models/WorkspaceChat';
import WorkspaceChatSummary, { type ChatSummaryType } from '@/database/models/WorkspaceChatSummary';
import { type DynamicChatMessage } from '@/screens/WorkspaceChat/ChatHistory';
import { CHAT_HANDLER_EVENTS } from '@/hooks/useChatHandler';
import useActiveChatTurns from '@/hooks/useActiveChatTurns';
import useActiveCompaction from '@/hooks/useActiveCompaction';
import useTableChanges, { changesInclude } from '@/hooks/useTableChanges';
import ActiveChatTurns from '@/utils/chat/activeTurns';
import {
    isCompactCommand,
    isCompactionMarker,
    pendingCompactionMarker,
    withSummaryMarkers,
    type ChatListItem,
    type CompactionOutcome,
} from '@/utils/chat/compaction';
import { showToast } from '@/utils/Notification';
import uiStore from '@/store/UIStore';
import { useWidgetsBlockedReason } from '../gating';
import { WIDGETS_WORKSPACE_SLUG } from '../types';
import { compactWidgetThread, runWidgetTurn, stopWidgetTurn, type WidgetTurnOutcome, type WidgetsBlockedReason } from './runner';

export interface WidgetChatState {
    /** Saved chats plus the reply streaming now, oldest first */
    chats: DynamicChatMessage[];
    /** What the list draws: the chats with a marker where the thread was summarized */
    items: ChatListItem[];
    isLoadingChats: boolean;
    /** A reply is being prepared or streamed, or the thread is being summarized on request */
    isWorking: boolean;
    /** Another widget's thread is replying; only one widget turn runs at a time */
    replyingElsewhere: boolean;
    /** Why nothing can be sent right now, or null */
    blockedReason: WidgetsBlockedReason;
    /** Last problem that kept a message from being sent, or null. Failed replies show in the list instead. */
    error: string | null;
    /** Sends a message. Resolves with what the turn did, or null when nothing was sent. */
    send: (text: string) => Promise<WidgetTurnOutcome | null>;
    /** Stops the reply or summary in progress; nothing of it is saved */
    stop: () => void;
}

/**
 * The chat state of one widget edit thread, kept the way the main chat keeps it (see
 * `useChatHandler`): saved rows from `workspace_chats`, the live reply from `ActiveChatTurns`, and
 * summary markers from `WorkspaceChatSummary`. Sending goes through `runWidgetTurn`.
 */
export default function useWidgetChat({ threadSlug, widgetId }: { threadSlug: string; widgetId: string | null }): WidgetChatState {
    const { t } = useTranslation();
    const blockedReason = useWidgetsBlockedReason();
    const [chatsMap, setChatsMap] = useState<Map<string, DynamicChatMessage>>(new Map());
    const [summaries, setSummaries] = useState<ChatSummaryType[]>([]);
    const [isLoadingChats, setIsLoadingChats] = useState(true);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const activeTurns = useActiveChatTurns();
    const ownTurn = activeTurns.find((turn) => turn.threadSlug === threadSlug) ?? null;
    const replyingElsewhere = activeTurns.some((turn) => turn.workspaceSlug === WIDGETS_WORKSPACE_SLUG && turn.threadSlug !== threadSlug);
    const compaction = useActiveCompaction(threadSlug);
    const isWorking = isSubmitting || !!ownTurn || compaction?.kind === 'manual';

    // The widget the thread edits can change under a running page: the first `build_widget` creates it.
    const widgetIdRef = useRef(widgetId);
    useEffect(() => {
        if (widgetId) widgetIdRef.current = widgetId;
    }, [widgetId]);

    const upsertChat = useCallback((chat: DynamicChatMessage) => {
        setChatsMap((prev) => new Map(prev).set(chat.uuid as string, chat));
    }, []);
    const removeChat = useCallback((uuid: string) => {
        setChatsMap((prev) => {
            if (!prev.has(uuid)) return prev;
            const next = new Map(prev);
            next.delete(uuid);
            return next;
        });
    }, []);

    const summariesRequestRef = useRef(0);
    const loadSummaries = useCallback(async () => {
        if (!threadSlug) return;
        const request = ++summariesRequestRef.current;
        const loaded = await WorkspaceChatSummary.forThread(threadSlug);
        if (request === summariesRequestRef.current) setSummaries(loaded);
    }, [threadSlug]);

    /** uuids of replies taken from the registry - kept across a refetch until they are saved */
    const liveChatUuidsRef = useRef<Set<string>>(new Set());

    const fetchChats = useCallback(async () => {
        if (!threadSlug) return;
        setIsLoadingChats(true);
        try {
            const [chats] = await Promise.all([
                WorkspaceChat.find([{ field: 'workspace_thread_slug', value: threadSlug }], [{ field: 'created_at', direction: 'asc' }]),
                loadSummaries(),
            ]);
            setChatsMap((prev) => {
                const next = new Map<string, DynamicChatMessage>(chats.map((chat) => [chat.uuid, { ...chat, isLoading: false }]));
                for (const uuid of liveChatUuidsRef.current) {
                    const chat = prev.get(uuid);
                    if (chat && !next.has(uuid)) next.set(uuid, chat);
                }
                const live = ActiveChatTurns.get(threadSlug);
                if (live) next.set(live.uuid, live.chat);
                return next;
            });
        } catch (fetchError) {
            console.log('[WidgetChat] Could not load the thread', fetchError);
        } finally {
            setIsLoadingChats(false);
        }
    }, [threadSlug, loadSummaries]);

    useEffect(() => {
        setChatsMap(new Map());
        liveChatUuidsRef.current = new Set();
        fetchChats();
    }, [fetchChats]);

    // The reply for this thread - started here or before the page was reopened - comes from the registry.
    useEffect(() => {
        if (!threadSlug) return;
        const releaseView = ActiveChatTurns.view(threadSlug);
        const live = ActiveChatTurns.get(threadSlug);
        if (live) {
            liveChatUuidsRef.current.add(live.uuid);
            upsertChat(live.chat);
        }
        const unwatch = ActiveChatTurns.watch((event) => {
            if (event.turn.threadSlug !== threadSlug) return;
            liveChatUuidsRef.current.add(event.turn.uuid);
            if (event.type === 'update') return upsertChat(event.turn.chat);
            if (event.chat) upsertChat(event.chat);
            else removeChat(event.turn.uuid);
        });
        return () => {
            unwatch();
            releaseView();
        };
    }, [threadSlug, upsertChat, removeChat]);

    useTableChanges([WorkspaceChatSummary.table], (changes) => {
        if (changesInclude(changes, 'thread_slug', threadSlug)) loadSummaries();
    });

    const announceCompaction = useCallback((outcome: CompactionOutcome | { status: 'blocked' }) => {
        switch (outcome.status) {
            case 'compacted': return showToast(t('compaction.done'));
            case 'nothing': return showToast(outcome.alreadyCompacted ? t('compaction.nothing_new_to_summarize') : t('compaction.nothing_to_summarize'));
            case 'busy': return showToast(outcome.reason === 'compacting' ? t('compaction.already_summarizing') : t('compaction.busy'));
            case 'cancelled': return showToast(t('compaction.stopped'));
            case 'failed': return showToast(outcome.error ? t('compaction.failed_with_error', { error: outcome.error }) : t('compaction.failed'), 'long');
            case 'blocked': return showToast(t('widgets.chat.blocked.provider_title'), 'long');
        }
    }, [t]);

    const compact = useCallback(async () => {
        if (!threadSlug) return;
        announceCompaction(await compactWidgetThread(threadSlug));
    }, [threadSlug, announceCompaction]);

    // The Summarize button under a reply that ran out of room names the thread it means.
    useEffect(() => {
        const isThisThread = (event?: { threadSlug?: string }) => !!threadSlug && event?.threadSlug === threadSlug;
        const subscriptions = [
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.COMPACT_CHAT, (event?: { threadSlug?: string }) => {
                if (isThisThread(event)) compact();
            }),
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.STOP_COMPACTION, (event?: { threadSlug?: string }) => {
                if (isThisThread(event)) stopWidgetTurn(threadSlug);
            }),
        ];
        return () => subscriptions.forEach((subscription) => subscription.remove());
    }, [threadSlug, compact]);

    const send = useCallback(async (text: string): Promise<WidgetTurnOutcome | null> => {
        const prompt = text.trim();
        if (!prompt || !threadSlug) return null;
        setError(null);
        if (isCompactCommand(prompt)) {
            await compact();
            return null;
        }
        if (blockedReason) return null;
        setIsSubmitting(true);
        try {
            const outcome = await runWidgetTurn({ threadSlug, widgetId: widgetIdRef.current, prompt });
            if (outcome.createdWidgetId) widgetIdRef.current = outcome.createdWidgetId;
            if (outcome.status === 'busy') setError(t('widgets.chat.busy'));
            else if (outcome.error) setError(outcome.error);
            if (outcome.status === 'blocked') return null;
            return outcome;
        } finally {
            setIsSubmitting(false);
        }
    }, [threadSlug, blockedReason, compact, t]);

    const stop = useCallback(() => {
        if (threadSlug) stopWidgetTurn(threadSlug);
    }, [threadSlug]);

    const chats = useMemo(() => Array.from(chatsMap.values()), [chatsMap]);
    const isCompacting = !!compaction;
    const step = compaction?.step ?? 0;
    const steps = compaction?.steps ?? 0;
    const items = useMemo<ChatListItem[]>(() => {
        const listed = withSummaryMarkers(chats, summaries);
        if (!isCompacting) return listed;
        const pending = pendingCompactionMarker(step, steps);
        const last = listed[listed.length - 1];
        if (last && !isCompactionMarker(last) && last.isLoading) return [...listed.slice(0, -1), pending, last];
        return [...listed, pending];
    }, [chats, summaries, isCompacting, step, steps]);

    return { chats, items, isLoadingChats, isWorking, replyingElsewhere, blockedReason, error, send, stop };
}
