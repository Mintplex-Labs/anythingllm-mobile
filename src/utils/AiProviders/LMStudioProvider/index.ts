import BaseOpenAILikeProvider from "../baseOpenAILikeProvider";
import OpenAILite from "@/utils/openai";
import { LOADED_MODEL_TTL, authHeaders, cachedContextWindow, fetchJSON, originOf } from "../contextWindows";

export interface LMStudioProviderConfig {
  provider: string;
  config?: {
    baseURL?: string;
    model?: string;
    apiKey?: string;
  }
}

export interface LMStudioModel {
  id: string;
  object: string;
  owned_by: string;
}

function lmStudioBaseURLFormatter(baseURL?: string) {
  if (!baseURL) return '';
  try {
    const url = new URL(baseURL);
    url.pathname = '/v1';
    return url.href;
  } catch (error) {
    return baseURL;
  }
}

class LMStudioProvider extends BaseOpenAILikeProvider {
  private baseURL: string = '';
  private apiKey: string | null = null;
  public isExternalProvider: boolean = true;

  public model: string;
  private connectionProvider: string;
  protected client: OpenAILite;
  protected isOTypeModel: boolean = false; // always false for LMStudio

  constructor({ provider = 'lmstudio', config = {} }: LMStudioProviderConfig) {
    config.baseURL = lmStudioBaseURLFormatter(config.baseURL);
    super({ provider, config });

    // Random other properties we may or may not need
    for (const key in config) {
      if (config.hasOwnProperty(key)) {
        this[key] = config[key];
      }
    }

    if (config.baseURL) this.baseURL = lmStudioBaseURLFormatter(config.baseURL);
    if (config.apiKey) this.apiKey = config.apiKey;
    this.model = config.model || 'Unknown Model';
    this.connectionProvider = provider;

    this.client = new OpenAILite({
      ...(this.apiKey ? { apiKey: this.apiKey } : {}),
      ...(this.baseURL ? { baseURL: this.baseURL } : {}),
    });
    this.log(`${this.connectionProvider} initialized with model ${this.model}`);
  }

  protected log = (text: string, ...args: any[]) => {
    console.log(`\x1b[36m[${this.constructor.name}]\x1b[0m ${text}`, ...args);
  }

  override async availableModels(): Promise<LMStudioModel[]> {
    return await this.client.models.list()
      .then((models) => models.data.map((model: LMStudioModel) => model))
      .catch((error) => {
        this.log(`Error fetching models: ${error}`);
        return [];
      });
  }

  /**
   * The context length the model is currently loaded with in LM Studio (`loaded_context_length` on
   * `/api/v0/models`), same as the desktop server. This is the real limit of a loaded model, whatever
   * the most it supports is. Null when the model is not loaded or LM Studio could not be asked.
   */
  override async contextWindow(): Promise<number | null> {
    const origin = originOf(this.baseURL);
    if (!origin) return null;
    return cachedContextWindow('lmstudio', `${origin}|${this.apiKey ?? ''}`, this.model, () => ({
      // The loaded length changes whenever the model is reloaded in LM Studio.
      ttl: LOADED_MODEL_TTL,
      fetchAll: async () => {
        const { data: models = [] } = await fetchJSON(`${origin}/api/v0/models`, { headers: authHeaders(this.apiKey) });
        const limits: Record<string, number | null> = {};
        for (const model of models ?? []) {
          if (!model?.id || model.type === 'embeddings') continue;
          // A model that is no longer loaded forgets its old length.
          limits[model.id] = Number(model.loaded_context_length) > 0 ? Number(model.loaded_context_length) : null;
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

export default LMStudioProvider;