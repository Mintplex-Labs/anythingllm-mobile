jest.mock('@/utils/chat', () => ({
  parseThinkingParts: (text: string) => ({ nonThinkingText: text.trim(), thinkingText: '', isCompleteThought: false }),
}));
jest.mock('@/database/models/WorkspaceChat', () => ({ __esModule: true, default: { find: jest.fn() } }));
jest.mock('@/database/models/WorkspaceChatSummary', () => ({ __esModule: true, default: { latest: jest.fn(), create: jest.fn() } }));

import WorkspaceChat from '@/database/models/WorkspaceChat';
import WorkspaceChatSummary, { type ChatSummaryType } from '@/database/models/WorkspaceChatSummary';
import ActiveChatTurns from '@/utils/chat/activeTurns';
import ActiveCompactions from '../registry';
import {
  answeredChats,
  chatsAfterSummary,
  compactThread,
  isCompactCommand,
  withSummaryMarkers,
} from '@/utils/chat/compaction';

const mockFind = WorkspaceChat.find as jest.Mock;
const mockLatest = WorkspaceChatSummary.latest as jest.Mock;
const mockCreate = WorkspaceChatSummary.create as jest.Mock;

const chat = (uuid: string, reply: string = `reply ${uuid}`, extra: Record<string, any> = {}) => ({
  uuid,
  prompt: `prompt ${uuid}`,
  response: { textResponse: reply, ...extra },
}) as any;

const summary = (overrides: Partial<ChatSummaryType> = {}): ChatSummaryType => ({
  uuid: 's1',
  workspaceSlug: 'ws',
  threadSlug: 'thread',
  summary: 'earlier',
  lastChatUuid: 'b',
  markerChatUuid: null,
  chatCount: 2,
  originalTokens: 100,
  summaryTokens: 10,
  createdAt: 1,
  ...overrides,
});

describe('isCompactCommand', () => {
  it.each([
    ['/compact', true],
    ['/COMPACT', true],
    ['/compact please', true],
    ['/compact\nnow', true],
    ['/compact-foo', false],
    ['/compacting', false],
    ['/compact_1', false],
    [' /compact', false],
    ['compact', false],
    ['', false],
  ])('%j -> %s', (text, expected) => {
    expect(isCompactCommand(text)).toBe(expected);
  });
});

describe('chatsAfterSummary', () => {
  const chats = [chat('a'), chat('b'), chat('c')];

  it('returns the chats after the last summarized chat', () => {
    expect(chatsAfterSummary(chats, { lastChatUuid: 'b' }).map((c) => c.uuid)).toEqual(['c']);
    expect(chatsAfterSummary(chats, { lastChatUuid: 'c' })).toEqual([]);
  });

  it('returns every chat without a summary or when its chat is not in the list', () => {
    expect(chatsAfterSummary(chats, null)).toBe(chats);
    expect(chatsAfterSummary(chats, { lastChatUuid: 'zzz' })).toBe(chats);
  });
});

describe('answeredChats', () => {
  it('keeps only chats with a prompt and a reply that is not an error', () => {
    const chats = [
      chat('ok'),
      chat('empty', ''),
      chat('failed', 'Network error', { error: true }),
      { uuid: 'noprompt', response: { textResponse: 'x' } },
      { uuid: 'noresponse', prompt: 'hi' },
    ] as any[];
    expect(answeredChats(chats).map((c) => c.uuid)).toEqual(['ok']);
  });
});

describe('withSummaryMarkers', () => {
  const chats = [chat('a'), chat('b'), chat('c')];

  it('puts each marker after its chat', () => {
    const items = withSummaryMarkers(chats, [
      summary({ uuid: 's1', lastChatUuid: 'a' }),
      summary({ uuid: 's2', lastChatUuid: 'a', markerChatUuid: 'b' }),
      summary({ uuid: 's3', lastChatUuid: 'c' }),
    ]);
    expect(items.map((item) => item.uuid)).toEqual([
      'a', 'chat-compaction-s1', 'b', 'chat-compaction-s2', 'c', 'chat-compaction-s3',
    ]);
    expect(items[1]).toMatchObject({ type: 'compaction', summary: { uuid: 's1' } });
  });

  it('keeps summaries made below the same chat in order', () => {
    const items = withSummaryMarkers(chats, [
      summary({ uuid: 's1', lastChatUuid: 'b' }),
      summary({ uuid: 's2', lastChatUuid: 'a', markerChatUuid: 'b' }),
    ]);
    expect(items.map((item) => item.uuid)).toEqual(['a', 'b', 'chat-compaction-s1', 'chat-compaction-s2', 'c']);
  });

  it('skips summaries whose chat is not in the list', () => {
    const items = withSummaryMarkers(chats, [summary({ lastChatUuid: 'gone' })]);
    expect(items).toEqual(chats);
  });
});

