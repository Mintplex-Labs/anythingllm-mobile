import TokenManager from '@/utils/tiktoken';
import { parseThinkingParts } from '@/utils/chat';
import { isAbortError } from '@/utils/chat/abort';

/** The share of the model's context window one piece of the conversation may fill. */
const TRANSCRIPT_WINDOW_SHARE = 0.6;

/**
 * How large a summary may be: a share of the model's context window, within fixed bounds. A summary
 * is extended every time the chat is compacted again, so without a limit it would grow until it
 * fills the window it was meant to free.
 */
const SUMMARY_WINDOW_SHARE = 0.1;
const MIN_SUMMARY_TOKENS = 200;
const MAX_SUMMARY_TOKENS = 2_000;
/** Words to ask the model for per token of budget, leaving a margin. */
const WORDS_PER_TOKEN = 0.6;

export type SummaryMessage = { role: 'system' | 'user'; content: string };

export type SummarizedChat = { prompt: string; response: { textResponse: string } };

export class CompactionCancelled extends Error {
  constructor() {
    super('Compaction was cancelled.');
    this.name = 'CompactionCancelled';
  }
}

function summarySystemPrompt(maxWords: number): string {
  return `You summarize a conversation between a user and an AI assistant, so that the conversation can go on without its full history.

Write a concise summary that keeps:
- what the user wants and why
- the key facts, decisions and conclusions that were reached
- names, numbers, files, links and other specifics that later messages may refer to
- anything that is unfinished or that the user asked to be done next

The summary must be under ${maxWords} words. When there is more than fits, keep what matters most for continuing the conversation and drop the oldest and least important details.

Write only the summary, as plain text or short markdown. Do not answer or continue the conversation, do not add commentary and do not invent details.`;
}

/** The most tokens a summary may have for a model with this context window. */
export function summaryTokenBudget(contextWindow: number): number {
  const share = Math.floor(contextWindow * SUMMARY_WINDOW_SHARE);
  return Math.min(Math.max(share, MIN_SUMMARY_TOKENS), MAX_SUMMARY_TOKENS);
}

/** The model's reasoning is never part of a summary or a transcript. */
function withoutThinking(text: string): string {
  return parseThinkingParts(String(text ?? '')).nonThinkingText.trim();
}

/** The chats as text, one entry per chat. Attachments and reasoning are left out. */
function transcriptEntries(chats: SummarizedChat[]): string[] {
  return chats.map(
    ({ prompt, response }) => `User: ${prompt}\n\nAssistant: ${withoutThinking(String(response?.textResponse ?? ''))}`
  );
}

function cutShort(tokenManager: TokenManager, tokens: number[], limit: number): string {
  return `${tokenManager.bytesFromTokens(tokens.slice(0, limit) as any)}\n[...cut short]`;
}

/**
 * Groups the transcript into pieces that each fit the token budget. An entry that is over the budget
 * by itself is cut to fit.
 */
function transcriptPieces(entries: string[], tokenManager: TokenManager, tokenBudget: number): string[] {
  const pieces: string[] = [];
  let current: string[] = [];
  let currentTokens = 0;
  for (const entry of entries) {
    let text = entry;
    let tokens = tokenManager.tokensFromString(text);
    if (tokens.length > tokenBudget) {
      text = cutShort(tokenManager, tokens, tokenBudget);
      tokens = tokens.slice(0, tokenBudget);
    }
    if (current.length > 0 && currentTokens + tokens.length > tokenBudget) {
      pieces.push(current.join('\n\n'));
      current = [];
      currentTokens = 0;
    }
    current.push(text);
    currentTokens += tokens.length;
  }
  if (current.length > 0) pieces.push(current.join('\n\n'));
  return pieces;
}

function summaryRequest(transcript: string, previousSummary: string | null = null): string {
  if (!previousSummary) return `<conversation>\n${transcript}\n</conversation>\n\nSummarize the conversation above.`;
  return `The conversation up to this point was already summarized:\n<previous_summary>\n${previousSummary}\n</previous_summary>\n\nIt then went on:\n<conversation>\n${transcript}\n</conversation>\n\nWrite one summary that covers both the previous summary and the conversation above. It replaces the previous summary, so it must stay within the word limit.`;
}

/**
 * Summarizes chats with the given completion function. A conversation that does not fit the model's
 * context window is summarized piece by piece, each completion extending the summary of the one
 * before it. The summary never grows past `summaryTokenBudget`, however many times a chat is compacted.
 *
 * Aborting `signal` ends the whole run, not only the completion that is streaming: a completion that
 * was stopped may still return the text it had so far, and a summary made from that must never be saved.
 * @returns the summary, without any reasoning of the model
 * @throws {CompactionCancelled} when `signal` was aborted
 */
export async function summarizeChats({
  complete,
  contextWindow,
  chats,
  previousSummary = null,
  signal = null,
  onStep = () => { },
}: {
  complete: (messages: SummaryMessage[]) => Promise<string>;
  contextWindow: number;
  /** Oldest first */
  chats: SummarizedChat[];
  /** The summary these chats follow */
  previousSummary?: string | null;
  signal?: AbortSignal | null;
  /** Called before each completion */
  onStep?: (step: number, steps: number) => void;
}): Promise<string> {
  try {
    const tokenManager = new TokenManager();
    const tokenBudget = summaryTokenBudget(contextWindow);
    const systemPrompt = summarySystemPrompt(Math.floor(tokenBudget * WORDS_PER_TOKEN));
    const pieces = transcriptPieces(
      transcriptEntries(chats),
      tokenManager,
      Math.floor(contextWindow * TRANSCRIPT_WINDOW_SHARE),
    );

    /** One completion of the run, checked for a stop before its text is used. */
    const ask = async (userPrompt: string): Promise<string> => {
      if (signal?.aborted) throw new CompactionCancelled();
      const text = await complete([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ]);
      if (signal?.aborted) throw new CompactionCancelled();

      const summary = withoutThinking(text);
      if (!summary) throw new Error('The model did not return a summary.');
      return summary;
    };

    /**
     * Holds a summary to the token budget. The word limit in the prompt is a request the model can
     * ignore, so a summary that is over it is sent back once to be shortened, and cut if that did
     * not work either.
     */
    const withinBudget = async (summary: string): Promise<string> => {
      if (tokenManager.countFromString(summary) <= tokenBudget) return summary;

      const shortened = await ask(
        `<summary>\n${summary}\n</summary>\n\nThis summary is over the word limit. Rewrite it within the limit.`
      );
      const tokens = tokenManager.tokensFromString(shortened);
      if (tokens.length <= tokenBudget) return shortened;
      return cutShort(tokenManager, tokens, tokenBudget);
    };

    let summary = previousSummary || null;
    for (const [index, piece] of pieces.entries()) {
      onStep(index + 1, pieces.length);
      summary = await withinBudget(await ask(summaryRequest(piece, summary)));
    }
    if (!summary) throw new Error('The model did not return a summary.');
    return summary;
  } catch (error) {
    if (error instanceof CompactionCancelled) throw error;
    if (signal?.aborted || isAbortError(error)) throw new CompactionCancelled();
    throw error;
  }
}
