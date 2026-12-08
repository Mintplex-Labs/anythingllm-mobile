import { useEffect, useState } from 'react';
import WorkspaceThread from '@/database/models/WorkspaceThread';

export type UnreadThreads = {
    /** Thread slugs with a reply the user has not opened */
    threads: Set<string>;
    /** Workspace slugs holding at least one of those threads */
    workspaces: Set<string>;
};

const EMPTY: UnreadThreads = { threads: new Set(), workspaces: new Set() };

/**
 * Live set of threads whose reply finished while they were not open. Drives the unread dots in the
 * drawer and on the menu button. Re-emits whenever a thread is marked read or unread.
 */
export default function useUnreadThreads(): UnreadThreads {
    const [unread, setUnread] = useState<UnreadThreads>(EMPTY);
    useEffect(() => {
        const subscription = WorkspaceThread.unreadQuery().observe().subscribe({
            next: (records: any[]) => setUnread({
                threads: new Set(records.map((record) => record.slug as string)),
                workspaces: new Set(records.map((record) => record.workspaceSlug as string)),
            }),
            error: (error) => console.log('[useUnreadThreads] observe failed', error),
        });
        return () => subscription.unsubscribe();
    }, []);
    return unread;
}
