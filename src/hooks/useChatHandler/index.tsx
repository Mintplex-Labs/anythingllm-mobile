import WorkspaceThread, { type WorkspaceThreadType } from "@/database/models/WorkspaceThread";
import { type WorkspaceType } from "@/database/models/Workspace";
import { type LLMProvider } from "@/utils/AiProviders";
import { useState, useMemo, useEffect, createContext, useContext, useCallback, useRef } from "react";
import { DynamicChatMessage } from "@/screens/WorkspaceChat/ChatHistory";
import uiStore from "@/store/UIStore";
import WorkspaceChat from "@/database/models/WorkspaceChat";
import { IAttachment, IStreamEvent, IStreamResponse } from "@/utils/AiProviders/baseOpenAILikeProvider";
import { activateKeepAwake, deactivateKeepAwake } from "@/utils/keepAwake";
import { AppState, Keyboard } from "react-native";
import DelegatedProvider from "@/utils/AiProviders/delegatedProvider";
import AwaitableAlert from "@/components/AwaitableAlert";
import Telemetry from "@/utils/Telemetry";
import AssistantTurn from "./turn";
import { isAbortError } from "@/utils/chat/abort";
import PushNotifications from "@/utils/PushNotifications";
import { claimLowMemoryWarning, type LowMemoryStatus } from "@/utils/models/lowMemory";
import LowMemoryModal from "@/components/LowMemoryModal";
import i18n from "@/i18n";
import ActiveChatTurns, { type ActiveChatTurn } from "@/utils/chat/activeTurns";
import useActiveChatTurns from "@/hooks/useActiveChatTurns";
import useActiveCompaction from "@/hooks/useActiveCompaction";
import useTableChanges, { changesInclude } from "@/hooks/useTableChanges";
import WorkspaceChatSummary, { type ChatSummaryType } from "@/database/models/WorkspaceChatSummary";
import ActiveCompactions from "@/utils/chat/compaction/registry";
import { compactThread, isCompactCommand, isCompactionMarker, pendingCompactionMarker, withSummaryMarkers, type ChatListItem, type CompactionOutcome } from "@/utils/chat/compaction";
import { showToast } from "@/utils/Notification";

type LowMemoryWarning = { status: LowMemoryStatus; resolve: (proceed: boolean) => void };

const SHOW_DEBUG_LOGS = true;

/**
 * Minimum gap between UI publishes while a reply streams. Tokens can arrive far
 * faster than a phone can re-layout markdown, so events are folded into the
 * working turn and the chat list only sees a snapshot every window. Turn
 * boundaries (tool calls, statuses, completion) bypass the window.
 */
const STREAM_FLUSH_INTERVAL_MS = 60;

/**
 * Everything the prompt input and action sheets need. Deliberately excludes the
 * chat list so typing in the prompt never re-renders the history.
 */
export interface ChatHandlerInterface {
    /** Whether the chat is currently working (could be streaming or not) */
    isWorking: boolean;
    /** Fetch the chats from the database wrt to the thread that is available in the context */
    fetchChats: () => Promise<void>;
    /** Reset the chat history */
    reset: () => void;

    /** The current prompt for the workspace thread */
    prompt: string;
    /** Whether the prompt is disabled */
    promptDisabled: boolean;
    /** Set the prompt for the workspace thread with optional auto submit */
    setPrompt: (prompt: string, autoSubmit?: boolean) => void;
    /**
     * Submit the prompt for the workspace thread - if no prompt is passed, use the current prompt state.
     * `attachments` are the images to send with this prompt (see `useAttachments.imageAttachments`).
     */
    submitPrompt: (prompt?: string, attachments?: IAttachment[]) => Promise<void>;
    /**
     * Stop the reply currently being generated. Aborts the model (on-device, external API
     * or remote instance) and discards the unfinished chat - nothing is saved.
     * While the thread is being summarized it stops that instead, and nothing is saved either.
     */
    abortChat: () => void;
    /**
     * Summarize the thread so far (the Compact button and /compact) and tell the user how it went.
     * Does nothing for ephemeral handlers and remote threads.
     */
    compactChat: () => Promise<void>;
    /**
     * Remove a user/assistant pair from the thread - both from the on-screen history
     * and the database. Chats still being generated cannot be deleted (abort instead).
     */
    deleteChat: (uuid: string) => Promise<boolean>;
    /**
     * Replay a pair as if it never happened: the pair is deleted and its prompt is
     * re-submitted so the model answers it again without the old exchange in context.
     */
    retryChat: (uuid: string) => Promise<void>;
    /** Whether the chat workspace/thread is remote */
    isRemote: boolean;
    /**
     * A reply generating in another thread on the same model instance, if any. The on-device model
     * runs one reply at a time, so sending here waits until it finishes. External providers get an
     * instance per chat screen, so their replies run side by side and never set this. Neither do
     * remote threads, which reply on the remote instance. Typing stays open - only sending waits.
     */
    replyingElsewhere: ActiveChatTurn | null;
}

/**
 * Everything the chat list needs. Changes only when history changes, so the
 * list is isolated from prompt keystrokes and other input-side state.
 */
