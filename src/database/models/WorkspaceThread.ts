import { field, immutableRelation, json, text } from '@nozbe/watermelondb/decorators';
import { database } from '@/database';
import slugify from 'slugify';
import { Q, Model, Relation } from '@nozbe/watermelondb';
import { generateUUID } from '@/utils/constants';
import Workspace, { type WorkspaceType } from './Workspace';
import AnythingLLMExternal from '@/utils/AnythingLLMExternal';
import { showToast } from '@/utils/Notification';
import uiStore from '@/store/UIStore';
import truncate from 'truncate';
import WorkspaceChat from './WorkspaceChat';
import Document from './Document';
import i18n from '@/i18n';
import ActiveChatTurns from '@/utils/chat/activeTurns';

/** Name threads were created with before the UI was translated - still counts as "not named yet" */
const ENGLISH_DEFAULT_NAME = 'New Thread';

/**
 * Rolling summary of the oldest chats in a thread, produced by `ContextCompactor` so
 * long conversations still fit small (on-device) context windows. `throughUuid` and
 * `coveredCount` let the compactor verify the summary still lines up with the saved
 * chats - deleting/retrying an earlier chat makes it stale and it is rebuilt.
 */
export type ThreadContextSummary = {
  summary: string;
  /** uuid of the newest chat folded into the summary */
  throughUuid: string;
  /** Number of chats (user/assistant pairs), counted from the start of the thread, folded into the summary */
  coveredCount: number;
  updatedAt: number;
};

export type WorkspaceThreadType = {
  name: string;
  workspaceSlug: string;
  slug: string;
  createdAt: number;
  isRemote: boolean;
  remoteConfig: {
    wsSlug: string;
    connectionUrl: string;
    deviceToken: string;
    /**
     * fk slug in destination. Null only on threads imported before the remote default thread was
     * dropped - those are moved onto a real remote thread (`linkRemote`) before any remote command.
     */
    slug: string | null;
    platform: 'server' | 'desktop';
  };
  /** Check if the remote server is reachable */
  remoteServerReachable: () => Promise<boolean>;
};

export default class WorkspaceThread extends Model {
  static table = 'workspace_threads';
  /** In the UI language at the time it is read - it is stored as the name of the thread being created */
  static get defaultName(): string {
    return i18n.t('misc.new_thread');
  }
  /** Max length (ellipsis included) of an auto-generated thread name. Kept short so it fits the sidebar on small screens. */
  static autoRenameMaxLength = 20;
  static writableFields = {
    name: {
      validate: (value: string) => {
        let error = '';
        if (typeof value !== 'string') error = i18n.t('misc.validation.name_not_string');
        if (!value) error = i18n.t('misc.validation.name_required');
        if (value.length < 3) error = i18n.t('misc.validation.name_too_short', { count: 3 });
        if (value.length > 100) error = i18n.t('misc.validation.name_too_long', { count: 100 });
        return { valid: !error, error };
      },
    },
  }

  static associations = {
    workspace: { type: 'belongs_to' as const, key: 'workspace_slug' },
    // WorkspaceChats? relations are really complex so maybe do it later.
  }

  @text('name') name!: string;
  @text('slug') slug!: string;
  @text('workspace_slug') workspaceSlug!: string;
  @immutableRelation('workspaces', 'workspace_slug') workspace!: Relation<Model & WorkspaceType>;
  @field('is_remote') isRemote!: boolean;
  @json('remote_config', (json: any) => json) remoteConfig!: WorkspaceThreadType['remoteConfig'];
  @json('context_summary', (json: any) => json) contextSummary!: ThreadContextSummary | null;
  @field('unread_at') unreadAt!: number | null;
  @field('created_at') createdAt!: number;

  static log(message: any, ...args: any[]) {
    console.log(`\x1b[32m[db:WorkspaceThread]\x1b[0m`, message, ...args)
  }

  static toWorkspaceThreadObject(data: any): WorkspaceThreadType {
    const { name, slug, createdAt, workspaceSlug, isRemote = false, remoteConfig = null } = data;
    return {
      name: name,
      slug: slug,
      workspaceSlug,
      isRemote,
      remoteConfig,
      createdAt,
      remoteServerReachable: async (): Promise<boolean> => {
        if (!isRemote || !remoteConfig) return false;
        try {
          const external = new AnythingLLMExternal(remoteConfig.connectionUrl, remoteConfig.deviceToken);
          const response = await external.tokenIsApproved();
          return response;
        } catch (error) {
          return false;
        }
      },
    };
  }


