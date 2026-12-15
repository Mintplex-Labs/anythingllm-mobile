/**
 * A thread being compacted right now: by the user (/compact, the Summarize button) or by the on-device
 * model on its own (see `ContextCompactor`). Both register here, so neither summarizes a thread the
 * other is already summarizing. Like a reply (see `ActiveChatTurns`) a compaction belongs to the app,
 * not to the screen that started it, so leaving the thread does not stop it.
 */
export type ActiveCompaction = {
    threadSlug: string;
    /**
     * `manual`: the user asked for it. Nothing can be sent on its thread or provider until it is done.
     * `auto`: the on-device model is making room. Sending stays open; the prompt waits for it.
     */
    kind: 'manual' | 'auto';
    /** Provider instance writing the summary - it must not start a reply until the summary is done */
    provider: unknown;
    /** 1-based step of a long thread that is summarized piece by piece, 0 before the first */
    step: number;
    steps: number;
    /** Stops the compaction - nothing is saved */
    abort: () => void;
};

export class ActiveCompactions {
    /** Keyed by thread slug - a thread is compacted at most once at a time */
    private compactions = new Map<string, ActiveCompaction>();
    /** Stable list for `useSyncExternalStore` - replaced on every change */
    private list: ActiveCompaction[] = [];
    private storeListeners = new Set<() => void>();

    begin(compaction: ActiveCompaction) {
        this.compactions.set(compaction.threadSlug, { ...compaction });
        this.listChanged();
    }

    progress(threadSlug: string, step: number, steps: number) {
        const compaction = this.compactions.get(threadSlug);
        if (!compaction) return;
        this.compactions.set(threadSlug, { ...compaction, step, steps });
        this.listChanged();
    }

    end(threadSlug: string) {
        if (!this.compactions.delete(threadSlug)) return;
        this.listChanged();
    }

    get(threadSlug: string | null | undefined): ActiveCompaction | null {
        if (!threadSlug) return null;
        return this.compactions.get(threadSlug) ?? null;
    }

    all(): ActiveCompaction[] {
        return this.list;
    }

    /** `useSyncExternalStore` subscription - fires on begin, progress and end */
    subscribe = (onChange: () => void): (() => void) => {
        this.storeListeners.add(onChange);
        return () => { this.storeListeners.delete(onChange); };
    };

    getSnapshot = (): ActiveCompaction[] => this.list;

    private listChanged() {
        this.list = Array.from(this.compactions.values());
        this.storeListeners.forEach((onChange) => onChange());
    }
}

export default new ActiveCompactions();