export interface ChatHistoryInterface {
    /** The current chat history for the workspace thread */
    chats: DynamicChatMessage[];
    /**
     * What the chat list shows: the chats, with a marker after the chat each summary was made at, and
     * a pending marker at the end while the thread is being summarized.
     */
    items: ChatListItem[];
    /** Whether the chat history is loading */
    isLoadingChats: boolean;
    /** The error if the chat history fails to load */
    errorLoadingChats: Error | null;
    /** Whether the chat history can be scrolled */
    canScrollChatHistory: boolean;
    /** Whether a reply is being generated or the thread is being summarized */
    isWorking: boolean;
    /** Fetch the chats from the database wrt to the thread that is available in the context */
    fetchChats: () => Promise<void>;
}

interface IChatHandlerInterfaceProps {
    workspace: WorkspaceType;
    thread: WorkspaceThreadType;
    llmProvider: LLMProvider;
    /**
     * Keep the conversation in memory only: nothing is read from or written to the chats table and no
     * notification is raised, so the workspace and thread need not exist in the database at all.
     * Used by the Quick Actions card, whose exchanges must never show up in the app.
     */
    ephemeral?: boolean;
}

export const CHAT_HANDLER_EVENTS = {
    SUBMIT_PROMPT: 'submit_prompt',
    SET_PROMPT: 'set_prompt',
    CLEAR_ATTACHMENTS: 'clear_attachments',

    PROMPT_SUBMITTED: 'prompt_submitted',
    ASSISTANT_RESPONSE_COMPLETE: 'assistant_response_complete',
    DISABLE_PROMPT_INPUT: 'disable_prompt_input',
    ENABLE_PROMPT_INPUT: 'enable_prompt_input',
    RESET_CHAT: 'reset_chat',
    NEW_CHAT_STARTED: 'new_chat_started',
    /** Summarize a thread - payload `{ threadSlug }`. Sent by the context window sheet, which lives outside the handler. */
    COMPACT_CHAT: 'compact_chat',
    /** Stop summarizing a thread - payload `{ threadSlug }` */
    STOP_COMPACTION: 'stop_compaction',
}

function debug(text: string, ...args: any[]) {
    if (SHOW_DEBUG_LOGS) console.log(`\x1b[33m[ChatHandler]\x1b[0m ${text}`, ...args);
}

