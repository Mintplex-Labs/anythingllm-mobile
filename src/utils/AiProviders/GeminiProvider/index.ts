import BaseOpenAILikeProvider, { IAvailableModel } from "../baseOpenAILikeProvider";
import OpenAILite from "@/utils/openai";
import { MODEL_LIST_TTL, MODEL_MAP, fetchJSON, sharedContextWindowCache } from "../contextWindows";

/**
 * Model id -> `inputTokenLimit` for every chat model on Gemini's native model list, from both the
 * stable (v1) and the preview (v1beta) API - the same requests `GeminiLLM.fetchModels` makes in the
 * desktop server. The key goes in the `x-goog-api-key` header rather than the URL.
 */
async function geminiContextWindows(apiKey: string | null): Promise<Record<string, number>> {
  if (!apiKey) return {};
  const limits: Record<string, number> = {};
  const results = await Promise.allSettled(['v1', 'v1beta'].map((version) =>
    fetchJSON(`https://generativelanguage.googleapis.com/${version}/models?pageSize=1000`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    })));
  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    for (const model of result.value?.models ?? []) {
      if (!model?.supportedGenerationMethods?.includes('generateContent')) continue;
      const id = String(model.name ?? '').split('/').pop();
      const limit = Number(model.inputTokenLimit);
      if (id && limit > 0) limits[id] ??= limit;
    }
  }
  if (results.every((result) => result.status === 'rejected')) throw new Error('Could not list Gemini models');
  return limits;
}

export interface GeminiProviderConfig {
  provider: string;
  config?: {
    apiKey?: string;
    model?: string;
  }
}

/**
 * Gemini - hosted OpenAI-compatible API. Only the API key and model are configurable.
 */
class GeminiProvider extends BaseOpenAILikeProvider {
  public isExternalProvider: boolean = true;
  private baseURL: string = 'https://generativelanguage.googleapis.com/v1beta/openai';
  private apiKey: string | null = null;

  public model: string;
  private connectionProvider: string;
  protected client: OpenAILite;
  protected isOTypeModel: boolean = false;

  constructor({ provider = 'gemini', config = {} }: GeminiProviderConfig) {
    super({ provider, config });

    if (config.apiKey) this.apiKey = config.apiKey;
    this.model = config.model || 'Unknown Model';
    this.connectionProvider = provider;

    this.client = new OpenAILite({
      apiKey: this.apiKey,
      baseURL: this.baseURL,
    });
    this.log(`${this.connectionProvider} initialized with model ${this.model}`);
  }

  /**
   * One tool per round is executed, so parallel calls would leave Gemini with a call/result count
   * mismatch and a 400 on the next request - same flag the desktop provider sends.
   */
  protected override extraRequestParams(hasTools: boolean = false): Record<string, any> {
    return hasTools ? { parallel_tool_calls: false } : {};
  }

  protected log = (text: string, ...args: any[]) => {
    console.log(`\x1b[36m[${this.constructor.name}]\x1b[0m ${text}`, ...args);
  }

  override async availableModels(): Promise<IAvailableModel[]> {
    return await this.client.models.list()
      .then((models) => models.data
        // The OpenAI-compatible listing prefixes ids with `models/` and includes embedding/image models.
        .map((model: IAvailableModel) => ({ ...model, id: model.id.replace(/^models\//, '') }))
        .filter((model: IAvailableModel) => /^(gemini|gemma)/i.test(model.id)))
      .catch((error) => {
        this.log(`Error fetching models: ${error}`);
        return [];
      });
  }

  /**
   * Same sources as the desktop server, most reliable first:
   * 1. `inputTokenLimit` from Gemini's own model list (the OpenAI-compatible listing the picker uses
   *    does not carry it), cached for an hour and shared by every instance with the same key.
   * 2. The Gemini model map - see `contextWindows/modelMap`.
   * The map answers right away while the model list is still loading. Null when neither knows the model.
   */
  override async contextWindow(): Promise<number | null> {
    try {
      const cache = sharedContextWindowCache('gemini', this.apiKey ?? '', () => ({
        ttl: MODEL_LIST_TTL,
        fetchAll: () => geminiContextWindows(this.apiKey),
      }));
      const listed = cache.get(this.model);
      const ensuring = cache.ensure(this.model);
      if (listed) return listed;

      const mapped = await MODEL_MAP.get('gemini', this.model, { wait: false });
      if (mapped) return mapped;
      await ensuring;
      return cache.get(this.model) ?? await MODEL_MAP.get('gemini', this.model);
    } catch {
      return null;
    }
  }

  async loadNewModel(model: string) {
    this.model = model;
  }

  /**
   * This is a stub method for compliance with the base class.
   * We don't need to unload the model here since that is not supported by this provider.
   */
  async unloadModel() {
    return;
  }
}

export default GeminiProvider;
