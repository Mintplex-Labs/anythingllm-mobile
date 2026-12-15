import BaseOpenAILikeProvider, { IAvailableModel } from "../baseOpenAILikeProvider";
import OpenAILite from "@/utils/openai";
import { authHeaders, cachedContextWindow, fetchJSON, originOf } from "../contextWindows";

/** Model id -> context window for every model LocalAI serves. Port of `LocalAiLLM.#fetchContextWindows`. */
async function localAIContextWindows(origin: string, apiKey: string | null): Promise<Record<string, number>> {
  const headers = authHeaders(apiKey);
  const { data: models = [] } = await fetchJSON(`${origin}/v1/models`, { headers });
  if (!models?.length) return {};

  // Older LocalAI versions do not have the capabilities route.
  const capabilities: { id: string; context_size?: number }[] = await fetchJSON(`${origin}/v1/models/capabilities`, { headers })
    .then(({ data = [] }) => (Array.isArray(data) ? data : []))
    .catch(() => []);
  const needsEstimate = models.filter(({ id }: { id: string }) => !capabilities.find((m) => m.id === id)?.context_size);
  const estimates = await Promise.all(needsEstimate.map(({ id }: { id: string }) =>
    fetchJSON(`${origin}/api/models/vram-estimate`, { method: 'POST', headers, body: JSON.stringify({ model: id }) })
      .then((estimate) => ({ id, context_size: estimate?.context_length }))
      .catch(() => ({ id, context_size: undefined }))));

  const limits: Record<string, number> = {};
  for (const { id, context_size } of [...capabilities, ...estimates])
    if (Number(context_size) > 0) limits[id] = Number(context_size);
  return limits;
}

export interface LocalAIProviderConfig {
  provider: string;
  config?: {
    baseURL?: string;
    apiKey?: string;
    model?: string;
  }
}

/**
 * LocalAI - self-hosted OpenAI-compatible server. The user supplies the base URL; the API key is optional.
 */
class LocalAIProvider extends BaseOpenAILikeProvider {
  public isExternalProvider: boolean = true;
  private baseURL: string = '';
  private apiKey: string | null = null;

  public model: string;
  private connectionProvider: string;
  protected client: OpenAILite;
  protected isOTypeModel: boolean = false;

  constructor({ provider = 'localai', config = {} }: LocalAIProviderConfig) {
    super({ provider, config });

    if (config.baseURL) this.baseURL = config.baseURL;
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

  override async availableModels(): Promise<IAvailableModel[]> {
    return await this.client.models.list()
      .then((models) => models.data)
      .catch((error) => {
        this.log(`Error fetching models: ${error}`);
        return [];
      });
  }

  /**
   * Same lookup as the desktop server: the resolved `context_size` from `/v1/models/capabilities`, or for
   * older LocalAI versions without it, the `context_length` read from the GGUF by `/api/models/vram-estimate`.
   * Cached for 5 minutes and shared by every instance with the same connection. Null when LocalAI reports
   * neither for the model or could not be asked.
   */
  override async contextWindow(): Promise<number | null> {
    const origin = originOf(this.baseURL);
    if (!origin) return null;
    return cachedContextWindow('localai', `${origin}|${this.apiKey ?? ''}`, this.model, () => ({
      fetchAll: () => localAIContextWindows(origin, this.apiKey),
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

export default LocalAIProvider;
