jest.mock('@/utils/chat', () => ({
  parseThinkingParts: (text: string) => ({
    nonThinkingText: text.replace(/<think>[\s\S]*?<\/think>/g, '').trim(),
    thinkingText: '',
    isCompleteThought: true,
  }),
}));

import { CompactionCancelled, summarizeChats, summaryTokenBudget } from '../summarize';
import TokenManager from '@/utils/tiktoken';

const chat = (prompt: string, reply: string) => ({ prompt, response: { textResponse: reply } });

describe('summaryTokenBudget', () => {
  it('is a tenth of the window within 200 and 2000 tokens', () => {
    expect(summaryTokenBudget(1024)).toBe(200);
    expect(summaryTokenBudget(8192)).toBe(819);
    expect(summaryTokenBudget(200_000)).toBe(2000);
  });
});

describe('summarizeChats', () => {
  it('summarizes a short conversation in one completion without the model reasoning', async () => {
    const complete = jest.fn(async () => '<think>hmm</think>The user asked about cats.');
    const onStep = jest.fn();
    const summary = await summarizeChats({
      complete,
      contextWindow: 8192,
      chats: [chat('Tell me about cats', '<think>secret</think>Cats are great.')],
      onStep,
    });

    expect(summary).toBe('The user asked about cats.');
    expect(complete).toHaveBeenCalledTimes(1);
    expect(onStep).toHaveBeenCalledWith(1, 1);
    const [[messages]] = complete.mock.calls as any;
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('under 491 words');
    expect(messages[1].content).toContain('User: Tell me about cats\n\nAssistant: Cats are great.');
    expect(messages[1].content).not.toContain('secret');
    expect(messages[1].content).toContain('Summarize the conversation above.');
  });

  it('summarizes a long conversation piece by piece on top of the previous summary', async () => {
    const requests: string[] = [];
    const complete = jest.fn(async (messages: { content: string }[]) => {
      requests.push(messages[1].content);
      return `summary ${requests.length}`;
    });
    const onStep = jest.fn();
    const long = 'word '.repeat(300);
    const summary = await summarizeChats({
      complete,
      // Pieces hold 600 tokens: each chat fills most of one.
      contextWindow: 1000,
      chats: [chat('one', long), chat('two', long), chat('three', long)],
      previousSummary: 'earlier summary',
      onStep,
    });

    expect(summary).toBe('summary 3');
    expect(requests).toHaveLength(3);
    expect(onStep.mock.calls).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(requests[0]).toContain('<previous_summary>\nearlier summary\n</previous_summary>');
    expect(requests[0]).toContain('User: one');
    expect(requests[1]).toContain('<previous_summary>\nsummary 1\n</previous_summary>');
    expect(requests[2]).toContain('<previous_summary>\nsummary 2\n</previous_summary>');
  });

  it('cuts a single chat that is over a piece by itself', async () => {
    const complete = jest.fn(async () => 'short');
    await summarizeChats({ complete, contextWindow: 1000, chats: [chat('big', 'word '.repeat(2000))] });
    const [[messages]] = complete.mock.calls as any;
    expect(messages[1].content).toContain('[...cut short]');
  });

  it('asks once to shorten a summary over the budget and cuts it when that fails too', async () => {
    const tooLong = 'word '.repeat(400);
    const complete = jest.fn(async () => tooLong);
    const summary = await summarizeChats({ complete, contextWindow: 1000, chats: [chat('hi', 'hello')] });

    expect(complete).toHaveBeenCalledTimes(2);
    const [, [shortenMessages]] = complete.mock.calls as any;
    expect(shortenMessages[1].content).toContain('This summary is over the word limit.');
    expect(summary.endsWith('\n[...cut short]')).toBe(true);
    const tokens = new TokenManager().countFromString(summary.replace('\n[...cut short]', ''));
    expect(tokens).toBeLessThanOrEqual(summaryTokenBudget(1000) + 1);
  });

  it('keeps a shortened summary that fits', async () => {
    const complete = jest.fn()
      .mockResolvedValueOnce('word '.repeat(400))
      .mockResolvedValueOnce('a short summary');
    const summary = await summarizeChats({ complete, contextWindow: 1000, chats: [chat('hi', 'hello')] });
    expect(summary).toBe('a short summary');
  });

  it('throws CompactionCancelled when stopped during a completion, even if text came back', async () => {
    const controller = new AbortController();
    const complete = jest.fn(async () => {
      controller.abort();
      return 'partial summary';
    });
    await expect(summarizeChats({
      complete,
      contextWindow: 1000,
      chats: [chat('one', 'word '.repeat(300)), chat('two', 'word '.repeat(300))],
      signal: controller.signal,
    })).rejects.toBeInstanceOf(CompactionCancelled);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('turns an abort error into CompactionCancelled', async () => {
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const complete = jest.fn(async () => { throw abortError; });
    await expect(summarizeChats({ complete, contextWindow: 8192, chats: [chat('hi', 'hello')] }))
      .rejects.toBeInstanceOf(CompactionCancelled);
  });

  it('fails when the model returns no summary', async () => {
    const complete = jest.fn(async () => '<think>only thinking</think>');
    await expect(summarizeChats({ complete, contextWindow: 8192, chats: [chat('hi', 'hello')] }))
      .rejects.toThrow('The model did not return a summary.');
  });

  it('passes other errors through', async () => {
    const complete = jest.fn(async () => { throw new Error('401 Unauthorized'); });
    await expect(summarizeChats({ complete, contextWindow: 8192, chats: [chat('hi', 'hello')] }))
      .rejects.toThrow('401 Unauthorized');
  });
});
