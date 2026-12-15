import { field, text } from '@nozbe/watermelondb/decorators';
import { database } from '@/database';
import { Q, Model } from '@nozbe/watermelondb';
import { generateUUID } from '@/utils/constants';
import TokenManager from '@/utils/tiktoken';
import type { ThreadContextSummary } from './WorkspaceThread';

export type ChatSummaryType = {
  uuid: string;
  workspaceSlug: string;
  threadSlug: string;
  /** What the model wrote to stand in for the chats */
  summary: string;
  /** Chats of the thread up to and including this one are summarized */
  lastChatUuid: string;
  /** Chat the UI shows the marker below, when that is not `lastChatUuid` */
  markerChatUuid: string | null;
  /** How many chats the summary stands in for */
  chatCount: number;
  /** Token estimate of those chats */
  originalTokens: number;
  /** Token estimate of the summary */
  summaryTokens: number;
  createdAt: number;
};

/**
 * Summaries made by /compact and by on-device auto compaction. A thread can be compacted more than
 * once: each summary also covers the one before it, so only the newest is sent to the model. The
 * older ones are kept so the chat can show where each compaction happened.
 */
export default class WorkspaceChatSummary extends Model {
  static table = 'workspace_chat_summaries';

  @text('uuid') uuid!: string;
  @text('workspace_slug') workspaceSlug!: string;
  @text('thread_slug') threadSlug!: string;
  @field('summary') summary!: string;
  @text('last_chat_uuid') lastChatUuid!: string;
  @field('marker_chat_uuid') markerChatUuid!: string | null;
  @field('chat_count') chatCount!: number;
  @field('original_tokens') originalTokens!: number;
  @field('summary_tokens') summaryTokens!: number;
  @field('created_at') createdAt!: number;

  /** Legacy migrations in flight by thread, so lookups that run at the same time migrate once. */
  private static migrations = new Map<string, Promise<ChatSummaryType[]>>();

  static log(message: any, ...args: any[]) {
    console.log(`\x1b[32m[db:WorkspaceChatSummary]\x1b[0m`, message, ...args);
  }

  static toChatSummaryObject(data: any): ChatSummaryType {
    return {
      uuid: data.uuid,
      workspaceSlug: data.workspaceSlug,
      threadSlug: data.threadSlug,
      summary: data.summary ?? '',
      lastChatUuid: data.lastChatUuid,
      markerChatUuid: data.markerChatUuid || null,
      chatCount: Number(data.chatCount) || 0,
      originalTokens: Number(data.originalTokens) || 0,
      summaryTokens: Number(data.summaryTokens) || 0,
      createdAt: Number(data.createdAt) || 0,
    };
  }

  static async create(data: Omit<ChatSummaryType, 'uuid' | 'createdAt'>, createdAt: number = Date.now()): Promise<ChatSummaryType> {
    let record: any;
    await database.write(async () => {
      record = await database.get(WorkspaceChatSummary.table).create((summary: any) => {
        summary.uuid = generateUUID();
        summary.workspaceSlug = data.workspaceSlug;
        summary.threadSlug = data.threadSlug;
        summary.summary = String(data.summary);
        summary.lastChatUuid = data.lastChatUuid;
        summary.markerChatUuid = data.markerChatUuid && data.markerChatUuid !== data.lastChatUuid ? data.markerChatUuid : null;
        summary.chatCount = Number(data.chatCount) || 0;
        summary.originalTokens = Number(data.originalTokens) || 0;
        summary.summaryTokens = Number(data.summaryTokens) || 0;
        summary.createdAt = createdAt;
      });
    });
    this.log(`saved summary of ${data.chatCount} chats for thread ${data.threadSlug}`);
    return this.toChatSummaryObject(record);
  }

  /**
   * The summaries of a thread that still apply, oldest first.
   *
   * A summary applies for as long as the last chat it covers is in the thread. When that chat is gone
   * (deleted, retried, edited) the summary describes a conversation that no longer exists, so it is
   * deleted here instead of by every place that can remove chats. Never throws.
   */
  static async forThread(threadSlug: string): Promise<ChatSummaryType[]> {
    if (!threadSlug) return [];
    try {
      const records = await database.get(WorkspaceChatSummary.table).query(
        Q.where('thread_slug', threadSlug),
        Q.sortBy('created_at', Q.asc),
      ).fetch() as (Model & ChatSummaryType)[];
      if (records.length === 0) return this.migrateLegacySummary(threadSlug);

      const liveChatUuids = await this.existingChatUuids(threadSlug, records.map((record) => record.lastChatUuid));
      const stale = records.filter((record) => !liveChatUuids.has(record.lastChatUuid));
      if (stale.length > 0) {
        // Lookups run side by side (the chat list, the usage ring, a prompt being built) and each sees
        // the same stale rows. Writes run one at a time, so fetch again inside this one and destroy
        // only what an earlier lookup has not already destroyed.
        await database.write(async () => {
          const remaining = await database.get(WorkspaceChatSummary.table).query(
            Q.where('uuid', Q.oneOf(stale.map((record) => record.uuid))),
          ).fetch();
          if (remaining.length > 0) await database.batch(remaining.map((record) => record.prepareDestroyPermanently()));
        });
        this.log(`deleted ${stale.length} summaries of thread ${threadSlug} whose chats are gone`);
      }
      return records
        .filter((record) => liveChatUuids.has(record.lastChatUuid))
        .map((record) => this.toChatSummaryObject(record));
    } catch (error) {
      console.error('Error reading thread summaries:', error);
      return [];
    }
  }

