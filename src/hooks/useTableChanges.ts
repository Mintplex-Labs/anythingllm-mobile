import { useEffect, useRef } from 'react';
import type { Model } from '@nozbe/watermelondb';
import type { CollectionChangeSet } from '@nozbe/watermelondb/Collection';
import { database } from '@/database';

/**
 * Calls `onChange` whenever any row in `tables` is created, updated or deleted - a cheap way
 * for a screen to refetch its plain-object data when the database moves under it (eg: a
 * scheduled job run finishing in the background while its list is on screen).
 * `onChange` gets the changed rows, so a caller can ignore changes to rows it does not show.
 */
export default function useTableChanges(tables: string[], onChange: (changes: CollectionChangeSet<Model>) => void) {
    const callback = useRef(onChange);
    callback.current = onChange;
    const key = tables.join(',');
    useEffect(() => {
        const subscription = database.withChangesForTables(tables).subscribe({
            next: (changes) => { if (changes) callback.current(changes); },
            error: (error) => console.log('[useTableChanges] observe failed', error),
        });
        return () => subscription.unsubscribe();
    }, [key]);
}

/** Whether any of the changed rows has `value` in the raw column `column` (eg: a thread slug). */
export function changesInclude(changes: CollectionChangeSet<Model>, column: string, value: string | null | undefined): boolean {
    if (!value) return false;
    return changes.some(({ record }) => (record?._raw as Record<string, unknown> | undefined)?.[column] === value);
}
