import BaseOpenAILikeProvider, { IAvailableModel } from "../baseOpenAILikeProvider";
import OpenAILite from "@/utils/openai";
import { MODEL_MAP } from "../contextWindows";

export interface DeepSeekProviderConfig {
  provider: string;
  config?: {
    apiKey?: string;
    model?: string;
  }
}

/**
 * DeepSeek - hosted OpenAI-compatible API. Only the API key and model are configurable.
 */
class DeepSeekProvider extends BaseOpenAILikeProvider {
  public isExternalProvider: boolean = true;
  private baseURL: string = 'https://api.deepseek.com/v1';
  private apiKey: string | null = null;

  public model: string;
  private connectionProvider: string;
  protected client: OpenAILite;
  protected isOTypeModel: boolean = false;

  constructor({ provider = 'deepseek', config = {} }: DeepSeekProviderConfig) {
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
   * DeepSeek thinking-mode models (deepseek-reasoner, v4 flash/pro, and newer) reject a request
   * whose assistant messages lack `reasoning_content`. There is no reliable way to detect which
   * models need it and all the current ones do, so every assistant message gets one - an empty
   * string when absent, same as the desktop aibitat provider's `injectReasoningContent`.
   */
  protected override formatMessagesForRequest(messages: any[] = []): any[] {
    return super.formatMessagesForRequest(messages).map((message) => {
      if (message?.role !== 'assistant' || 'reasoning_content' in message) return message;
      return { ...message, reasoning_content: '' };
    });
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
   * DeepSeek model map - see `contextWindows/modelMap`. Null for a model the map does not know.
   */
  override async contextWindow(): Promise<number | null> {
    return MODEL_MAP.get('deepseek', this.model);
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

export default DeepSeekProvider;
