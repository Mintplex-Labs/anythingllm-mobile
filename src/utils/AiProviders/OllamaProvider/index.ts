import BaseOpenAILikeProvider, { IStreamableResponse } from "../baseOpenAILikeProvider";
import OpenAILite from "@/utils/openai";
import { LOADED_MODEL_TTL, cachedContextWindow, ollamaLoadedContextWindows, originOf } from "../contextWindows";

export interface OllamaProviderConfig {
  provider: string;
  config?: {
    baseURL?: string;
    model?: string;
    apiKey?: string;
  }
}

export interface OllamaModel {
  id: string;
  object: string;
  owned_by: string;
}

function ollamaBaseURLFormatter(baseURL?: string) {
  if (!baseURL) return '';
  try {
    const url = new URL(baseURL);
    url.pathname = '/v1';
    return url.href;
  } catch (error) {
    return baseURL;
  }
}

class OllamaProvider extends BaseOpenAILikeProvider {
  private baseURL: string = '';
  private apiKey: string | null = null;
  private modelCapabilities: { [modelName: string]: { tools: boolean } } = {};

  public model: string;
  private connectionProvider: string;
  protected client: OpenAILite;
  protected isOTypeModel: boolean = false; // always false for LMStudio
  public isExternalProvider: boolean = true;

  constructor({ provider = 'ollama', config = {} }: OllamaProviderConfig) {
    config.baseURL = ollamaBaseURLFormatter(config.baseURL);
    super({ provider, config });

    // Random other properties we may or may not need
    for (const key in config) {
      if (config.hasOwnProperty(key)) {
        this[key] = config[key];
      }
    }

    if (config.baseURL) this.baseURL = ollamaBaseURLFormatter(config.baseURL);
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

  /**
   * Ollama lists installed models on its native `/api/tags` endpoint (not under `/v1`).
   * Response shape: `{ models: [{ name, model, details: { family, ... } }] }` - mapped to the
   * OpenAI style `{ id, object, owned_by }` every other provider returns.
   */
  override async availableModels(): Promise<OllamaModel[]> {
    try {
      if (!this.baseURL) throw new Error('No base URL configured');
      const apiBaseUrl = new URL(this.baseURL).origin; // api/tags is not under v1/
      const res = await fetch(`${apiBaseUrl}/api/tags`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(this.apiKey ? { 'Authorization': `Bearer ${this.apiKey}` } : {}),
        },
      });
      if (!res.ok) throw new Error(`Request failed with status ${res.status}`);
      const data: { models?: { name?: string; model?: string; details?: { family?: string } }[] } = await res.json();
      if (!Array.isArray(data?.models)) throw new Error('Response did not contain a "models" array.');
      return data.models
        .map((model) => ({
          id: model.name || model.model || '',
          object: 'model',
          owned_by: model.details?.family || 'ollama',
        }))
        .filter((model) => !!model.id);
    } catch (error) {
      this.log(`Error fetching models: ${error}`);
      return [];
    }
  }

  /**
   * The context length Ollama loaded the model with, from `/api/ps`. We chat over `/v1`, which cannot
   * set `num_ctx`, so this - not the most the model supports - is the real limit.
   * Null until the model has been loaded once on this connection (eg: before the first reply); after
   * that the last known value is kept while Ollama unloads the model between chats.
   */
  override async contextWindow(): Promise<number | null> {
    const origin = originOf(this.baseURL);
    if (!origin) return null;
    return cachedContextWindow('ollama', `${origin}|${this.apiKey ?? ''}`, this.model, () => ({
      ttl: LOADED_MODEL_TTL,
      // Ollama resolves an untagged model name to its :latest tag.
      normalize: (model) => model.split('/').pop()?.includes(':') ? model : `${model}:latest`,
      fetchAll: () => ollamaLoadedContextWindows(origin, this.apiKey),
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

  /**
   * Grabs the model details (license, capabilites, etc) from the internal Ollama API endpoint so that
   * we can know more information about a model before using it.
   * @param param0 
   */
  async getModelDetails({
    baseUrl = this.baseURL,
    modelTag = this.model
  }: { baseUrl: string, modelTag: string }) {
    try {
      const apiBaseUrl = new URL(baseUrl).origin; // api/show is not under v1/
      const details: null | { capabilities: string[] } = await fetch(`${apiBaseUrl}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelTag }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`Failed to fetch model details for ${modelTag}. Assuming no tool support.`)
          return res.json();
        })
        .catch((error) => {
          this.log('getModelDetails', error)
          return null;
        })

      return details;
    } catch (error) {
      this.log(`Error checking tag details for ${modelTag}:`, error);
      return false;
    }
  }

  /**
   * Check if the current model for the provider has the ability to call tools
   * This is determined by the Ollama API and will determine if tools are passed into the model during
   * chat completion since if we send tools Ollama will crash.
   * @returns 
   */
  private async checkToolSupport(): Promise<boolean> {
    if (this.modelCapabilities[this.model]?.tools !== undefined) return this.modelCapabilities[this.model].tools;

    try {
      const modelTagDetails = await this.getModelDetails({ baseUrl: this.baseURL, modelTag: this.model });
      if (!modelTagDetails) throw new Error('Could not fetch tag details for model')
      const hasToolSupport = modelTagDetails?.capabilities?.includes('tools') || false;
      this.modelCapabilities[this.model] = { tools: hasToolSupport };
      return hasToolSupport;
    } catch (error) {
      this.log(`Error checking tool support for ${this.model}:`, error);
      this.modelCapabilities[this.model] = { tools: false };
      return false;
    }
  }

  /*
   * Override for streamGetChatCompletion to check if the model supports tools.
   *
   * In Ollama, some models support tools so we need to check via the API
   * to see if the model supports tools. We must remove the tools from the request
   * if the model does not support tools or else Ollama will throw an error.
  */
  override async streamGetChatCompletion(messages: any[] = [], availableTools: any[] = [], signal?: AbortSignal | null): Promise<IStreamableResponse> {
    let tools = availableTools;
    if (availableTools.length > 0 && !(await this.checkToolSupport())) {
      this.log(`Model ${this.model} does not support tools, removing them from request.`);
      tools = [];
    }

    return super.streamGetChatCompletion(messages, tools, signal);
  }
}

export default OllamaProvider;