  /**
  * Find the first thread by a given set of where clauses
  * @param where - An array of where clauses
  * @returns The first thread with the WorkspaceThreadType interface
  */
  static async first(where: { field: string, value: string }[] = []): Promise<WorkspaceThreadType | null> {
    const thread = await this.get(where);
    if (!thread || thread.length === 0) return null;
    return this.toWorkspaceThreadObject(thread[0]);
  }

  /**
   * Find documents by a given set of where clauses
   * @param where - An array of where clauses
   * @returns An array of documents with the DocumentType interface
   */
  static async find(where: { field: string, value: string }[] = []): Promise<WorkspaceThreadType[]> {
    const threads = await database.get(WorkspaceThread.table).query(
      where.map(({ field, value }) => Q.where(field, value))
    ).fetch();
    return threads.map((thread) => this.toWorkspaceThreadObject(thread));
  }

  /**
   * Returns watermelon db model instances by a given set of where clauses
   */
  static async get(where: { field: string, value: string }[] = []): Promise<Model[] | null> {
    const workspaceThread = await database.get(WorkspaceThread.table).query(
      where.map(({ field, value }) => Q.where(field, value))
    ).fetch();
    if (workspaceThread.length === 0) return null;
    return workspaceThread;
  }

  static async create({ workspaceSlug }: { workspaceSlug: string }): Promise<WorkspaceThreadType> {
    const slug = slugify(generateUUID());
    const parentWorkspace = await Workspace.first([{ field: 'slug', value: workspaceSlug }]);
    const creationConfig = {
      name: WorkspaceThread.defaultName,
      slug,
      workspaceSlug,
      isRemote: false,
      remoteConfig: null as any,
      createdAt: Date.now(),
    }

    // If the parent workspace is remote, create the thread in the remote workspace as well
    // If the remote instance is not reachable then we will throw an error to keep the threads from being out of sync
    if (parentWorkspace?.isRemote) {
      const externalModule = new AnythingLLMExternal(parentWorkspace.remoteConfig.connectionUrl, parentWorkspace.remoteConfig.deviceToken);
      const parentWorkspaceSlug = parentWorkspace.remoteConfig.slug;
      const { thread: fkThread } = await externalModule.sendCommand('new-thread', { workspaceSlug: parentWorkspaceSlug });
      this.log('Created thread in remote workspace', { fkThread });
      if (!fkThread) {
        showToast(i18n.t('misc.remote_thread_create_failed'));
        throw new Error('Failed to create thread in remote workspace');
      }

      creationConfig.isRemote = true;
      creationConfig.remoteConfig = {
        wsSlug: parentWorkspaceSlug,
        connectionUrl: parentWorkspace.remoteConfig.connectionUrl,
        deviceToken: parentWorkspace.remoteConfig.deviceToken,
        platform: parentWorkspace.remoteConfig.platform,
        slug: fkThread.slug,
      }
    }

    let newWorkspaceThread: any;
    await database.write(async () => {
      newWorkspaceThread = await database.get(WorkspaceThread.table).create((workspaceThread: any) => {
        workspaceThread.name = creationConfig.name;
        workspaceThread.slug = creationConfig.slug;
        workspaceThread.workspaceSlug = creationConfig.workspaceSlug;
        workspaceThread.isRemote = creationConfig.isRemote;
        workspaceThread.remoteConfig = creationConfig.remoteConfig;
        workspaceThread.createdAt = creationConfig.createdAt;
      });
    });

    this.log('WorkspaceThread created', { workspace: workspaceSlug, thread: newWorkspaceThread.slug });
    newWorkspaceThread = this.toWorkspaceThreadObject(newWorkspaceThread);
    return newWorkspaceThread;
  }

  /**
   * Points a mirrored thread that has no remote slug (a legacy mirror of the remote "default thread")
   * at a newly created remote thread. Remote commands never target the default thread: the server
   * treats a missing or unknown slug as the default thread, so a reset would wipe its history.
   * @returns the remote thread slug to send commands with
   */
  static async linkRemote(thread: WorkspaceThreadType): Promise<string> {
    if (thread.remoteConfig.slug) return thread.remoteConfig.slug;

    const external = new AnythingLLMExternal(thread.remoteConfig.connectionUrl, thread.remoteConfig.deviceToken);
    const { thread: fkThread } = await external.sendCommand('new-thread', { workspaceSlug: thread.remoteConfig.wsSlug });
    if (!fkThread?.slug) throw new Error(i18n.t('misc.remote_thread_create_failed'));

    const record = (await this.get([{ field: 'slug', value: thread.slug }]))?.[0];
    if (!record) throw new Error('Thread not found');
    const remoteConfig = { ...thread.remoteConfig, slug: fkThread.slug };
    await database.write(async () => {
      await record.update((workspaceThread: any) => {
        workspaceThread.remoteConfig = remoteConfig;
      });
    });

    this.log('Linked thread to new remote thread', { thread: thread.slug, fkThread: fkThread.slug });
    return fkThread.slug;
  }

