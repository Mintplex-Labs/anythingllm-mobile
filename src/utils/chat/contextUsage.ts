import type { WorkspaceType } from '@/database/models/Workspace';
import type { WorkspaceThreadType } from '@/database/models/WorkspaceThread';
import type { LLMProvider } from '@/utils/AiProviders';
import BaseOpenAILikeProvider from '@/utils/AiProviders/baseOpenAILikeProvider';
import Document from '@/database/models/Document';
import WorkspaceChat, { type WorkspaceChatType } from '@/database/models/WorkspaceChat';
import WorkspaceChatSummary, { type ChatSummaryType } from '@/database/models/WorkspaceChatSummary';
import { estimateTokens } from '@/utils/documents/fullContext';
import TokenManager from '@/utils/tiktoken';
import { answeredChats, chatsAfterSummary } from './compaction';

export type ContextUsage = {
  /** Estimated tokens in the context window */
  total: number;
  /** The parts of the total, which always add up to it */
  breakdown: {
    /** The system prompt, with the summary of a compacted thread */
    system: number;
    /** Tool definitions sent with the last reply */
    tools: number;
    /** The chat messages */
    chat: number;
    /** Documents sent in full */
    files: number;
    /** What was sent but cannot be told apart: tool results, retrieved chunks, memories, images */
    other: number;
  };
};

/** What `TokenManager.statsFrom` adds per message, and once per list. */
const TOKENS_PER_MESSAGE = 3;
const TOKENS_PER_LIST = 5;

const MAX_CACHED_CHATS = 5_000;
/** Token counts of chat prompts and replies, so a chat is tokenized once and not after every reply. */
const chatTokenCache = new Map<string, number>();
/** Token estimates of full-context documents by uuid, so their text is not read off disk every time. */
const documentTokenCache = new Map<string, number>();

function chatContentTokens(tokenManager: TokenManager, chat: WorkspaceChatType): number {
  const prompt = String(chat.prompt ?? '');
  const reply = String(chat.response?.textResponse ?? '');
  const key = `${chat.uuid}:${prompt.length}:${reply.length}`;
  const cached = chatTokenCache.get(key);
  if (cached !== undefined) return cached;
  const tokens = tokenManager.countFromString(prompt) + tokenManager.countFromString(reply);
  if (chatTokenCache.size >= MAX_CACHED_CHATS) chatTokenCache.clear();
  chatTokenCache.set(key, tokens);
  return tokens;
}

/** Same total as `TokenManager.statsFrom` over the chats' user/assistant messages, from cached counts. */
function historyTokens(tokenManager: TokenManager, chats: WorkspaceChatType[]): number {
  if (chats.length === 0) return 0;
  const content = chats.reduce((sum, chat) => sum + chatContentTokens(tokenManager, chat), 0);
  return content + chats.length * 2 * TOKENS_PER_MESSAGE + TOKENS_PER_LIST;
}

/**
 * The usage recorded for a saved chat: the size of the context window after it (everything sent plus
 * the reply). Replies with tool calls make several completions and store the size of the last one as
 * `context_tokens`; older rows only have `prompt_tokens`. Zeros when nothing was recorded.
 */
export function reportedUsage(chat: Pick<WorkspaceChatType, 'response'> | null | undefined): { contextTokens: number; toolTokens: number } {
  const metrics: Record<string, unknown> = (chat?.response?.metrics as any) ?? {};
  const toolTokens = Number(metrics.tool_tokens) || 0;
  const contextTokens = Number(metrics.context_tokens) || 0;
  if (contextTokens > 0) return { contextTokens, toolTokens };

  const promptTokens = Number(metrics.prompt_tokens) || 0;
  if (promptTokens <= 0) return { contextTokens: 0, toolTokens };
  return { contextTokens: promptTokens + (Number(metrics.completion_tokens) || 0), toolTokens };
}

/**
 * Fits the counted parts into a recorded total. The counts are estimates and the real prompt may have
 * been trimmed to fit, so no part may take more than what is left of the total, in the order system,
 * tools, chat, files. What is left over is `other`.
 */
