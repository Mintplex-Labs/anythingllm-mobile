import AsyncStorage from '@react-native-async-storage/async-storage';
import LEGACY_MODEL_MAP from './legacy';

export type ModelMap = Record<string, Record<string, number>>;

/**
 * AnythingLLM provider -> LiteLLM `litellm_provider` tag, for the providers the app offers.
 * Same mapping as `ContextWindowFinder.trackedProviders` in the desktop server.
 */
export const TRACKED_PROVIDERS = {
  anthropic: 'anthropic',
  openai: 'openai',
  gemini: 'vertex_ai-language-models',
  xai: 'xai',
  deepseek: 'deepseek',
  moonshot: 'moonshot',
  minimax: 'minimax',
} as const;

export type ModelMapProvider = keyof typeof TRACKED_PROVIDERS;

export const MODEL_MAP_STORAGE_KEY = 'context_window_model_map';
const EXPIRY_MS = 1000 * 60 * 60 * 24 * 3; // 3 days, same as the desktop server
const RETRY_AFTER_FAILURE_MS = 1000 * 60 * 10;
const REQUEST_TIMEOUT_MS = 30_000;
const REMOTE_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

/**
 * Static model -> context window map for hosted providers.
 * Port of `server/utils/AiProviders/modelMap` in the desktop app: the bundled legacy map always works
 * offline, and the same LiteLLM model list the server uses is downloaded lazily (first lookup, then
 * every 3 days) and kept in AsyncStorage. Downloaded values win over bundled ones.
 * A lookup only waits for the download when neither map knows the model.
 */
export class ContextWindowFinder {
  private remote: ModelMap | null = null;
  private cachedAt = 0;
  private loading: Promise<void> | null = null;
  private pulling: Promise<void> | null = null;
  private lastFailureAt = 0;

  private log(text: string, ...args: any[]) {
    if (process.env.NODE_ENV === 'test') return;
    console.log(`\x1b[33m[ContextWindowFinder]\x1b[0m ${text}`, ...args);
  }

  private get isStale(): boolean {
    return Date.now() - this.cachedAt > EXPIRY_MS;
  }

  /** Reads the downloaded map from storage once. Never rejects. */
  private load(): Promise<void> {
    this.loading ??= AsyncStorage.getItem(MODEL_MAP_STORAGE_KEY)
      .then((value) => {
        if (!value) return;
        const { cachedAt, map } = JSON.parse(value);
        if (!map || typeof map !== 'object') return;
        this.remote = map;
        this.cachedAt = Number(cachedAt) || 0;
      })
      .catch((error) => this.log('Could not read the stored model map:', error?.message ?? error));
    return this.loading;
  }

  /**
   * Downloads, formats and stores the remote model map. Concurrent calls share one request, and a
   * failure keeps the current map and waits a few minutes before trying again. Never rejects.
   */
  private pull(): Promise<void> {
    if (this.pulling) return this.pulling;
    if (Date.now() - this.lastFailureAt < RETRY_AFTER_FAILURE_MS) return Promise.resolve();

    this.pulling = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(REMOTE_URL, { signal: controller.signal });
        if (response.status !== 200) throw new Error(`Model map request failed with status ${response.status}`);
        const map = validateModelMap(formatModelMap(await response.json()));
        this.remote = map;
        this.cachedAt = Date.now();
        await AsyncStorage.setItem(MODEL_MAP_STORAGE_KEY, JSON.stringify({ cachedAt: this.cachedAt, map }))
          .catch((error) => this.log('Could not store the model map:', error?.message ?? error));
      } catch (error: any) {
        this.lastFailureAt = Date.now();
        this.log('Could not sync the remote model map:', error?.message ?? error);
      } finally {
        clearTimeout(timeout);
        this.pulling = null;
      }
    })();
    return this.pulling;
  }

  private lookup(provider: ModelMapProvider, model: string): number | null {
    const limit = Number(this.remote?.[provider]?.[model] ?? LEGACY_MODEL_MAP[provider]?.[model]);
    return limit > 0 ? limit : null;
  }

  /**
   * Context window of `model`, or null when no map knows it.
   * `wait: false` never waits for the download, even for a model neither map knows yet.
   * Never rejects.
   */
  async get(provider: ModelMapProvider, model: string | null | undefined, { wait = true }: { wait?: boolean } = {}): Promise<number | null> {
    if (!model) return null;
    await this.load();
    const known = this.lookup(provider, model);
    if (this.isStale) {
      const pulling = this.pull();
      if (!known && wait) await pulling;
    }
    return known ?? this.lookup(provider, model);
  }
}

/**
 * Keeps the providers we track and the context window (`max_input_tokens`) of each model, keyed by the
 * last part of the LiteLLM key (eg: `xai/grok-4` -> `grok-4`), like the desktop server does.
 */
export function formatModelMap(data: Record<string, any> = {}): ModelMap {
  const formatted: ModelMap = {};
  const entries = Object.entries(data ?? {});
  for (const [provider, tag] of Object.entries(TRACKED_PROVIDERS)) {
    formatted[provider] = {};
    for (const [key, config] of entries) {
      if (config?.litellm_provider !== tag) continue;
      const contextWindow = Number(config.max_input_tokens);
      if (isNaN(contextWindow)) continue;
      formatted[provider][key.split('/').pop() as string] = contextWindow;
    }
  }
  return formatted;
}

/** Drops values that are not positive numbers. Throws when no provider has a model left. */
export function validateModelMap(map: ModelMap): ModelMap {
  for (const models of Object.values(map)) {
    for (const [model, contextWindow] of Object.entries(models)) {
      if (isNaN(contextWindow) || contextWindow <= 0) delete models[model];
    }
  }
  if (Object.values(map).every((models) => Object.keys(models).length === 0))
    throw new Error('Remote model map has no models for any tracked provider');
  return map;
}

/** Custom fine-tunes (`ft:<base model>:<org>:<suffix>:<id>`) use their base model's window. */
export function openAIBaseModel(model: string | null | undefined): string {
  const id = String(model ?? '');
  return id.startsWith('ft:') ? id.split(':')[1] : id;
}

export const MODEL_MAP = new ContextWindowFinder();
