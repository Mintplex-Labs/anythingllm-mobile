import { type WorkspaceType } from '@/database/models/Workspace';
import WorkspaceThread, { type WorkspaceThreadType } from '@/database/models/WorkspaceThread';
import WorkspaceChat from '@/database/models/WorkspaceChat';
import WorkspaceChatSummary from '@/database/models/WorkspaceChatSummary';
import ActiveChatTurns from '@/utils/chat/activeTurns';
import ActiveCompactions from '@/utils/chat/compaction/registry';
import { getDefaultContextLength } from '@/utils/contextLength';
import { WIDGETS_WORKSPACE_SLUG } from './types';

/**
 * Tool calls one reply in an edit thread may make. Higher than the chat default because building a
 * widget often takes a search, a page read or two, the build itself and a few fixing edits.
 */
const WIDGET_THREAD_MAX_TOOL_CALLS = 20;

/**
 * The workspace every widget edit thread runs against. It only exists in memory: no row is ever
 * written, so it has no documents, no workspace memories and never shows up in the drawer. The
 * system prompt is rebuilt for every send because it carries the widget's current script.
 */
export function widgetsWorkspace(systemPrompt: string): WorkspaceType {
    return {
        name: 'Widgets',
        slug: WIDGETS_WORKSPACE_SLUG,
        systemPrompt,
        temperature: null,
        contextLength: getDefaultContextLength(),
        maxToolCalls: WIDGET_THREAD_MAX_TOOL_CALLS,
        isRemote: false,
        remoteConfig: null as any,
        threads: [],
        createdAt: 0,
        remoteServerReachable: async () => false,
        remoteModelTag: async () => '',
    };
}

/**
 * The thread object for a slug, without reading the database. The edit thread is addressed by slug
 * alone (chats and summaries link to it by slug), so it keeps working even if its row was removed by
 * "delete all chats".
 */
export function widgetThreadObject(slug: string, name: string = ''): WorkspaceThreadType {
    return WorkspaceThread.toWorkspaceThreadObject({ slug, name, workspaceSlug: WIDGETS_WORKSPACE_SLUG, createdAt: 0 });
}

/** Thread names must pass the thread model's own validation; anything else keeps the default name. */
function validName(name: string): string | null {
    const trimmed = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    return WorkspaceThread.writableFields.name.validate(trimmed).valid ? trimmed : null;
}

/** Creates a widget's edit thread and returns its slug. */
export async function createWidgetThread(name: string): Promise<string> {
    const thread = await WorkspaceThread.create({ workspaceSlug: WIDGETS_WORKSPACE_SLUG });
    const named = validName(name);
    if (named) await renameWidgetThread(thread.slug, named);
    return thread.slug;
}

/** Renames the edit thread to follow the widget's name. Names the thread model rejects are ignored. */
export async function renameWidgetThread(slug: string, name: string): Promise<void> {
    const named = validName(name);
    if (!named) return;
    await WorkspaceThread.update(
        [{ field: 'workspace_slug', value: WIDGETS_WORKSPACE_SLUG }, { field: 'slug', value: slug }],
        { name: named },
    );
}

/**
 * Deletes an edit thread with its chats and summaries. A reply or summary still running for it is
 * stopped first so it cannot save into the deleted thread. Also clears chats and summaries when the
 * thread row itself is already gone.
 */
export async function deleteWidgetThread(slug: string): Promise<void> {
    if (!slug) return;
    ActiveChatTurns.abort(slug);
    ActiveCompactions.get(slug)?.abort();
    await WorkspaceThread.delete([{ field: 'workspace_slug', value: WIDGETS_WORKSPACE_SLUG }, { field: 'slug', value: slug }]);
    await WorkspaceChat.delete([{ field: 'workspace_thread_slug', value: slug }]);
    await WorkspaceChatSummary.delete([{ field: 'thread_slug', value: slug }]);
}