function useChatHandler({ workspace, thread, llmProvider, ephemeral = false }: IChatHandlerInterfaceProps): { handler: ChatHandlerInterface, history: ChatHistoryInterface, lowMemoryWarning: LowMemoryWarning | null } {
    const [chatsMap, setChatsMap] = useState<Map<string, DynamicChatMessage>>(new Map());

    const [prompt, _setPrompt] = useState('');
    const [isLoadingChats, setIsLoadingChats] = useState(true);
    const [errorLoadingChats, setErrorLoadingChats] = useState<Error | null>(null);
    const [_promptDisabled, _setPromptDisabled] = useState<boolean>(false);
    /** From submit until this handler's reply settles - covers the steps before the reply starts */
    const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
    const [isRemote] = useState<boolean>(!!(workspace?.isRemote || thread?.isRemote));
    /** Pending send-time low memory warning - `ChatHandlerWrapper` renders it and resolves with the user's choice. */
    const [lowMemoryWarning, setLowMemoryWarning] = useState<LowMemoryWarning | null>(null);

    // Replies outlive the chat screen that started them (see utils/chat/activeTurns). This thread's
    // reply - started here or before the screen was reopened - keeps the stop button up. A reply in
    // another thread only holds the send button when it runs on this same provider instance: the
    // on-device model is a singleton that generates one reply at a time, while every chat screen gets
    // its own external provider instance, so cloud replies in different threads run side by side.
    // A remote thread replies on the remote instance and holds no local provider at all.
    const activeTurns = useActiveChatTurns();
    const ownTurn = ephemeral ? null : activeTurns.find((turn) => turn.threadSlug === thread?.slug) ?? null;
    const replyingElsewhere = isRemote ? null : activeTurns.find((turn) => turn.provider === llmProvider && (ephemeral || turn.threadSlug !== thread?.slug)) ?? null;
    // A compaction also outlives its screen (see utils/chat/compaction/registry), so read it from the
    // registry: one started before the screen was reopened still holds the thread.
    const activeCompaction = useActiveCompaction(thread?.slug);
    const ownCompaction = ephemeral ? null : activeCompaction;
    // Only a summary the user asked for holds the thread. While the on-device model makes room on its
    // own, sending stays open and the prompt waits for it.
    const isWorking = isSubmitting || !!ownTurn || ownCompaction?.kind === 'manual';
    /** Saved summaries of this thread, oldest first - shown as markers in the chat list */
    const [summaries, setSummaries] = useState<ChatSummaryType[]>([]);

    // Keep the latest chatsMap in a ref to avoid stale closures inside callbacks
    const chatsMapRef = useRef(chatsMap);
    useEffect(() => {
        chatsMapRef.current = chatsMap;
    }, [chatsMap]);

    // Remote slug of this thread - filled in by `linkRemote` for legacy default-thread mirrors so
    // the `thread` prop (which is not refreshed) does not link a second remote thread.
    const remoteThreadSlugRef = useRef<string | null>(thread?.remoteConfig?.slug ?? null);
    useEffect(() => {
        remoteThreadSlugRef.current = thread?.remoteConfig?.slug ?? null;
    }, [thread?.slug]);

    const remoteThreadSlug = useCallback(async (): Promise<string> => {
        if (!remoteThreadSlugRef.current) remoteThreadSlugRef.current = await WorkspaceThread.linkRemote(thread);
        return remoteThreadSlugRef.current;
    }, [thread]);

    const upsertChat = useCallback((chat: DynamicChatMessage) => {
        setChatsMap((prevMap) => {
            const newMap = new Map(prevMap);
            newMap.set(chat.uuid as string, chat);
            return newMap;
        });
    }, []);

    /** Requests of `loadSummaries` started - an older one finishing late is ignored */
    const summariesRequestRef = useRef(0);
    const loadSummaries = useCallback(async () => {
        if (ephemeral || !thread?.slug) return;
        const request = ++summariesRequestRef.current;
        const loaded = await WorkspaceChatSummary.forThread(thread.slug);
        if (request === summariesRequestRef.current) setSummaries(loaded);
    }, [ephemeral, thread?.slug]);

    const removeChat = useCallback((uuid: string) => {
        setChatsMap((prevMap) => {
            if (!prevMap.has(uuid)) return prevMap;
            const newMap = new Map(prevMap);
            newMap.delete(uuid);
            return newMap;
        });
    }, []);

    const deleteChat = useCallback(async (uuid: string) => {
        const chat = chatsMapRef.current.get(uuid);
        if (!chat) return false;
        if (chat.isLoading) {
            debug('Refusing to delete a chat that is still generating', uuid);
            return false;
        }

        // Update the ref synchronously so a prompt submitted right after this call builds its
        // message history without the removed pair - the effect syncing the ref runs too late.
        const next = new Map(chatsMapRef.current);
        next.delete(uuid);
        chatsMapRef.current = next;
        removeChat(uuid);

        if (ephemeral) return true;
        const deleted = await WorkspaceChat.delete([{ field: 'uuid', value: uuid }]);
        debug('Deleted chat', { uuid, deleted });
        // A summary whose last chat was this one no longer applies - reloading drops it.
        loadSummaries();
        return deleted;
    }, [removeChat, ephemeral, loadSummaries]);

    /**
     * Controller for the turn currently being generated. Its signal is handed to the
     * provider so aborting it stops the model itself, not just the UI.
     */
    const abortControllerRef = useRef<AbortController | null>(null);

    const abortChat = useCallback(() => {
        const controller = abortControllerRef.current;
        if (controller && !controller.signal.aborted) {
            debug('Aborting current chat generation');
            return controller.abort();
        }
        // An automatic compaction runs inside or after a reply - the stop button is for the reply then.
        const compaction = ephemeral ? null : ActiveCompactions.get(thread?.slug);
        if (compaction?.kind === 'manual') {
            debug('Stopping the compaction of this thread');
            return compaction.abort();
        }
        // The reply was started by an earlier visit to this thread - stop it through the registry.
        if (!ephemeral && thread?.slug && ActiveChatTurns.get(thread.slug)) {
            debug('Aborting chat generation started before this screen opened');
            ActiveChatTurns.abort(thread.slug);
        }
    }, [ephemeral, thread?.slug]);

    /** uuids of chats this handler took from the registry - kept across a history refetch until saved */
    const liveChatUuidsRef = useRef<Set<string>>(new Set());

    const fetchChats = useCallback(async () => {
        try {
            setIsLoadingChats(true);
            if (!thread?.slug || ephemeral) return;
            const [chats] = await Promise.all([
                WorkspaceChat.find(
                    [{ field: 'workspace_thread_slug', value: thread.slug }],
                    [{ field: 'created_at', direction: 'asc' }]
                ),
                loadSummaries(),
            ]);
            setChatsMap((prev) => {
                const next = new Map<string, DynamicChatMessage>(chats.map(chat => [chat.uuid, { ...chat, isLoading: false }]));
                // A reply still generating is not saved yet, and one that finished while the query ran
                // may be missing from it - keep both.
                for (const uuid of liveChatUuidsRef.current) {
                    const chat = prev.get(uuid);
                    if (chat && !next.has(uuid)) next.set(uuid, chat);
                }
                const live = ActiveChatTurns.get(thread.slug);
                if (live) next.set(live.uuid, live.chat);
                return next;
            });
            debug('Fetched chats', chats.length);
        } catch (err) {
            debug('Error fetching chats', err);
            setErrorLoadingChats(err as Error);
        } finally {
            setIsLoadingChats(false);
        }
    }, [thread?.slug, ephemeral, loadSummaries]);

    const disablePromptInput = useCallback(() => {
        _setPromptDisabled(true);
    }, []);

    const enablePromptInput = useCallback(() => {
        _setPromptDisabled(false);
    }, []);

    const reset = useCallback(async () => {
        debug('Resetting chat history');
        try {
            setIsLoadingChats(true);
            setChatsMap(new Map());
            if (ephemeral) return;
            // A summary of the chats being wiped has nothing left to stand in for.
            ActiveCompactions.get(thread.slug)?.abort();
            summariesRequestRef.current++;
            setSummaries([]);
            await WorkspaceChat.delete([{ field: 'workspace_thread_slug', value: thread.slug }]);
            await WorkspaceChatSummary.delete([{ field: 'thread_slug', value: thread.slug }]);
            if (!isRemote) return;
            if (remoteThreadSlugRef.current) {
                await DelegatedProvider.sendCommand(workspace.remoteConfig, 'reset-chat', { workspaceSlug: workspace.remoteConfig.slug, threadSlug: remoteThreadSlugRef.current });
            } else {
                // Legacy default-thread mirror - move it onto a new (empty) remote thread rather
                // than resetting the remote default thread.
                await remoteThreadSlug();
            }
        } catch (err) {
            debug('Error resetting chat history', err);
        } finally {
            setIsLoadingChats(false);
        }
    }, [thread, workspace, isRemote, ephemeral, remoteThreadSlug]);

    const chatsArray = useMemo(() => {
        return Array.from(chatsMap.values());
    }, [chatsMap]);

    /**
     * If the user locked their phone while the reply was generating, buzz them now that it is done.
     * No-op when the phone is unlocked or notifications are off. Fire-and-forget so a slow or
     * failing notification never delays saving the chat.
     */
    const notifyIfLocked = useCallback((chat: DynamicChatMessage) => {
        PushNotifications.notifyChatComplete({
            workspaceName: workspace?.name,
            preview: chat.response?.textResponse || '',
            failed: chat.type === 'error',
            route: { wsSlug: workspace.slug, threadSlug: thread.slug },
        });
    }, [workspace, thread]);

    const concludeChat = useCallback(async (turn: AssistantTurn, publish: (chat: DynamicChatMessage) => void) => {
        const chatToSave = turn.finalize();
        publish(chatToSave);

        // Emit the assistant response complete event
        uiStore.emitter.emit(CHAT_HANDLER_EVENTS.ASSISTANT_RESPONSE_COMPLETE, { uuid: turn.uuid });

        const logCompleted = () => Telemetry.logEvent(Telemetry.CUSTOM_EVENTS.ACTIONS.CHAT_COMPLETED, {
            llmProvider: llmProvider.name,
            llmModel: llmProvider.model,
        });
        // An ephemeral exchange lives only in this handler's state - nothing to save, nowhere to notify about.
        if (ephemeral) {
            logCompleted();
            return chatToSave;
        }

        notifyIfLocked(chatToSave);
        await WorkspaceChat.create(chatToSave)
            .then(() => debug('Chat saved to database', chatToSave.uuid))
            .catch(err => debug('Error saving chat to database', err))
            .finally(logCompleted);
        // The user left the thread, or left the app with it open, while it replied - flag it so the
        // drawer shows the reply is waiting. Coming back to the open thread clears it again.
        if (!ActiveChatTurns.isViewed(thread.slug) || AppState.currentState !== 'active') await WorkspaceThread.markUnread(thread.slug);
        return chatToSave;
    }, [llmProvider, notifyIfLocked, ephemeral, thread]);

    /**
     * Whether a new reply must wait: this thread is already replying, or another reply holds this model
     * instance. Reads the registry, not render state, so it is right the moment a reply starts.
     */
    const isBlocked = useCallback(() => {
        // A compaction holds its thread and its provider instance just like a reply does.
        const holds = (entry: { provider: unknown; threadSlug: string }) =>
            (!isRemote && entry.provider === llmProvider) || (!ephemeral && entry.threadSlug === thread?.slug);
        return ActiveChatTurns.all().some(holds) || ActiveCompactions.all().some((compaction) => compaction.kind === 'manual' && holds(compaction));
    }, [llmProvider, ephemeral, isRemote, thread?.slug]);

    /**
     * Process a chat and add it to the chat history
     * as well as kick off the LLM inference
     */
    const _processChat = useCallback(async (prompt: string, attachments: IAttachment[] = []) => {
        // Image attachments live on the user's chat row so they render in the history and are re-sent
        // with the prompt. The remote (delegated) API cannot take images yet, so they are never offered there.
        // Last check before the reply is registered, with no await in between: `submitPrompt` checks too,
        // but it waits on dialogs afterwards, so two sends fired together could both get this far.
        if (isBlocked()) {
            debug('A reply started while this one was being prepared - not sending');
            _setPrompt(prompt);
            return;
        }
        const newChat = WorkspaceChat.newChatItem({ workspaceThreadSlug: thread.slug, prompt, attachments }) as DynamicChatMessage;
        const turn = new AssistantTurn(newChat);

        // One abort controller per turn - the stop button fires it.
        const abortController = new AbortController();
        abortControllerRef.current = abortController;
        const { signal } = abortController;
        // A remote thread replies on the remote instance, so it leaves the local provider - and whatever
        // reply another thread is running on it - alone, unless it ends up falling back to it below.
        let holdsProvider = false;
        const holdProvider = () => {
            holdsProvider = true;
            llmProvider.attachAbortSignal(signal);
            // Screens opened while another reply ran may have left a shared provider on that reply's workspace.
            if (workspace) llmProvider.attachWorkspaceToProvider(workspace);
        };
        if (!isRemote) holdProvider();
        /** The user chose not to send at the remote-unreachable prompt - nothing worth keeping */
        let declinedToSend = false;

        // Replies are shown through the registry so they survive leaving the thread and reach whichever
        // screen has it open. Ephemeral exchanges never leave this handler.
        const publish = (chat: DynamicChatMessage) => {
            if (ephemeral) upsertChat(chat);
            else ActiveChatTurns.update(thread.slug, turn.uuid, chat);
        };
        /** Final chat handed to the registry when the turn ends - null discards it */
        let endedWith: DynamicChatMessage | null = null;

        // Throttled publisher - see STREAM_FLUSH_INTERVAL_MS.
        let flushTimer: ReturnType<typeof setTimeout> | null = null;
        const clearFlushTimer = () => {
            if (flushTimer) clearTimeout(flushTimer);
            flushTimer = null;
        };
        const flush = () => {
            clearFlushTimer();
            if (signal.aborted) return; // never publish partial output after a stop
            publish(turn.snapshot());
        };
        const scheduleFlush = (immediate: boolean) => {
            if (immediate) return flush();
            if (flushTimer) return;
            flushTimer = setTimeout(flush, STREAM_FLUSH_INTERVAL_MS);
        };

        /** The user stopped the reply: drop the unfinished chat from the list and save nothing. */
        const discardAbortedChat = () => {
            debug('Chat aborted by user - discarding unsaved chat', turn.uuid);
            clearFlushTimer();
            endedWith = null;
            if (ephemeral) removeChat(turn.uuid);
            uiStore.emitter.emit(CHAT_HANDLER_EVENTS.ASSISTANT_RESPONSE_COMPLETE, { uuid: turn.uuid });
            Telemetry.logEvent(Telemetry.CUSTOM_EVENTS.ACTIONS.CHAT_ABORTED, {
                llmProvider: llmProvider.name,
                llmModel: llmProvider.model,
            });
        };

        // Keep the screen on while the reply generates - but not while it is paused on a tool approval,
        // which waits for the user however long they take (the approval card keeps the screen on while
        // they are looking at it).
        let keepingAwake = false;
        const keepAwake = (on: boolean) => {
            if (on === keepingAwake) return;
            keepingAwake = on;
            if (on) activateKeepAwake();
            else deactivateKeepAwake();
        };
        let awaitingApproval = false;
        const syncApprovalWait = () => {
            if (turn.awaitingApproval === awaitingApproval) return;
            awaitingApproval = turn.awaitingApproval;
            try {
                keepAwake(!awaitingApproval);
            } catch (err) {
                debug('Error updating keep awake around a tool approval', err);
            }
            if (ephemeral) return;
            // Flag the thread in the drawer, and buzz the user if the phone is locked - nothing
            // times the request out while they are away, so they need to know it is waiting.
            ActiveChatTurns.setAwaitingApproval(thread.slug, turn.uuid, awaitingApproval);
            if (awaitingApproval) PushNotifications.notifyChatNeedsApproval({ workspaceName: workspace?.name, route: { wsSlug: workspace.slug, threadSlug: thread.slug } });
        };

        try {
            keepAwake(true);
            debug('Creating new chat', turn.uuid);
            if (ephemeral) upsertChat(turn.snapshot());
            else ActiveChatTurns.begin({
                uuid: turn.uuid,
                workspaceSlug: workspace.slug,
                threadSlug: thread.slug,
                chat: turn.snapshot(),
                provider: holdsProvider ? llmProvider : null,
                awaitingApproval: false,
                abort: () => abortController.abort(),
            });
            uiStore.emitter.emit(CHAT_HANDLER_EVENTS.NEW_CHAT_STARTED, { uuid: turn.uuid });
            // First message in an unnamed thread names the thread after the prompt (non-blocking).
            if (!ephemeral) WorkspaceThread.autoRename({ thread, prompt }).catch(err => debug('Error auto-renaming thread', err));

            const messageHistory = Array.from(chatsMapRef.current.values()).concat([newChat]);
            const handleStreamEvent = (event: IStreamEvent, data: IStreamResponse) => {
                const { changed, immediate } = turn.applyEvent(event, data);
                if (changed) scheduleFlush(immediate);
                syncApprovalWait();
            };

            // Establish the caller as the local provider
            // If the workspace is remote and reachable, we will update
            // the caller to the delegated provider. If the remote provider
            // is non reachable, we will ask the user to confirm.
            let caller = () => llmProvider.chat({
                messages: messageHistory,
                streaming: true,
                onComplete: (response) => debug('Unexpected non-streaming completion', response),
                onStream: handleStreamEvent,
            }) as Promise<any>;

            if (isRemote) {
                const config = {
                    connectionUrl: workspace.remoteConfig.connectionUrl,
                    deviceToken: workspace.remoteConfig.deviceToken,
                    workspaceSlug: workspace.remoteConfig.slug,
                    threadSlug: remoteThreadSlugRef.current,
                    onStream: handleStreamEvent,
                    message: prompt,
                    signal,
                }

                const validConfig = await DelegatedProvider.validateConfig(config);
                if (signal.aborted) return discardAbortedChat(); // stopped while checking the remote
                if (validConfig) {
                    // Never stream into the remote default thread - a legacy mirror gets its own remote thread first.
                    config.threadSlug = await remoteThreadSlug();
                    caller = () => (new DelegatedProvider()).streamChat(config);
                }
                else {
                    const continueLocally = await AwaitableAlert(
                        i18n.t('chat.remote_unreachable.title'),
                        i18n.t('chat.remote_unreachable.message'),
                        { text: i18n.t('chat.remote_unreachable.cancel'), style: 'cancel' },
                        { text: i18n.t('chat.remote_unreachable.continue'), style: 'default' },
                    );
                    // The message becomes the error reply shown in the chat.
                    if (!continueLocally) {
                        declinedToSend = true;
                        throw new Error(i18n.t('chat.remote_unreachable.not_sent'));
                    }
                    // Falling back to the local model - it may be busy with another thread's reply by now.
                    if (ActiveChatTurns.all().some((active) => active.provider === llmProvider)) throw new Error(i18n.t('chat.errors.model_busy'));
                    holdProvider();
                    if (!ephemeral) ActiveChatTurns.claimProvider(thread.slug, turn.uuid, llmProvider);
                }
            }

            let callerError: unknown = null;
            await caller().catch(err => { callerError = err; });
            clearFlushTimer();

            // Providers may surface a stop as an abort error or as a normal resolve with partial
            // text (llama.rn stopCompletion, SSE close) - the signal is the source of truth.
            if (signal.aborted || isAbortError(callerError)) return discardAbortedChat();

            if (callerError) {
                debug('Error processing chat', callerError);
                turn.fail((callerError as Error)?.message || i18n.t('chat.errors.processing'));
            }
            endedWith = await concludeChat(turn, publish);
        } catch (err) {
            clearFlushTimer();
            if (signal.aborted || isAbortError(err)) return discardAbortedChat();
            debug('Error processing chat', err);
            turn.fail((err as Error).message || i18n.t('chat.errors.processing'));
            if (declinedToSend) {
                const failedChat = turn.snapshot();
                publish(failedChat);
                endedWith = failedChat;
            } else {
                // Save the failure like any other reply. The user may have left the thread, and an error
                // that only reached the open screen would take their question with it.
                endedWith = await concludeChat(turn, publish);
            }
        } finally {
            // Always settle the registry entry so a failure can never leave the app stuck "replying".
            if (!ephemeral) ActiveChatTurns.end(thread.slug, turn.uuid, endedWith);
            if (abortControllerRef.current === abortController) abortControllerRef.current = null;
            if (holdsProvider) llmProvider.attachAbortSignal(null);
            keepAwake(false);
        }
    }, [thread, upsertChat, removeChat, llmProvider, concludeChat, isRemote, workspace, ephemeral, remoteThreadSlug, isBlocked]);

    const canScrollChatHistory = useMemo(() => {
        return !isLoadingChats && chatsArray.length > 0;
    }, [isLoadingChats, chatsArray]);

    /** Tell the user how a compaction went. */
    const announceCompaction = useCallback((outcome: CompactionOutcome) => {
        switch (outcome.status) {
            case 'compacted': return showToast(i18n.t('compaction.done'));
            case 'nothing': return showToast(outcome.alreadyCompacted ? i18n.t('compaction.nothing_new_to_summarize') : i18n.t('compaction.nothing_to_summarize'));
            case 'busy': return showToast(outcome.reason === 'compacting' ? i18n.t('compaction.already_summarizing') : i18n.t('compaction.busy'));
            case 'cancelled': return showToast(i18n.t('compaction.stopped'));
            case 'failed': return showToast(outcome.error ? i18n.t('compaction.failed_with_error', { error: outcome.error }) : i18n.t('compaction.failed'), 'long');
        }
    }, []);

    const compactChat = useCallback(async () => {
        // Remote threads are answered (and compacted) by the remote server; ephemeral ones are never saved.
        if (ephemeral || isRemote || !workspace || !thread?.slug || !llmProvider) return;
        let keepingAwake = false;
        try {
            activateKeepAwake();
            keepingAwake = true;
        } catch (err) {
            debug('Error keeping the screen awake while compacting', err);
        }
        try {
            debug('Compacting thread', thread.slug);
            const outcome = await compactThread({ workspace, thread, provider: llmProvider });
            debug('Compaction finished', outcome.status);
            announceCompaction(outcome);
            Telemetry.logEvent(Telemetry.CUSTOM_EVENTS.ACTIONS.CHAT_COMPACTED, {
                status: outcome.status,
                llmProvider: llmProvider.name,
                llmModel: llmProvider.model,
            });
        } finally {
            if (keepingAwake) deactivateKeepAwake();
        }
    }, [ephemeral, isRemote, workspace, thread, llmProvider, announceCompaction]);

    const submitPrompt = useCallback(async (promptToSubmit?: string, attachments: IAttachment[] = []) => {
        if (!promptToSubmit) promptToSubmit = prompt;
        // /compact summarizes the thread instead of being sent. A remote thread sends it to the remote
        // server as typed, and an ephemeral exchange has nothing saved to summarize.
        if (!ephemeral && !isRemote && isCompactCommand(promptToSubmit.trim())) {
            _setPrompt('');
            Keyboard.dismiss();
            return compactChat();
        }
        // Read the registry, not render state, so a prompt sent by event right after a reply started is
        // still refused. Keep the text in the input so it is not lost.
        if (isBlocked()) {
            debug('A reply is still generating on this thread or this model - not sending');
            _setPrompt(promptToSubmit);
            return;
        }
        // Once per app launch, warn before an on-device model runs on nearly no free RAM. Runs before
        // PROMPT_SUBMITTED so "Cancel" leaves the prompt and its attachments in the input untouched.
        if (!isRemote) {
            const lowMemoryStatus = await claimLowMemoryWarning(llmProvider);
            if (lowMemoryStatus) {
                const proceed = await new Promise<boolean>(resolve => setLowMemoryWarning({ status: lowMemoryStatus, resolve }));
                setLowMemoryWarning(null);
                if (!proceed) return;
            }
        }
        // Emit the submit prompt event to the UI store
        uiStore.emitter.emit(CHAT_HANDLER_EVENTS.PROMPT_SUBMITTED);

        try {
            _setPrompt('');
            disablePromptInput();
            setIsSubmitting(true);
            // Sending a chat is the natural moment to ask for notifications: they exist so we can tell
            // the user their reply finished if they lock the phone while it generates. Shows the OS
            // dialog if never asked, or a one-time nudge to system settings if the app is blocked.
            await PushNotifications.promptToEnableForChat();
            await _processChat(promptToSubmit, attachments);
        } catch (err) {
            debug('Error submitting prompt', err);
        } finally {
            enablePromptInput();
            setIsSubmitting(false);
        }
    }, [prompt, _processChat, disablePromptInput, enablePromptInput, isRemote, llmProvider, isBlocked, ephemeral, compactChat]);

    const setPrompt = useCallback((promptToSet: string, autoSubmit: boolean = false) => {
        _setPrompt(promptToSet);
        if (autoSubmit) submitPrompt(promptToSet);
    }, [submitPrompt]);

    const retryChat = useCallback(async (uuid: string) => {
        // Retry deletes the pair before resending - never do that when the resend would be refused.
        if (isWorking || isBlocked()) return debug('Cannot retry while a reply is generating');
        const chat = chatsMapRef.current.get(uuid);
        if (!chat?.prompt) return debug('Cannot retry - chat not found or has no prompt', uuid);
        await deleteChat(uuid);
        Telemetry.logEvent(Telemetry.CUSTOM_EVENTS.ACTIONS.CHAT_RETRIED, {
            llmProvider: llmProvider.name,
            llmModel: llmProvider.model,
        });
        await submitPrompt(chat.prompt, (chat.response?.attachments ?? []) as IAttachment[]);
    }, [isWorking, deleteChat, submitPrompt, llmProvider, isBlocked]);

    const hideKeyboard = useCallback(() => {
        Keyboard.dismiss();
    }, []);

    useEffect(() => {
        fetchChats();
        // On initial load, if a model is downloading, disable the prompt input to prevent crashes
        if (uiStore.session.has('@downloadInProgress')) disablePromptInput();
        // A reply keeps generating after its screen closes (see utils/chat/activeTurns), except an
        // ephemeral one, which can never be shown or saved anywhere else.
        return () => {
            if (ephemeral) abortControllerRef.current?.abort();
        };
    }, []);

    /**
     * Point the provider at this workspace - unless a reply in another thread is running on the same
     * instance. The on-device provider is a singleton, and re-pointing it mid-reply would run that
     * reply's remaining tool calls and document searches against this workspace.
     */
    const attachWorkspace = useCallback(() => {
        if (!workspace) return;
        if (!llmProvider) return console.error('No LLM provider found - this should not happen and will crash');
        const busyElsewhere = ActiveChatTurns.all().some((turn) => turn.provider === llmProvider && (ephemeral || turn.threadSlug !== thread?.slug));
        if (busyElsewhere) return debug('Provider busy with another thread - attaching workspace once it finishes');
        llmProvider.attachWorkspaceToProvider(workspace);
    }, [workspace, llmProvider, ephemeral, thread?.slug]);

    useEffect(() => {
        attachWorkspace();
        return ActiveChatTurns.watch((event) => {
            if (event.type === 'end') attachWorkspace();
        });
    }, [attachWorkspace]);

    /**
     * Show this thread's reply from the registry - one started here, or one still running from an
     * earlier visit - and mark the thread as open so a reply that finishes now is not flagged unread.
     */
    useEffect(() => {
        if (ephemeral || !thread?.slug) return;
        const threadSlug = thread.slug;
        const releaseView = ActiveChatTurns.view(threadSlug);
        WorkspaceThread.markRead(threadSlug);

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
        // A reply that finished while the app was in the background was flagged unread - the user is
        // looking at it again now.
        const appState = AppState.addEventListener('change', (state) => {
            if (state === 'active') WorkspaceThread.markRead(threadSlug);
        });
        return () => {
            unwatch();
            releaseView();
            appState.remove();
        };
    }, [thread?.slug, ephemeral, upsertChat, removeChat]);

    // Every summary saved for this thread reaches the list this way, whoever made it: /compact here,
    // a compaction started before the screen was reopened, or the on-device model compacting by itself.
    useTableChanges([WorkspaceChatSummary.table], (changes) => {
        if (!ephemeral && changesInclude(changes, 'thread_slug', thread?.slug)) loadSummaries();
    });

    /**
     * Listen for events from the UI store to manage the prompt state
     */
    useEffect(() => {
        // Remove only this handler's subscriptions on cleanup: the Quick Actions card runs its own chat
        // handler in the same runtime, and removeAllListeners would have torn down the other one's too.
        // The context window sheet lives outside this handler and names the thread it means.
        const isThisThread = (event?: { threadSlug?: string }) => !ephemeral && !!thread?.slug && event?.threadSlug === thread.slug;
        const subscriptions = [
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.COMPACT_CHAT, (event?: { threadSlug?: string }) => {
                if (isThisThread(event)) compactChat();
            }),
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.STOP_COMPACTION, (event?: { threadSlug?: string }) => {
                if (isThisThread(event)) ActiveCompactions.get(thread.slug)?.abort();
            }),
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.DISABLE_PROMPT_INPUT, disablePromptInput),
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.ENABLE_PROMPT_INPUT, enablePromptInput),
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.RESET_CHAT, reset),
            uiStore.emitter.addListener(CHAT_HANDLER_EVENTS.PROMPT_SUBMITTED, hideKeyboard),
            uiStore.emitter.addListener(uiStore.globalEvents.MODEL_DOWNLOAD_STARTED, disablePromptInput),
            uiStore.emitter.addListener(uiStore.globalEvents.MODEL_DOWNLOAD_COMPLETE, enablePromptInput),
            // The on-device provider is a singleton; after the Quick Actions card used it with its own
            // workspace, point it back at ours.
            uiStore.emitter.addListener(uiStore.globalEvents.WORKSPACE_REATTACH_REQUESTED, attachWorkspace),
        ];
        return () => subscriptions.forEach((subscription) => subscription.remove());
    }, [reset, disablePromptInput, enablePromptInput, hideKeyboard, attachWorkspace, compactChat, ephemeral, thread?.slug]);

    const handler = useMemo<ChatHandlerInterface>(() => ({
        isWorking,
        fetchChats,
        reset,
        prompt,
        promptDisabled: _promptDisabled,
        setPrompt,
        submitPrompt,
        abortChat,
        compactChat,
        deleteChat,
        retryChat,
        isRemote,
        replyingElsewhere,
    }), [isWorking, fetchChats, reset, prompt, _promptDisabled, setPrompt, submitPrompt, abortChat, compactChat, deleteChat, retryChat, isRemote, replyingElsewhere]);

    const pendingStep = ownCompaction?.step ?? 0;
    const pendingSteps = ownCompaction?.steps ?? 0;
    const isCompacting = !!ownCompaction;
    const items = useMemo<ChatListItem[]>(() => {
        const listed = withSummaryMarkers(chatsArray, summaries);
        if (!isCompacting) return listed;
        const pending = pendingCompactionMarker(pendingStep, pendingSteps);
        // The on-device model can compact while it prepares a reply: the summary is of what came before
        // the message being answered, so the marker goes above it.
        const last = listed[listed.length - 1];
        if (last && !isCompactionMarker(last) && last.isLoading) return [...listed.slice(0, -1), pending, last];
        return [...listed, pending];
    }, [chatsArray, summaries, isCompacting, pendingStep, pendingSteps]);

    const history = useMemo<ChatHistoryInterface>(() => ({
        chats: chatsArray,
        items,
        isLoadingChats,
        errorLoadingChats,
        canScrollChatHistory,
        isWorking,
        fetchChats,
    }), [chatsArray, items, isLoadingChats, errorLoadingChats, canScrollChatHistory, isWorking, fetchChats]);

    return { handler, history, lowMemoryWarning };
}

