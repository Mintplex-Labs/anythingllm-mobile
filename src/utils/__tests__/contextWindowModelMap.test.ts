import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ContextWindowFinder,
  MODEL_MAP_STORAGE_KEY,
  formatModelMap,
  openAIBaseModel,
} from '@/utils/AiProviders/contextWindows/modelMap';

/** A trimmed copy of LiteLLM's model_prices_and_context_window.json. */
const REMOTE = {
  sample_spec: { max_input_tokens: 'set to max input tokens' },
  'gpt-5': { litellm_provider: 'openai', max_input_tokens: 272000 },
  'gpt-4o': { litellm_provider: 'openai', max_input_tokens: 128000 },
  'claude-sonnet-4-5': { litellm_provider: 'anthropic', max_input_tokens: 200000 },
  'xai/grok-4': { litellm_provider: 'xai', max_input_tokens: 256000 },
  'azure/gpt-5': { litellm_provider: 'azure', max_input_tokens: 1 },
  'deepseek/broken': { litellm_provider: 'deepseek', max_input_tokens: -5 },
};

const fetchMock = jest.fn();
let finder: ContextWindowFinder;

beforeEach(async () => {
  await AsyncStorage.clear();
  fetchMock.mockReset();
  global.fetch = fetchMock as any;
  finder = new ContextWindowFinder();
});

/** Holds the download open until the test lets it fail, so a lookup cannot be waiting on it. */
function holdDownload() {
  let fail!: () => void;
  fetchMock.mockReturnValue(new Promise((resolve) => {
    fail = () => resolve({ status: 503, json: async () => ({}) });
  }));
  return async () => { fail(); await new Promise((r) => setImmediate(r)); };
}

function respondWith(body: any, status = 200) {
  fetchMock.mockResolvedValue({ status, json: async () => body });
}

describe('model map lookup', () => {
  it('answers a bundled model right away, without waiting for the download', async () => {
    const release = holdDownload();
    await expect(finder.get('openai', 'gpt-4o-mini')).resolves.toBe(128000);
    await expect(finder.get('anthropic', 'claude-3-7-sonnet-latest')).resolves.toBe(200000);
    expect(fetchMock).toHaveBeenCalledTimes(1); // the refresh still starts in the background
    await release();
  });

  it('uses the base model window for an OpenAI fine-tune', async () => {
    const release = holdDownload();
    expect(openAIBaseModel('ft:gpt-4o-mini-2024-07-18:my-org:custom:abc123')).toBe('gpt-4o-mini-2024-07-18');
    expect(openAIBaseModel('gpt-4o')).toBe('gpt-4o');
    await expect(finder.get('openai', openAIBaseModel('ft:gpt-4o-mini-2024-07-18:my-org:custom:abc123'))).resolves.toBe(128000);
    await release();
  });

  it('downloads the map for a model the bundled map does not know, and stores it', async () => {
    respondWith(REMOTE);
    await expect(finder.get('openai', 'gpt-5')).resolves.toBe(272000);
    await expect(finder.get('xai', 'grok-4')).resolves.toBe(256000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const stored = JSON.parse((await AsyncStorage.getItem(MODEL_MAP_STORAGE_KEY)) as string);
    expect(stored.map.openai['gpt-5']).toBe(272000);

    // A new app session reads the stored map and does not download it again while it is fresh.
    fetchMock.mockReset();
    const nextSession = new ContextWindowFinder();
    await expect(nextSession.get('anthropic', 'claude-sonnet-4-5')).resolves.toBe(200000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns null for an unknown model', async () => {
    respondWith(REMOTE);
    await expect(finder.get('openai', 'gpt-imaginary')).resolves.toBeNull();
    await expect(finder.get('moonshot', 'kimi-unknown')).resolves.toBeNull();
    await expect(finder.get('openai', '')).resolves.toBeNull();
  });

  it('returns null without throwing when the download fails, and does not retry right away', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    await expect(finder.get('openai', 'gpt-5')).resolves.toBeNull();
    await expect(finder.get('openai', 'gpt-5')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Bundled values still work offline.
    await expect(finder.get('deepseek', 'deepseek-chat')).resolves.toBe(128000);
  });

  it('shares one download between concurrent lookups', async () => {
    respondWith(REMOTE);
    const results = await Promise.all([finder.get('openai', 'gpt-5'), finder.get('xai', 'grok-4')]);
    expect(results).toEqual([272000, 256000]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('formatModelMap', () => {
  it('keeps tracked providers, keys by the last part of the id and skips non-numeric windows', () => {
    const map = formatModelMap(REMOTE);
    expect(map.openai).toEqual({ 'gpt-5': 272000, 'gpt-4o': 128000 });
    expect(map.xai).toEqual({ 'grok-4': 256000 });
    expect(map).not.toHaveProperty('azure');
  });
});
