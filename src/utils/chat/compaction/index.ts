import type { DynamicChatMessage } from '@/screens/WorkspaceChat/ChatHistory';
import type { WorkspaceType } from '@/database/models/Workspace';
import type { WorkspaceThreadType } from '@/database/models/WorkspaceThread';
import type { LLMProvider } from '@/utils/AiProviders';
import WorkspaceChat from '@/database/models/WorkspaceChat';
import WorkspaceChatSummary, { type ChatSummaryType } from '@/database/models/WorkspaceChatSummary';
import ActiveChatTurns from '@/utils/chat/activeTurns';
import TokenManager from '@/utils/tiktoken';
import ActiveCompactions from './registry';
import { CompactionCancelled, summarizeChats } from './summarize';

/** Share of the context window at which the usage ring and text turn orange. */
export const NEARLY_FULL_AT = 0.8;
/** Share of the context window at which the user is offered to compact the chat. */
export const COMPACT_OFFERED_AT = 0.85;
/** Window the summary is sized for when the provider cannot tell its own. */
export const FALLBACK_CONTEXT_WINDOW = 8192;

/**
 * Whether a message runs the /compact command. Mirrors how built-in commands are matched, so
 * /compact-foo is left alone.
 */
export function isCompactCommand(text: string = ''): boolean {
  return /^\/compact(?![a-z0-9_-])/i.test(String(text));
}

/**
 * The chats (oldest first) the summary does not cover: those after its last chat. All chats when
 * there is no summary or its last chat is not in the list.
 */
export function chatsAfterSummary<T extends { uuid?: string }>(chats: T[], summary: { lastChatUuid: string } | null | undefined): T[] {
  if (!summary) return chats;
  const index = chats.findIndex((chat) => chat.uuid === summary.lastChatUuid);
  if (index === -1) return chats;
  return chats.slice(index + 1);
}

/**
 * The chats that got a reply. A prompt that failed or was never answered is not worth a summary,
 * and it carries nothing for the model to remember.
 */
export function answeredChats<T extends { prompt?: unknown; response?: { textResponse?: unknown; error?: boolean } | null }>(chats: T[]): T[] {
  return chats.filter((chat) =>
    typeof chat.prompt === 'string'
    && typeof chat.response?.textResponse === 'string'
    && chat.response.textResponse.length > 0
    && !chat.response.error
  );
}

/** What the chat list shows where a thread was compacted, or at its end while it is being compacted. */
export type CompactionMarker = {
  type: 'compaction';
  /** Unique next to chat uuids */
  uuid: string;
  /** The saved summary. Null while it is being written. */
  summary: ChatSummaryType | null;
  /** Progress of a summary being written, when it takes more than one step */
  step?: number;
  steps?: number;
};

export type ChatListItem = DynamicChatMessage | CompactionMarker;

export function isCompactionMarker(item: ChatListItem | null | undefined): item is CompactionMarker {
  return (item as CompactionMarker | null | undefined)?.type === 'compaction';
}

/** The marker shown at the end of the chat list while the thread is being compacted. One thread is compacted at a time, so its uuid is fixed. */
export function pendingCompactionMarker(step: number = 0, steps: number = 0): CompactionMarker {
  return { type: 'compaction', uuid: 'chat-compaction-pending', summary: null, step, steps };
}

/**
 * Puts a marker for each summary into the chat list, right after the chat it was made below
 * (`markerChatUuid`, or else its last chat). Summaries whose chat is not in the list are left out.
 */
export function withSummaryMarkers(chats: DynamicChatMessage[], summaries: ChatSummaryType[]): ChatListItem[] {
  if (summaries.length === 0) return chats;
  const markersByChat = new Map<string, CompactionMarker[]>();
  for (const summary of summaries) {
    const chatUuid = summary.markerChatUuid ?? summary.lastChatUuid;
    const markers = markersByChat.get(chatUuid) ?? [];
    markers.push({ type: 'compaction', uuid: `chat-compaction-${summary.uuid}`, summary });
    markersByChat.set(chatUuid, markers);
  }

  const items: ChatListItem[] = [];
  for (const chat of chats) {
    items.push(chat);
    const markers = chat.uuid ? markersByChat.get(chat.uuid) : undefined;
    if (markers) items.push(...markers);
  }
  return items;
}

