import BaseOpenAILikeProvider, { IAvailableModel } from "../baseOpenAILikeProvider";
import OpenAILite from "@/utils/openai";
import { MODEL_LIST_TTL, cachedContextWindow, contextWindowsFromModels, fetchJSON } from "../contextWindows";

/** The public list of text models. It needs no API key, so none is sent. */
const MODELS_URL = 'https://api.trustedrouter.com/v1/models?output_modalities=text&view=compact';

export interface TrustedRouterProviderConfig {
  provider: string;
  config?: {
    apiKey?: string;
    model?: string;
  }
}

/**
 * TrustedRouter - hosted OpenAI-compatible API. Only the API key and model are configurable.
 */
class TrustedRouterProvider extends BaseOpenAILikeProvider {
  public isExternalProvider: boolean = true;
  private baseURL: string = 'https://api.trustedrouter.com/v1';
  private apiKey: string | null = null;

  public model: string;
  private connectionProvider: string;
  protected client: OpenAILite;
  protected isOTypeModel: boolean = false;

  constructor({ provider = 'trustedrouter', config = {} }: TrustedRouterProviderConfig) {
    super({ provider, config });

    if (config.apiKey) this.apiKey = config.apiKey;
    this.model = config.model || 'Unknown Model';
    this.connectionProvider = provider;

    this.client = new OpenAILite({
      apiKey: this.apiKey,
      baseURL: this.baseURL,
      // App attribution - same values the OpenRouter provider sends.
      defaultHeaders: {
        'HTTP-Referer': 'https://anythingllm.com',
        'X-Title': 'AnythingLLM Mobile',
      },
    });
    this.log(`${this.connectionProvider} initialized with model ${this.model}`);
  }

  protected log = (text: string, ...args: any[]) => {
    console.log(`\x1b[36m[${this.constructor.name}]\x1b[0m ${text}`, ...args);
  }

  override async availableModels(): Promise<IAvailableModel[]> {
    return await fetchJSON(MODELS_URL)
      .then((models) => models.data)
      .catch((error) => {
        this.log(`Error fetching models: ${error}`);
        return [];
      });
  }

  /**
   * `context_length` from TrustedRouter's model list. The list is public, so it is cached for an hour
   * and shared by every instance whatever its key. Null when the list has no such model or could not
   * be fetched.
   */
  override async contextWindow(): Promise<number | null> {
    return cachedContextWindow('trustedrouter', '', this.model, () => ({
      ttl: MODEL_LIST_TTL,
      fetchAll: async () => contextWindowsFromModels((await fetchJSON(MODELS_URL)).data, 'context_length'),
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

export default TrustedRouterProvider;
