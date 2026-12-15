import BaseOpenAILikeProvider, { IAvailableModel } from "../baseOpenAILikeProvider";
import OpenAILite from "@/utils/openai";
import { LOADED_MODEL_TTL, authHeaders, cachedContextWindow, fetchJSON } from "../contextWindows";

export interface LemonadeProviderConfig {
  provider: string;
  config?: {
    baseURL?: string;
    apiKey?: string;
    model?: string;
  }
}

/**
 * Lemonade serves its OpenAI-compatible API under `/api/v1` (not `/v1`), so normalize whatever
 * host the user typed to that path. Mirrors `parseLemonadeServerEndpoint` in the desktop server.
 */
function lemonadeBaseURLFormatter(baseURL?: string) {
  if (!baseURL) return '';
  try {
    const url = new URL(baseURL);
    url.pathname = '/api/v1';
    return url.href;
  } catch (error) {
    return baseURL;
  }
}

/**
 * Lemonade - self-hosted OpenAI-compatible server. The user supplies the base URL; the API key is optional.
 */
class LemonadeProvider extends BaseOpenAILikeProvider {
  public isExternalProvider: boolean = true;
  private baseURL: string = '';
  private apiKey: string | null = null;

  public model: string;
  private connectionProvider: string;
  protected client: OpenAILite;
  protected isOTypeModel: boolean = false;

  constructor({ provider = 'lemonade', config = {} }: LemonadeProviderConfig) {
    super({ provider, config });

    if (config.baseURL) this.baseURL = lemonadeBaseURLFormatter(config.baseURL);
    if (config.apiKey) this.apiKey = config.apiKey;
    this.model = config.model || 'Unknown Model';
    this.connectionProvider = provider;

    this.client = new OpenAILite({
      ...(this.apiKey ? { apiKey: this.apiKey } : {}),
      ...(this.baseURL ? { baseURL: this.baseURL } : {}),
    });
    this.log(`${this.connectionProvider} initialized with model ${this.model}`);
  }

  /** Not confirmed to accept `stream_options` - metrics fall back to the local token estimate. */
  protected override supportsStreamUsage(): boolean {
    return false;
  }

  protected log = (text: string, ...args: any[]) => {
    console.log(`\x1b[36m[${this.constructor.name}]\x1b[0m ${text}`, ...args);
  }

  override async availableModels(): Promise<IAvailableModel[]> {
    return await this.client.models.list()
      .then((models) => models.data)
      .catch((error) => {
        this.log(`Error fetching models: ${error}`);
        return [];
      });
  }

  /**
   * The `ctx_size` Lemonade loaded the model with, from `/api/v1/health` (the route the desktop server
   * reads loaded models from). The desktop server instead uses a limit the user sets, which the app has
   * no setting for. Null until the model has been loaded once on this connection (eg: before the first
   * reply); after that the last known value is kept while Lemonade unloads it.
   */
  override async contextWindow(): Promise<number | null> {
    if (!this.baseURL) return null;
    return cachedContextWindow('lemonade', `${this.baseURL}|${this.apiKey ?? ''}`, this.model, () => ({
      ttl: LOADED_MODEL_TTL,
      fetchAll: async () => {
        const { all_models_loaded = [] } = await fetchJSON(`${this.baseURL.replace(/\/+$/, '')}/health`, { headers: authHeaders(this.apiKey) });
        const limits: Record<string, number> = {};
        for (const model of all_models_loaded ?? []) {
          const limit = Number(model?.recipe_options?.ctx_size);
          if (model?.model_name && limit > 0) limits[model.model_name] = limit;
        }
        return limits;
      },
    }));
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

export default LemonadeProvider;