  static async update(where: { field: string, value: string }[] = [], updates: Partial<WorkspaceThreadType>): Promise<WorkspaceThreadType | null> {
    try {
      let validatedFields: Partial<WorkspaceThreadType> = {};
      for (const [key, value] of Object.entries(updates)) {
        const validation = WorkspaceThread.writableFields[key].validate(value);
        if (!validation.valid) throw new Error(validation.error);
        validatedFields[key] = value;
      }

      const existingThread = (await this.get(where))?.[0];
      if (!existingThread) throw new Error('Thread not found');

      let updatedThread: any = existingThread;
      await database.write(async () => {
        updatedThread = await existingThread.update((thread: any) => {
          Object.assign(thread, validatedFields);
          return WorkspaceThread.toWorkspaceThreadObject(thread);
        });
      });

      this.log('updated workspace thread', { where, updates });
      return this.toWorkspaceThreadObject(updatedThread);
    } catch (error) {
      console.error('Error updating workspace thread:', error);
      return null;
    }
  }

  /**
   * Rolling context summary for a thread - null when none has been built yet.
   * Not part of `WorkspaceThreadType` on purpose: it is an inference detail, not thread metadata.
   */
  static async getContextSummary(threadSlug: string): Promise<ThreadContextSummary | null> {
    try {
      const thread = (await this.get([{ field: 'slug', value: threadSlug }]))?.[0] as (Model & { contextSummary: ThreadContextSummary | null }) | undefined;
      const summary = thread?.contextSummary ?? null;
      if (!summary?.summary || !summary.throughUuid || !summary.coveredCount) return null;
      return summary;
    } catch (error) {
      console.error('Error reading thread context summary:', error);
      return null;
    }
  }

  /**
   * Persists (or clears with `null`) the rolling context summary for a thread.
   */
  static async setContextSummary(threadSlug: string, summary: ThreadContextSummary | null): Promise<boolean> {
    try {
      const thread = (await this.get([{ field: 'slug', value: threadSlug }]))?.[0];
      if (!thread) return false;
      await database.write(async () => {
        await thread.update((record: any) => {
          record.contextSummary = summary;
        });
      });
      this.log(summary ? `saved context summary for thread ${threadSlug} (${summary.coveredCount} chats)` : `cleared context summary for thread ${threadSlug}`);
      return true;
    } catch (error) {
      console.error('Error saving thread context summary:', error);
      return false;
    }
  }

  /** Query for every thread with a reply the user has not opened yet - observe it for the unread dots */
  static unreadQuery() {
    return database.get(WorkspaceThread.table).query(Q.where('unread_at', Q.notEq(null)));
  }

  /** Flag a thread whose reply finished while it was not open. Never throws. */
  static async markUnread(threadSlug: string): Promise<void> {
    await this.setUnreadAt(threadSlug, Date.now());
  }

  /** Clear the unread flag once the thread is opened. Never throws. */
  static async markRead(threadSlug: string): Promise<void> {
    await this.setUnreadAt(threadSlug, null);
  }

  private static async setUnreadAt(threadSlug: string, unreadAt: number | null): Promise<void> {
    try {
      const thread = (await this.get([{ field: 'slug', value: threadSlug }]))?.[0] as (Model & { unreadAt: number | null }) | undefined;
      if (!thread || (thread.unreadAt ?? null) === unreadAt) return;
      await database.write(async () => {
        await thread.update((record: any) => {
          record.unreadAt = unreadAt;
        });
      });
    } catch (error) {
      console.error('Error updating thread unread flag:', error);
    }
  }

