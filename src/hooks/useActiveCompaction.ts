import { useSyncExternalStore } from 'react';
import ActiveCompactions, { type ActiveCompaction } from '@/utils/chat/compaction/registry';

/** Compactions running anywhere in the app. Re-renders when one starts, moves to its next step, or ends. */
export function useActiveCompactions(): ActiveCompaction[] {
    return useSyncExternalStore(ActiveCompactions.subscribe, ActiveCompactions.getSnapshot);
}

/** The compaction running for this thread, if any - also one started before this screen was opened. */
export default function useActiveCompaction(threadSlug: string | null | undefined): ActiveCompaction | null {
    const compactions = useActiveCompactions();
    if (!threadSlug) return null;
    return compactions.find((compaction) => compaction.threadSlug === threadSlug) ?? null;
}