export function fitBreakdown(total: number, counted: { system: number; tools: number; chat: number; files: number }): ContextUsage['breakdown'] {
  let remaining = Math.max(0, total);
  const take = (tokens: number) => {
    const taken = Math.min(Math.max(0, tokens), remaining);
    remaining -= taken;
    return taken;
  };
  return {
    system: take(counted.system),
    tools: take(counted.tools),
    chat: take(counted.chat),
    files: take(counted.files),
    other: remaining,
  };
}

/**
 * Token estimates of the documents sent in full in this thread, with when each was attached.
 * Only reads document text for documents it has not estimated before.
 */
async function fullContextDocumentTokens(workspaceSlug: string, threadSlug: string): Promise<{ tokens: number; createdAt: number }[]> {
  const records = (await Document.find([{ field: 'workspace_slug', value: workspaceSlug }]))
    .filter((document) => Document.isFullContext(document) && Document.appliesToThread(document, threadSlug));
  if (records.length === 0) return [];

  if (records.some((document) => !documentTokenCache.has(document.uuid))) {
    const documents = await Document.fullContextDocumentsFor(workspaceSlug, threadSlug);
    for (const document of documents) documentTokenCache.set(document.uuid, estimateTokens(document.content));
  }
  return records
    .filter((document) => documentTokenCache.has(document.uuid))
    .map((document) => ({ tokens: documentTokenCache.get(document.uuid)!, createdAt: Number(document.createdAt) || 0 }));
}

/**
 * Estimates how many tokens of the context window the thread uses, and what for.
 *
 * The parts are counted with tiktoken whatever the model. When the newest chat since the last summary
 * recorded its usage, that is the total, plus any document attached since: the counted parts are
 * fit into it and the rest is `other`. Without recorded usage (new chat, or the provider reported
 * nothing) the total is the sum of the counted parts.
 * Memories are not looked up: that would mark them as used.
 * @returns null when the estimate could not be made
 */
export async function estimateContextUsage({ workspace, thread, provider, summary: knownSummary }: {
  workspace: WorkspaceType;
  thread: WorkspaceThreadType;
  provider: LLMProvider | null;
  /** The thread's newest summary (null: it has none), when the caller has already looked it up */
  summary?: ChatSummaryType | null;
}): Promise<ContextUsage | null> {
  try {
    // A compacted thread is sent as its summary, in the system prompt, and the chats after it. The
    // usage recorded for chats before the summary no longer says anything about the window.
    const summary = knownSummary === undefined ? await WorkspaceChatSummary.latest(thread.slug) : knownSummary;
    const chats = chatsAfterSummary(
      await WorkspaceChat.find(
        [{ field: 'workspace_thread_slug', value: thread.slug }],
        [{ field: 'created_at', direction: 'asc' }],
      ),
      summary,
    );

    const tokenManager = new TokenManager();
    const systemPrompt = provider
      ? provider.defaultSystemMessage(summary?.summary ?? null)
      : [
        workspace.systemPrompt || BaseOpenAILikeProvider.DEFAULT_SYSTEM_MESSAGE,
        ...(summary?.summary ? [`Summary of the conversation so far (earlier messages are not shown):\n${summary.summary}`] : []),
      ].join('\n\n');
    const documents = provider?.isExternalProvider ? await fullContextDocumentTokens(workspace.slug, thread.slug) : [];
    const counted = {
      system: tokenManager.countFromString(systemPrompt),
      chat: historyTokens(tokenManager, answeredChats(chats)),
      files: documents.reduce((sum, document) => sum + document.tokens, 0),
    };

    // A reply that was stopped has no usage, so look back for one that has.
    const lastChat = [...chats].reverse().find((chat) => reportedUsage(chat).contextTokens > 0) ?? null;
    const { contextTokens, toolTokens } = reportedUsage(lastChat);
    if (!lastChat || contextTokens <= 0) {
      return {
        total: counted.system + counted.chat + counted.files,
        breakdown: { ...counted, tools: 0, other: 0 },
      };
    }

    const newFileTokens = documents
      .filter((document) => document.createdAt > lastChat.createdAt)
      .reduce((sum, document) => sum + document.tokens, 0);
    const total = contextTokens + newFileTokens;
    return { total, breakdown: fitBreakdown(total, { ...counted, tools: toolTokens }) };
  } catch (error) {
    console.error('Failed to estimate context usage:', error);
    return null;
  }
}