  /** The summary that is sent to the model in place of the chats it covers - null when the thread is not compacted */
  static async latest(threadSlug: string): Promise<ChatSummaryType | null> {
    const summaries = await this.forThread(threadSlug);
    return summaries[summaries.length - 1] ?? null;
  }

  /** Which of `uuids` are chats that still exist in the thread */
  private static async existingChatUuids(threadSlug: string, uuids: string[]): Promise<Set<string>> {
    const unique = Array.from(new Set(uuids.filter(Boolean)));
    if (unique.length === 0) return new Set();
    const chats = await database.get('workspace_chats').query(
      Q.where('workspace_thread_slug', threadSlug),
      Q.where('uuid', Q.oneOf(unique)),
    ).fetch() as (Model & { uuid: string })[];
    return new Set(chats.map((chat) => chat.uuid));
  }

  /**
   * Threads compacted on-device before this table existed keep their rolling summary in
   * `workspace_threads.context_summary`. It becomes a row here when it still lines up with the chats;
   * the column is cleared either way.
   */
  private static migrateLegacySummary(threadSlug: string): Promise<ChatSummaryType[]> {
    const running = this.migrations.get(threadSlug);
    if (running) return running;
    const migration = this.migrateLegacySummaryNow(threadSlug).finally(() => this.migrations.delete(threadSlug));
    this.migrations.set(threadSlug, migration);
    return migration;
  }

  private static async migrateLegacySummaryNow(threadSlug: string): Promise<ChatSummaryType[]> {
    const thread = (await database.get('workspace_threads').query(Q.where('slug', threadSlug)).fetch())[0] as
      (Model & { workspaceSlug: string; contextSummary: ThreadContextSummary | null }) | undefined;
    const legacy = thread?.contextSummary ?? null;
    if (!thread || !legacy) return [];

    const valid = !!legacy.summary && !!legacy.throughUuid
      && (await this.existingChatUuids(threadSlug, [legacy.throughUuid])).has(legacy.throughUuid);
    await database.write(async () => {
      await thread.update((record: any) => {
        record.contextSummary = null;
      });
    });
    if (!valid) {
      this.log(`cleared the legacy context summary of thread ${threadSlug} - its chats are gone`);
      return [];
    }

    const summary = await this.create({
      workspaceSlug: thread.workspaceSlug,
      threadSlug,
      summary: legacy.summary,
      lastChatUuid: legacy.throughUuid,
      markerChatUuid: null,
      chatCount: Number(legacy.coveredCount) || 0,
      originalTokens: 0,
      summaryTokens: new TokenManager().countFromString(legacy.summary),
    }, Number(legacy.updatedAt) || Date.now());
    this.log(`moved the legacy context summary of thread ${threadSlug} into a summary row`);
    return [summary];
  }

  /**
   * Delete the summaries matching the where clauses.
   * @returns True if summaries were deleted, false otherwise
   */
  static async delete(where: { field: string; value: string }[] = []): Promise<boolean> {
    try {
      return await database.write(async () => {
        const records = await database.get(WorkspaceChatSummary.table).query(
          where.map(({ field: column, value }) => Q.where(column, value))
        ).fetch();
        if (records.length === 0) return false;
        await database.batch(records.map((record) => record.prepareDestroyPermanently()));
        this.log(`deleted ${records.length} summaries`);
        return true;
      });
    } catch (error) {
      console.error('Error deleting thread summaries:', error);
      return false;
    }
  }

  static async deleteAll(): Promise<boolean> {
    try {
      const records = await database.get(WorkspaceChatSummary.table).query().fetch();
      if (records.length === 0) return true;
      await database.write(async () => {
        this.log(`deleting ${records.length} summaries`);
        await database.batch(records.map((record) => record.prepareDestroyPermanently()));
      });
      return true;
    } catch (error) {
      console.error('Error deleting all thread summaries:', error);
      return false;
    }
  }
}