export type CompactionOutcome =
  | { status: 'compacted'; summary: ChatSummaryType }
  /** No answered chats since the last summary (or at all, when `alreadyCompacted` is false) */
  | { status: 'nothing'; alreadyCompacted: boolean }
  /** A reply or another compaction holds this thread or this provider instance */
  | { status: 'busy'; reason: 'replying' | 'compacting' }
  | { status: 'cancelled' }
  | { status: 'failed'; error: string };

/** Token estimate of chats as the user/assistant messages they are sent as. */
export function chatTokenEstimate(chats: { prompt?: unknown; response?: { textResponse?: unknown } | null }[]): number {
  if (chats.length === 0) return 0;
  const messages = chats.flatMap((chat) => [
    { content: String(chat.prompt ?? '') },
    { content: String(chat.response?.textResponse ?? '') },
  ]);
  return new TokenManager().statsFrom(messages as any);
}

/** What holds the thread or the provider instance right now, if anything. */
function busyReason(threadSlug: string, provider: unknown): 'replying' | 'compacting' | null {
  // The on-device model may be summarizing this thread on its own - the same chats must not be summarized twice.
  if (ActiveCompactions.get(threadSlug)) return 'compacting';
  const holds = (entry: { threadSlug: string; provider: unknown }) => entry.threadSlug === threadSlug || (!!provider && entry.provider === provider);
  if (ActiveChatTurns.all().some(holds)) return 'replying';
  return ActiveCompactions.all().some(holds) ? 'compacting' : null;
}

/**
 * Runs /compact on a thread: the provider summarizes the chats since the last summary (on top of it)
 * and the summary is saved. From then on the summarized chats are still shown, but only the summary
 * and the chats after it are sent to the model (see `BaseOpenAILikeProvider.buildPrompt`).
 *
 * Nothing is saved when it is stopped (`ActiveCompactions.get(slug).abort()`), however far it got.
 * Never throws.
 */
export async function compactThread({ workspace, thread, provider }: {
  workspace: WorkspaceType;
  thread: WorkspaceThreadType;
  provider: LLMProvider;
}): Promise<CompactionOutcome> {
  const busy = busyReason(thread.slug, provider);
  if (busy) return { status: 'busy', reason: busy };

  const controller = new AbortController();
  let registered = false;
  try {
    const previous = await WorkspaceChatSummary.latest(thread.slug);
    const chats = chatsAfterSummary(
      await WorkspaceChat.find(
        [{ field: 'workspace_thread_slug', value: thread.slug }],
        [{ field: 'created_at', direction: 'asc' }],
      ),
      previous,
    );
    const answered = answeredChats(chats);
    if (answered.length === 0) return { status: 'nothing', alreadyCompacted: !!previous };

    // Something may have claimed the thread or provider while the chats were loading.
    const busyNow = busyReason(thread.slug, provider);
    if (busyNow) return { status: 'busy', reason: busyNow };
    ActiveCompactions.begin({ threadSlug: thread.slug, kind: 'manual', provider, step: 0, steps: 0, abort: () => controller.abort() });
    registered = true;

    provider.attachWorkspaceToProvider(workspace);
    const contextWindow = (await provider.contextWindow()) ?? FALLBACK_CONTEXT_WINDOW;
    const text = await summarizeChats({
      complete: (messages) => provider.utilityCompletion(messages, { signal: controller.signal }),
      contextWindow,
      chats: answered.map((chat) => ({ prompt: chat.prompt, response: { textResponse: chat.response.textResponse } })),
      previousSummary: previous?.summary ?? null,
      signal: controller.signal,
      onStep: (step, steps) => ActiveCompactions.progress(thread.slug, step, steps),
    });
    if (controller.signal.aborted) return { status: 'cancelled' };

    const summary = await WorkspaceChatSummary.create({
      workspaceSlug: workspace.slug,
      threadSlug: thread.slug,
      summary: text,
      lastChatUuid: chats[chats.length - 1].uuid,
      markerChatUuid: null,
      chatCount: (previous?.chatCount ?? 0) + answered.length,
      originalTokens: (previous?.originalTokens ?? 0) + chatTokenEstimate(answered),
      summaryTokens: new TokenManager().countFromString(text),
    });
    return { status: 'compacted', summary };
  } catch (error) {
    if (error instanceof CompactionCancelled || controller.signal.aborted) return { status: 'cancelled' };
    const message = error instanceof Error ? error.message : String(error);
    console.error('[compactThread]', message);
    return { status: 'failed', error: message };
  } finally {
    if (registered) ActiveCompactions.end(thread.slug);
  }
}
