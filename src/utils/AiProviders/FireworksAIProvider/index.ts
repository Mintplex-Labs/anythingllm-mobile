import BaseOpenAILikeProvider, { IAvailableModel } from "../baseOpenAILikeProvider";
import OpenAILite from "@/utils/openai";
import { MODEL_LIST_TTL, cachedContextWindow, contextWindowsFromModels, withTimeout } from "../contextWindows";

export interface FireworksAIProviderConfig {
  provider: string;
  config?: {
    apiKey?: string;
    model?: string;
  }
}

/**
 * FireworksAI - hosted OpenAI-compatible API. Only the API key and model are configurable.
 */
class FireworksAIProvider extends BaseOpenAILikeProvider {
  public isExternalProvider: boolean = true;
  private baseURL: string = 'https://api.fireworks.ai/inference/v1';
  private apiKey: string | null = null;

  public model: string;
  private connectionProvider: string;
  protected client: OpenAILite;
  protected isOTypeModel: boolean = false;

  constructor({ provider = 'fireworksai', config = {} }: FireworksAIProviderConfig) {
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

  protected log = (text: string, ...args: any[]) => {
    console.log(`\x1b[36m[${this.constructor.name}]\x1b[0m ${text}`, ...args);
  }

  override async availableModels(): Promise<IAvailableModel[]> {
    return await this.client.models.list()
      .then((models) => models.data
        // Fireworks lists many non-chat models - the ones without a context length are not chat models.
        .filter((model: IAvailableModel & { context_length?: number }) => model.hasOwnProperty('context_length')))
      .catch((error) => {
        this.log(`Error fetching models: ${error}`);
        return [];
      });
  }

  /**
   * `context_length` from Fireworks' model list, same as the desktop server. The list is cached for an
   * hour and shared by every instance with the same key. Null when the list has no such model or could
   * not be fetched.
   */
  override async contextWindow(): Promise<number | null> {
    return cachedContextWindow('fireworksai', this.apiKey ?? '', this.model, () => ({
      ttl: MODEL_LIST_TTL,
      fetchAll: async () => contextWindowsFromModels((await withTimeout(this.client.models.list())).data, 'context_length'),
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

export default FireworksAIProvider;
