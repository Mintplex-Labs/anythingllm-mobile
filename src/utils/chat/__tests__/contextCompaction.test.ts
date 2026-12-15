import ContextCompactor from '@/utils/chat/contextCompaction';
import ActiveCompactions from '@/utils/chat/compaction/registry';

const mockLatest = jest.fn();
const mockCreate = jest.fn();
jest.mock('@/database/models/WorkspaceChatSummary', () => ({
  __esModule: true,
  default: { latest: (...args: unknown[]) => mockLatest(...args), create: (...args: unknown[]) => mockCreate(...args) },
}));
jest.mock('@/utils/chat', () => ({ parseThinkingParts: (text: string) => ({ nonThinkingText: text }) }));

const chat = (uuid: string) => ({ uuid, prompt: `question ${uuid}`, response: { textResponse: `answer ${uuid}` } }) as any;
const history = [chat('a'), chat('b'), chat('c'), chat('d')];

/** A compactor whose every message counts 100 tokens, so four chats (800) are over the trigger (500). */
function compactor(complete: jest.Mock, owner: unknown = {}) {
  return new ContextCompactor({
    contextWindow: 1200,
    promptBudget: 1000,
    countTokens: async (messages) => messages.length * 100,
    complete,
    owner,
  });
}

describe('ContextCompactor and the compaction registry', () => {
  beforeEach(() => {
    mockLatest.mockReset().mockResolvedValue(null);
    mockCreate.mockReset().mockImplementation(async (data) => ({ uuid: 'summary', createdAt: 1, ...data }));
    ActiveCompactions.all().forEach((compaction) => ActiveCompactions.end(compaction.threadSlug));
  });

  it('registers as an automatic compaction while it summarizes, and clears itself after', async () => {
    const owner = {};
    const seen: unknown[] = [];
    const complete = jest.fn(async () => {
      seen.push(ActiveCompactions.get('thread'));
      return 'the summary';
    });
    const resolved = await compactor(complete, owner).compact({ threadSlug: 'thread', workspaceSlug: 'ws', history });

    expect(seen[0]).toMatchObject({ threadSlug: 'thread', kind: 'auto', provider: owner });
    expect(ActiveCompactions.get('thread')).toBeNull();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(resolved.summary).toBe('the summary');
  });

  it('leaves a thread alone that is already being summarized', async () => {
    ActiveCompactions.begin({ threadSlug: 'thread', kind: 'manual', provider: {}, step: 0, steps: 0, abort: jest.fn() });
    const complete = jest.fn(async () => 'the summary');
    const resolved = await compactor(complete).compact({ threadSlug: 'thread', workspaceSlug: 'ws', history });

    expect(complete).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(resolved.recent).toHaveLength(history.length);
    // The compaction that was running is still registered.
    expect(ActiveCompactions.get('thread')).toMatchObject({ kind: 'manual' });
  });

  it('saves nothing when it is stopped', async () => {
    const complete = jest.fn(async () => {
      ActiveCompactions.get('thread')!.abort();
      return 'partial';
    });
    const resolved = await compactor(complete).compact({ threadSlug: 'thread', workspaceSlug: 'ws', history });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(resolved.summary).toBeNull();
    expect(ActiveCompactions.get('thread')).toBeNull();
  });
});
