import { type DynamicChatMessage } from "@/screens/WorkspaceChat/ChatHistory";

/**
 * A reply being generated right now. It belongs to the app, not to the chat screen that started it,
 * so leaving the thread (drawer, settings, another workspace) does not stop it: it keeps streaming,
 * is saved when it finishes, and a chat screen opened on its thread later picks it up mid-way.
 */
export type ActiveChatTurn = {
    /** uuid of the chat row being generated */
    uuid: string;
    workspaceSlug: string;
    threadSlug: string;
    /** Latest snapshot of the reply, for a screen that opens the thread while it streams */
    chat: DynamicChatMessage;
    /**
     * Provider instance generating the reply. The on-device provider is a singleton whose workspace is
     * mutable, so other screens must not re-point it while this reply runs. Null for a remote thread,
     * which replies on the remote instance and holds no local provider.
     */
    provider: unknown;
    /**
     * The reply is paused on a tool approval only the user can answer. It waits for as long as it
     * takes - the drawer flags the thread so the user knows it needs them.
     */
    awaitingApproval: boolean;
    /** Stops the model and discards the reply */
    abort: () => void;
};

export type ChatTurnEvent =
    | { type: 'update'; turn: ActiveChatTurn }
    /** `chat` is the final reply, or null when it was stopped and discarded */
    | { type: 'end'; turn: ActiveChatTurn; chat: DynamicChatMessage | null };

type Listener = (event: ChatTurnEvent) => void;

export class ActiveChatTurns {
    /** Keyed by thread slug - a thread generates at most one reply at a time */
    private turns = new Map<string, ActiveChatTurn>();
    /** Count of mounted chat handlers per thread - a reply that finishes there has been seen */
    private viewers = new Map<string, number>();
    private listeners = new Set<Listener>();
    /** Stable list for `useSyncExternalStore` - replaced when a turn begins or ends, not on every token */
    private list: ActiveChatTurn[] = [];
    private storeListeners = new Set<() => void>();

    begin(turn: ActiveChatTurn) {
        this.turns.set(turn.threadSlug, turn);
        this.listChanged();
        this.emit({ type: 'update', turn });
    }

    update(threadSlug: string, uuid: string, chat: DynamicChatMessage) {
        const turn = this.turns.get(threadSlug);
        if (!turn || turn.uuid !== uuid) return;
        turn.chat = chat;
        this.emit({ type: 'update', turn });
    }

    /** A remote thread's reply fell back to a local provider - other threads must now wait for it */
    claimProvider(threadSlug: string, uuid: string, provider: unknown) {
        const turn = this.turns.get(threadSlug);
        if (!turn || turn.uuid !== uuid) return;
        turn.provider = provider;
        this.listChanged();
    }

    setAwaitingApproval(threadSlug: string, uuid: string, awaitingApproval: boolean) {
        const turn = this.turns.get(threadSlug);
        if (!turn || turn.uuid !== uuid || turn.awaitingApproval === awaitingApproval) return;
        turn.awaitingApproval = awaitingApproval;
        this.listChanged();
    }

    end(threadSlug: string, uuid: string, chat: DynamicChatMessage | null) {
        const turn = this.turns.get(threadSlug);
        if (!turn || turn.uuid !== uuid) return;
        this.turns.delete(threadSlug);
        this.listChanged();
        this.emit({ type: 'end', turn, chat });
    }

    get(threadSlug: string | null | undefined): ActiveChatTurn | null {
        if (!threadSlug) return null;
        return this.turns.get(threadSlug) ?? null;
    }

    all(): ActiveChatTurn[] {
        return this.list;
    }

    abort(threadSlug: string) {
        this.turns.get(threadSlug)?.abort();
    }

    abortWhere(predicate: (turn: ActiveChatTurn) => boolean) {
        for (const turn of this.list) if (predicate(turn)) turn.abort();
    }

    /** Stream events for every turn. Returns the unsubscribe function. */
    watch(listener: Listener): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    /** Mark a thread as on screen until the returned function is called */
    view(threadSlug: string): () => void {
        this.viewers.set(threadSlug, (this.viewers.get(threadSlug) ?? 0) + 1);
        let released = false;
        return () => {
            if (released) return;
            released = true;
            const count = (this.viewers.get(threadSlug) ?? 1) - 1;
            if (count > 0) this.viewers.set(threadSlug, count);
            else this.viewers.delete(threadSlug);
        };
    }

    isViewed(threadSlug: string): boolean {
        return (this.viewers.get(threadSlug) ?? 0) > 0;
    }

    /** `useSyncExternalStore` subscription - fires when a turn begins or ends */
    subscribe = (onChange: () => void): (() => void) => {
        this.storeListeners.add(onChange);
        return () => { this.storeListeners.delete(onChange); };
    };

    getSnapshot = (): ActiveChatTurn[] => this.list;

    private listChanged() {
        this.list = Array.from(this.turns.values());
        this.storeListeners.forEach((onChange) => onChange());
    }

    private emit(event: ChatTurnEvent) {
        this.listeners.forEach((listener) => {
            try {
                listener(event);
            } catch (error) {
                console.log('[ActiveChatTurns] listener failed', error);
            }
        });
    }
}

export default new ActiveChatTurns();
