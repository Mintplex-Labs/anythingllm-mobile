import { contextLimitFlags } from '@/utils/chat/contextLimit';

describe('contextLimitFlags', () => {
  it('flags nothing for a reply that ended normally with room to spare', () => {
    expect(contextLimitFlags({ hitTokenLimit: false, contextWindow: 8192, contextTokens: 6972, estimatedPromptTokens: 6600, reportedPromptTokens: 6518 })).toEqual({});
  });

  it('flags a reply the full context window cut off', () => {
    expect(contextLimitFlags({ hitTokenLimit: true, contextWindow: 8192, contextTokens: 8192, estimatedPromptTokens: 7800, reportedPromptTokens: 7755 })).toEqual({ truncated: true, context_full: true });
  });

  it('flags a reply that filled the window even when the server reported a normal stop', () => {
    expect(contextLimitFlags({ hitTokenLimit: false, contextWindow: 8192, contextTokens: 8192 })).toEqual({ truncated: true, context_full: true });
  });

  it('flags only the token limit when the window had room or is unknown', () => {
    expect(contextLimitFlags({ hitTokenLimit: true, contextWindow: 200_000, contextTokens: 12_000 })).toEqual({ truncated: true });
    expect(contextLimitFlags({ hitTokenLimit: true, contextWindow: null, contextTokens: 12_000 })).toEqual({ truncated: true });
  });

  it('flags a prompt the server shortened to fit the window', () => {
    expect(contextLimitFlags({ hitTokenLimit: false, contextWindow: 8192, contextTokens: 4780, estimatedPromptTokens: 8400, reportedPromptTokens: 3796 })).toEqual({ context_full: true });
  });

  it('does not take a tokenizer difference or missing usage for a shortened prompt', () => {
    expect(contextLimitFlags({ hitTokenLimit: false, contextWindow: 8192, contextTokens: 7400, estimatedPromptTokens: 7900, reportedPromptTokens: 6900 })).toEqual({});
    expect(contextLimitFlags({ hitTokenLimit: false, contextWindow: 8192, contextTokens: 0, estimatedPromptTokens: 8400, reportedPromptTokens: 0 })).toEqual({});
    expect(contextLimitFlags({ hitTokenLimit: false, contextWindow: 200_000, contextTokens: 4000, estimatedPromptTokens: 9000, reportedPromptTokens: 3800 })).toEqual({});
  });
});