describe('compactThread', () => {
  const workspace = { slug: 'ws' } as any;
  const thread = { slug: 'thread', workspaceSlug: 'ws' } as any;
  let provider: any;

  beforeEach(() => {
    jest.clearAllMocks();
    provider = {
      attachWorkspaceToProvider: jest.fn(),
      contextWindow: jest.fn(async () => null),
      utilityCompletion: jest.fn(async () => 'new summary'),
    };
    mockLatest.mockResolvedValue(null);
    mockFind.mockResolvedValue([chat('a'), chat('b')]);
    mockCreate.mockImplementation(async (data: any) => ({ ...data, uuid: 'new', createdAt: 2 }));
  });

  afterEach(() => {
    ActiveCompactions.all().forEach((compaction) => ActiveCompactions.end(compaction.threadSlug));
  });

  it('summarizes the chats after the previous summary and saves it on top', async () => {
    mockLatest.mockResolvedValue(summary({ lastChatUuid: 'a', chatCount: 3, originalTokens: 500 }));
    mockFind.mockResolvedValue([chat('a'), chat('b'), chat('c', ''), chat('d', 'err', { error: true })]);

    const outcome = await compactThread({ workspace, thread, provider });

    expect(outcome.status).toBe('compacted');
    expect(provider.attachWorkspaceToProvider).toHaveBeenCalledWith(workspace);
    const [[messages, options]] = provider.utilityCompletion.mock.calls;
    expect(messages[1].content).toContain('<previous_summary>\nearlier\n</previous_summary>');
    expect(messages[1].content).toContain('User: prompt b');
    expect(messages[1].content).not.toContain('prompt a');
    expect(options.signal).toBeInstanceOf(AbortSignal);

    const saved = mockCreate.mock.calls[0][0];
    expect(saved).toMatchObject({
      workspaceSlug: 'ws',
      threadSlug: 'thread',
      summary: 'new summary',
      // Covers every chat there was, answered or not.
      lastChatUuid: 'd',
      markerChatUuid: null,
      chatCount: 4,
    });
    expect(saved.originalTokens).toBeGreaterThan(500);
    expect(saved.summaryTokens).toBeGreaterThan(0);
    expect(ActiveCompactions.get('thread')).toBeNull();
  });

  it('reports nothing to do, and whether the thread was compacted before', async () => {
    mockFind.mockResolvedValue([chat('a', '')]);
    expect(await compactThread({ workspace, thread, provider })).toEqual({ status: 'nothing', alreadyCompacted: false });

    mockLatest.mockResolvedValue(summary({ lastChatUuid: 'b' }));
    mockFind.mockResolvedValue([chat('a'), chat('b')]);
    expect(await compactThread({ workspace, thread, provider })).toEqual({ status: 'nothing', alreadyCompacted: true });
    expect(provider.utilityCompletion).not.toHaveBeenCalled();
  });

  it('is busy while a reply runs on the thread or the provider', async () => {
    const turn = { uuid: 't', workspaceSlug: 'ws', threadSlug: 'other', chat: {} as any, provider, awaitingApproval: false, abort: jest.fn() };
    ActiveChatTurns.begin(turn);
    try {
      expect(await compactThread({ workspace, thread, provider })).toEqual({ status: 'busy', reason: 'replying' });
    } finally {
      ActiveChatTurns.end('other', 't', null);
    }
  });

  it('is busy while the on-device model is already compacting the thread on its own', async () => {
    ActiveCompactions.begin({ threadSlug: 'thread', kind: 'auto', provider: {}, step: 0, steps: 0, abort: jest.fn() });
    expect(await compactThread({ workspace, thread, provider })).toEqual({ status: 'busy', reason: 'compacting' });
    expect(provider.utilityCompletion).not.toHaveBeenCalled();
    // The compaction that was running is left alone.
    expect(ActiveCompactions.get('thread')).not.toBeNull();
  });

  it('saves nothing when stopped', async () => {
    provider.utilityCompletion = jest.fn(async () => {
      ActiveCompactions.get('thread')!.abort();
      return 'partial';
    });
    expect(await compactThread({ workspace, thread, provider })).toEqual({ status: 'cancelled' });
    expect(mockCreate).not.toHaveBeenCalled();
    expect(ActiveCompactions.get('thread')).toBeNull();
  });

  it('reports progress of a long thread and a failure without throwing', async () => {
    const progress: number[][] = [];
    const unsubscribe = ActiveCompactions.subscribe(() => {
      const current = ActiveCompactions.get('thread');
      if (current) progress.push([current.step, current.steps]);
    });
    provider.contextWindow = jest.fn(async () => 1000);
    mockFind.mockResolvedValue([chat('a', 'word '.repeat(300)), chat('b', 'word '.repeat(300))]);
    provider.utilityCompletion = jest.fn()
      .mockResolvedValueOnce('first')
      .mockRejectedValueOnce(new Error('rate limited'));

    const outcome = await compactThread({ workspace, thread, provider });
    unsubscribe();

    expect(outcome).toEqual({ status: 'failed', error: 'rate limited' });
    expect(progress).toEqual([[0, 0], [1, 2], [2, 2]]);
    expect(mockCreate).not.toHaveBeenCalled();
  });
});
