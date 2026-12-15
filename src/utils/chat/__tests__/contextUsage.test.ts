jest.mock('@/utils/chat', () => ({
  parseThinkingParts: (text: string) => ({ nonThinkingText: text.trim(), thinkingText: '', isCompleteThought: false }),
}));
jest.mock('@/utils/AiProviders/baseOpenAILikeProvider', () => ({
  __esModule: true,
  default: { DEFAULT_SYSTEM_MESSAGE: 'You are a helpful assistant.' },
}));
jest.mock('@/database/models/WorkspaceChat', () => ({ __esModule: true, default: { find: jest.fn() } }));
jest.mock('@/database/models/WorkspaceChatSummary', () => ({ __esModule: true, default: { latest: jest.fn() } }));
jest.mock('@/database/models/Document', () => ({
  __esModule: true,
  default: {
    find: jest.fn(),
    fullContextDocumentsFor: jest.fn(),
    isFullContext: (document: any) => !document.vectorBoxIds?.length,
    appliesToThread: (document: any, threadSlug: string) => !document.threadSlug || document.threadSlug === threadSlug,
  },
}));

import WorkspaceChat from '@/database/models/WorkspaceChat';
import WorkspaceChatSummary from '@/database/models/WorkspaceChatSummary';
import Document from '@/database/models/Document';
import TokenManager from '@/utils/tiktoken';
import { estimateContextUsage, fitBreakdown, reportedUsage } from '../contextUsage';

const mockFind = WorkspaceChat.find as jest.Mock;
const mockLatest = WorkspaceChatSummary.latest as jest.Mock;
const mockDocumentFind = Document.find as jest.Mock;
const mockFullContext = Document.fullContextDocumentsFor as jest.Mock;

const chat = (uuid: string, createdAt: number, metrics: Record<string, number> = {}) => ({
  uuid,
  prompt: `question ${uuid}`,
  response: { textResponse: `answer ${uuid}`, metrics },
  createdAt,
}) as any;

describe('fitBreakdown', () => {
  it('fits the parts into the total in order and leaves the rest as other', () => {
    expect(fitBreakdown(1000, { system: 100, tools: 50, chat: 300, files: 200 }))
      .toEqual({ system: 100, tools: 50, chat: 300, files: 200, other: 350 });
  });

  it('never lets the parts add up past the total', () => {
    expect(fitBreakdown(400, { system: 100, tools: 50, chat: 300, files: 200 }))
      .toEqual({ system: 100, tools: 50, chat: 250, files: 0, other: 0 });
    expect(fitBreakdown(0, { system: 100, tools: 0, chat: 0, files: 0 }))
      .toEqual({ system: 0, tools: 0, chat: 0, files: 0, other: 0 });
  });
});

describe('reportedUsage', () => {
  it('prefers context_tokens and falls back to prompt + completion tokens', () => {
    expect(reportedUsage({ response: { metrics: { context_tokens: 900, prompt_tokens: 300, tool_tokens: 40 } } } as any))
      .toEqual({ contextTokens: 900, toolTokens: 40 });
    expect(reportedUsage({ response: { metrics: { prompt_tokens: 300, completion_tokens: 50 } } } as any))
      .toEqual({ contextTokens: 350, toolTokens: 0 });
    expect(reportedUsage({ response: { metrics: {} } } as any)).toEqual({ contextTokens: 0, toolTokens: 0 });
    expect(reportedUsage(null)).toEqual({ contextTokens: 0, toolTokens: 0 });
  });
});

describe('estimateContextUsage', () => {
  const workspace = { slug: 'ws', systemPrompt: 'Be brief.' } as any;
  const thread = { slug: 'thread' } as any;
  const tokens = (text: string) => new TokenManager().countFromString(text);

  beforeEach(() => {
    jest.clearAllMocks();
    mockLatest.mockResolvedValue(null);
    mockDocumentFind.mockResolvedValue([]);
    mockFullContext.mockResolvedValue([]);
  });

  it('adds up the counted parts when no usage was recorded', async () => {
    mockFind.mockResolvedValue([chat('a', 1)]);
    const usage = await estimateContextUsage({ workspace, thread, provider: null });

    const system = tokens('Be brief.');
    const history = tokens('question a') + tokens('answer a') + 2 * 3 + 5;
    expect(usage).toEqual({
      total: system + history,
      breakdown: { system, tools: 0, chat: history, files: 0, other: 0 },
    });
  });

  it('fits the parts into the usage of the newest chat after the summary', async () => {
    mockLatest.mockResolvedValue({ lastChatUuid: 'a', summary: 'They talked about cats.' });
    mockFind.mockResolvedValue([
      chat('a', 1, { context_tokens: 99_999 }),
      chat('b', 2, { context_tokens: 2000, tool_tokens: 300 }),
      // A stopped reply recorded nothing.
      chat('c', 3),
    ]);
    const provider = { defaultSystemMessage: jest.fn((summary: string) => `System. ${summary}`), isExternalProvider: false } as any;

    const usage = await estimateContextUsage({ workspace, thread, provider });

    expect(provider.defaultSystemMessage).toHaveBeenCalledWith('They talked about cats.');
    const system = tokens('System. They talked about cats.');
    const history = tokens('question b') + tokens('answer b') + tokens('question c') + tokens('answer c') + 4 * 3 + 5;
    expect(usage!.total).toBe(2000);
    expect(usage!.breakdown).toEqual({ system, tools: 300, chat: history, files: 0, other: 2000 - system - 300 - history });
  });

  it('counts documents sent in full for external providers, and adds those attached after the last usage', async () => {
    mockFind.mockResolvedValue([chat('a', 10, { prompt_tokens: 1000, completion_tokens: 100 })]);
    mockDocumentFind.mockResolvedValue([
      { uuid: 'd1', vectorBoxIds: [], threadSlug: 'thread', createdAt: 5 },
      { uuid: 'd2', vectorBoxIds: [], threadSlug: null, createdAt: 20 },
      { uuid: 'embedded', vectorBoxIds: ['v'], threadSlug: null, createdAt: 1 },
      { uuid: 'elsewhere', vectorBoxIds: [], threadSlug: 'other', createdAt: 1 },
    ]);
    mockFullContext.mockResolvedValue([
      { uuid: 'd1', name: 'one', content: 'x'.repeat(400) },
      { uuid: 'd2', name: 'two', content: 'y'.repeat(800) },
    ]);
    const provider = { defaultSystemMessage: () => 'System.', isExternalProvider: true } as any;

    const usage = await estimateContextUsage({ workspace, thread, provider });

    expect(usage!.total).toBe(1100 + 200);
    expect(usage!.breakdown.files).toBe(300);

    // Estimates are kept, so the text is not read again.
    await estimateContextUsage({ workspace, thread, provider });
    expect(mockFullContext).toHaveBeenCalledTimes(1);
  });

  it('returns null when the estimate fails', async () => {
    mockFind.mockRejectedValue(new Error('db closed'));
    jest.spyOn(console, 'error').mockImplementation(() => { });
    expect(await estimateContextUsage({ workspace, thread, provider: null })).toBeNull();
  });
});