  /**
   * Rename a thread from its first prompt if the user has not named it yet.
   * Mirrors the desktop `autoRenameThread` - only runs for local (non-mirrored) threads that
   * still have the default name and have no saved chats (ie: this is the first message being sent).
   * Emits the same UI events as a manual rename so the sidebar and chat screen update.
   * @returns the updated thread or null if no rename happened
   */
  static async autoRename({ thread, prompt }: { thread: WorkspaceThreadType | null, prompt: string | null }): Promise<WorkspaceThreadType | null> {
    try {
      if (!thread || !prompt) return null;
      if (thread.isRemote) return null; // mirrored threads are named by the remote instance - leave them alone
      if (thread.name !== WorkspaceThread.defaultName && thread.name !== ENGLISH_DEFAULT_NAME) return null; // already named by the user

      const existingChats = await WorkspaceChat.find([{ field: 'workspace_thread_slug', value: thread.slug }]);
      if (existingChats.length !== 0) return null;

      const newName = truncate(prompt.replace(/\s+/g, ' ').trim(), WorkspaceThread.autoRenameMaxLength);
      if (!WorkspaceThread.writableFields.name.validate(newName).valid) return null;

      const updatedThread = await this.update(
        [{ field: 'workspace_slug', value: thread.workspaceSlug }, { field: 'slug', value: thread.slug }],
        { name: newName }
      );
      if (!updatedThread) return null;

      uiStore.emitter.emit('workspaceUpdate', {
        type: 'rename-thread',
        details: { workspaceSlug: thread.workspaceSlug, threadSlug: thread.slug, newName },
      });
      uiStore.emitter.emit('workspaceThreadPageInfo', { type: 'update', details: { thread: updatedThread } });
      this.log('auto-renamed thread', { thread: thread.slug, newName });
      return updatedThread;
    } catch (error) {
      console.error('Error auto-renaming workspace thread:', error);
      return null;
    }
  }

  /**
   * Delete threads matching the where clauses. Every chat in those threads (and the generated
   * files those chats produced) is removed as well so nothing is orphaned.
   */
  static async delete(where: { field: string, value: string }[] = []): Promise<any> {
    try {
      const threadSlugs: string[] = await database.write(async () => {
        const workspaceThread = await database.get(WorkspaceThread.table).query(
          where.map(({ field, value }) => Q.where(field, value))
        ).fetch() as (Model & WorkspaceThreadType)[];
        if (workspaceThread.length === 0) return [];

        this.log(`deleting ${workspaceThread.length} workspace threads`);
        await database.batch(workspaceThread.map((thread) => thread.prepareDestroyPermanently()));
        this.log(`deleted ${workspaceThread.length} workspace threads`);
        return workspaceThread.map((thread) => thread.slug);
      });

      for (const slug of threadSlugs) {
        // A reply still generating for this thread would otherwise be saved into a thread that no longer exists.
        ActiveChatTurns.abort(slug);
        await WorkspaceChat.delete([{ field: 'workspace_thread_slug', value: slug }]);
        // Full-context documents only ever applied to this thread - nothing else can reach them now.
        await Document.delete([{ field: 'thread_slug', value: slug }], true);
      }
      return true;
    } catch (error) {
      console.error('Error deleting workspace thread:', error);
      return false;
    }
  }

  static async deleteAll() {
    const threads = await this.get();
    if (!threads || threads.length === 0) return true;
    ActiveChatTurns.abortWhere(() => true);
    await database.write(async () => {
      this.log(`deleting ${threads.length} threads`);
      await database.batch(threads.map((thread) => thread.prepareDestroyPermanently()));
    });
    return true;
  }

  /**
  * Create a workspace thread without the default values
  * @param data - The data to create the workspace with
  * @returns The created workspace
  */
  static async directCreate(data: Partial<WorkspaceThreadType>): Promise<WorkspaceThread> {
    let newWorkspaceThread: any;
    await database.write(async () => {
      newWorkspaceThread = await database.get(WorkspaceThread.table).create((workspaceThread: any) => {
        Object.assign(workspaceThread, data);
        if (!workspaceThread.name) workspaceThread.name = WorkspaceThread.defaultName;
        if (!workspaceThread.slug) workspaceThread.slug = generateUUID();
        if (!workspaceThread.workspaceSlug) workspaceThread.workspaceSlug = data.workspaceSlug;
        if (!workspaceThread.isRemote) workspaceThread.isRemote = data.isRemote ?? false;
        if (!workspaceThread.remoteConfig) workspaceThread.remoteConfig = data.remoteConfig ?? null;
        workspaceThread.created_at = Date.now();
      });
    });
    newWorkspaceThread = this.toWorkspaceThreadObject(newWorkspaceThread);
    return newWorkspaceThread;
  }
}