const ChatHandlerContext = createContext<ChatHandlerInterface | null>(null);
const ChatHistoryContext = createContext<ChatHistoryInterface | null>(null);

export function ChatHandlerWrapper({ children, workspace, thread, llmProvider, ephemeral }: { children: React.ReactNode, workspace: WorkspaceType, thread: WorkspaceThreadType, llmProvider: LLMProvider, ephemeral?: boolean }) {
    const { handler, history, lowMemoryWarning } = useChatHandler({ workspace, thread, llmProvider, ephemeral });
    return (
        <ChatHandlerContext.Provider value={handler}>
            <ChatHistoryContext.Provider value={history}>
                {children}
                <LowMemoryModal
                    status={lowMemoryWarning?.status ?? null}
                    visible={!!lowMemoryWarning}
                    onClose={() => lowMemoryWarning?.resolve(false)}
                    onConfirm={() => lowMemoryWarning?.resolve(true)}
                />
            </ChatHistoryContext.Provider>
        </ChatHandlerContext.Provider>
    );
}

export function useChatHandlerContext() {
    const chatHandler = useContext(ChatHandlerContext);
    if (!chatHandler) throw new Error('ChatHandlerContext not found');
    return chatHandler;
}

export function useChatHistoryContext() {
    const chatHistory = useContext(ChatHistoryContext);
    if (!chatHistory) throw new Error('ChatHistoryContext not found');
    return chatHistory;
}
