// The real base class pulls in the database; these tests only need the providers' own lookups.
jest.mock('@/utils/AiProviders/baseOpenAILikeProvider', () => ({
  __esModule: true,
  default: class {
    async contextWindow() {
      return null;
    }
  },
}));
jest.mock('@/utils/streamingFetch', () => ({
  getStreamingFetch: () => (...args: any[]) => (global.fetch as any)(...args),
  readSSEDataLines: jest.fn(),
}));
jest.mock('@/utils/device', () => ({ safeParseJSON: (text: string) => JSON.parse(text) }));

import OllamaProvider from '@/utils/AiProviders/OllamaProvider';
import LMStudioProvider from '@/utils/AiProviders/LMStudioProvider';
import LemonadeProvider from '@/utils/AiProviders/LemonadeProvider';
import OpenRouterProvider from '@/utils/AiProviders/OpenRouterProvider';
import TrustedRouterProvider from '@/utils/AiProviders/TrustedRouterProvider';
import BedrockProvider from '@/utils/AiProviders/BedrockProvider';

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as any;
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

/** Answers each URL with its JSON body; anything else is a 404. */
function routes(map: Record<string, any>) {
  fetchMock.mockImplementation(async (url: string) => {
    const body = map[url];
    return {
      ok: body !== undefined,
      status: body !== undefined ? 200 : 404,
      json: async () => body,
      text: async () => JSON.stringify(body),
    };
  });
}

describe('provider context windows', () => {
  it('Ollama reads the loaded context length from /api/ps on the origin and follows model changes', async () => {
    routes({
      'http://ollama.test:11434/api/ps': {
        models: [
          { name: 'llama3.2:latest', model: 'llama3.2:latest', context_length: 4096 },
          { name: 'qwen3:8b', model: 'qwen3:8b', context_length: 8192 },
        ],
      },
    });
    const provider = new OllamaProvider({ provider: 'ollama', config: { baseURL: 'http://ollama.test:11434', model: 'llama3.2' } });
    expect(await provider.contextWindow()).toBe(4096);
    await provider.loadNewModel('qwen3:8b');
    expect(await provider.contextWindow()).toBe(8192);
    await provider.loadNewModel('not-loaded:1b');
    expect(await provider.contextWindow()).toBeNull();
  });

  it('LM Studio uses loaded_context_length and returns null for a model that is not loaded', async () => {
    routes({
      'http://lmstudio.test:1234/api/v0/models': {
        data: [
          { id: 'qwen3-4b', type: 'llm', loaded_context_length: 32768 },
          { id: 'gemma-3', type: 'vlm' },
          { id: 'nomic-embed', type: 'embeddings', loaded_context_length: 2048 },
        ],
      },
    });
    const provider = new LMStudioProvider({ provider: 'lmstudio', config: { baseURL: 'http://lmstudio.test:1234/v1', model: 'qwen3-4b' } });
    expect(await provider.contextWindow()).toBe(32768);
    await provider.loadNewModel('gemma-3');
    expect(await provider.contextWindow()).toBeNull();
  });

  it('Lemonade reads ctx_size of loaded models from /api/v1/health', async () => {
    routes({
      'http://lemonade.test:8000/api/v1/health': {
        all_models_loaded: [{ model_name: 'Qwen3-4B-GGUF', recipe_options: { ctx_size: 16384 } }],
      },
    });
    const provider = new LemonadeProvider({ provider: 'lemonade', config: { baseURL: 'http://lemonade.test:8000', model: 'Qwen3-4B-GGUF' } });
    expect(await provider.contextWindow()).toBe(16384);
  });

  it('OpenRouter reads context_length from its model list and caches it', async () => {
    routes({
      'https://openrouter.ai/api/v1/models': {
        data: [{ id: 'openai/gpt-5', name: 'GPT-5', context_length: 400000, pricing: {} }],
      },
    });
    const provider = new OpenRouterProvider({ provider: 'openrouter', config: { apiKey: 'sk-test', model: 'openai/gpt-5' } });
    expect(await provider.contextWindow()).toBe(400000);
    expect(await provider.contextWindow()).toBe(400000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('TrustedRouter reads its public model list without the API key', async () => {
    const model = { id: 'vendor/some-model', name: 'Some Model', context_length: 200000 };
    routes({
      'https://api.trustedrouter.com/v1/models?output_modalities=text&view=compact': { data: [model] },
    });
    const provider = new TrustedRouterProvider({ provider: 'trustedrouter', config: { apiKey: 'sk-test', model: model.id } });
    expect(await provider.availableModels()).toEqual([model]);
    expect(await provider.contextWindow()).toBe(200000);
    expect(await provider.contextWindow()).toBe(200000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain('sk-test');
  });

  it('TrustedRouter chats with the API key and the app name', async () => {
    routes({ 'https://api.trustedrouter.com/v1/chat/completions': {} });
    const provider = new TrustedRouterProvider({ provider: 'trustedrouter', config: { apiKey: 'sk-test', model: 'vendor/some-model' } });
    await (provider as any).client.chat.completions.create({ model: provider.model, messages: [] });
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      Authorization: 'Bearer sk-test',
      'X-Title': 'AnythingLLM Mobile',
    });
  });

  it('returns null when the server cannot be reached', async () => {
    fetchMock.mockRejectedValue(new Error('Network request failed'));
    const provider = new OllamaProvider({ provider: 'ollama', config: { baseURL: 'http://offline.test:11434', model: 'llama3.2' } });
    await expect(provider.contextWindow()).resolves.toBeNull();
  });

  it('Bedrock has no known window', async () => {
    const provider = new BedrockProvider({ provider: 'bedrock', config: { apiKey: 'k', model: 'openai.gpt-oss-120b-1:0' } });
    await expect(provider.contextWindow()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
