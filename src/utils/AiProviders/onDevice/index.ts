import { defaultModels } from "@/utils/models";
import LlamaRnWrapper, { ILlamaRnStreamCallback, OnDeviceRuntimeInfo } from "./llamaRn";
import BaseOpenAILikeProvider, { ICompleteResponse, IStreamCallback, IStreamEvent, PromptShape, UtilityCompletionOptions, withoutImageAttachments } from "../baseOpenAILikeProvider";
import { type CompactionChatMessage } from "@/utils/chat/contextCompaction";
import TokenManager from "@/utils/tiktoken";
import OpenAILite from "@/utils/openai";
import MODEL_CARDS, { EMBEDDING_MODEL, RERANKER_MODEL } from "@/utils/models/defaults";
import { DEFAULT_GGUF_FOLDER } from "@/utils/models/manager";
import * as RNFS from '@dr.pogodin/react-native-fs';
import Workspace from "@/database/models/Workspace";
import { DynamicChatMessage } from "@/screens/WorkspaceChat/ChatHistory";
import ToolsManager from "@/utils/ToolsManager";
import ImportedModels, { describeImportedModel } from "@/utils/models/imported";
import i18n from "@/i18n";
import { throwIfAborted } from "@/utils/chat/abort";
import { type Model } from "@/utils/types";

export type IOnDeviceStreamCallback = ILlamaRnStreamCallback;

/** Shape of an entry returned by `OnDeviceProvider.availableModels()` */
export type IOnDeviceAvailableModel = {
  id: string;
  modelId: string;
  name: string;
  description: string;
  size: number | string;
  downloadUrl: string;
  isPreset: boolean;
  /** Display name of the organisation behind the model (Google, IBM Research, ...). Used to group lists. */
  provider?: string;
  /** True when the model was found in storage but is not in any list we know about */
  isUnknown?: boolean;
  /** True when the user added this model from Hugging Face (see `utils/models/imported`) */
  isImported?: boolean;
  imageUrl?: string | null;
  /** Vision projector that must be downloaded next to the model for image input - catalog models only. */
  mmproj?: Model['mmproj'];
}
export type OnDeviceProviderConstructorProps = { config: { model: string | null } }

export default class OnDeviceProvider extends BaseOpenAILikeProvider {
  static instance: OnDeviceProvider;

  protected provider: string;
  protected config: any;
  // @ts-ignore - this is a valid property for this class
  public model: string | null;

  protected submodule: LlamaRnWrapper | null = null;
  protected client: OpenAILite;
  protected isOTypeModel: boolean;

  constructor({ config }: OnDeviceProviderConstructorProps) {
    super({ provider: 'native', config });

    // For compilance with the base class - we stub it here.
    this.client = new OpenAILite();
    this.isOTypeModel = false;

    this.provider = 'native';
    this.config = config;
    this.model = this.config.model;

    if (this.model) {
      this.submodule = this.setSubmodule(this.model);
      this.log(`${this.name}::${this.submodule.name} initialized with model ${this.model}`);
    }
  }

  log = (text: string, ...args: any[]) => {
    console.log(`\x1b[36m[${this.constructor.name}:${this.submodule?.name || 'no-model'}]\x1b[0m ${text}`, ...args);
  }

  private setSubmodule(model: string) {
    if (!model) throw new Error('No model provided to setSubmodule');
    return new LlamaRnWrapper({ model, parent: this });
  }

  static getInstance(props: OnDeviceProviderConstructorProps) {
    if (!OnDeviceProvider.instance) OnDeviceProvider.instance = new OnDeviceProvider(props);
    return OnDeviceProvider.instance;
  }

  /**
   * Delegates to the submodule to cleanup the model.
   */
  async unloadModel() {
    if (this.submodule) {
      await this.submodule.cleanup();
    }
  }

  get name() {
    return this.provider;
  }

  /**
   * Runtime details of the currently loaded GGUF model (null when nothing is loaded).
   */
  get runtimeInfo(): OnDeviceRuntimeInfo | null {
    return this.submodule?.runtimeInfo ?? null;
  }

  /** Model file size and load state for the low-memory warning (null when no model is selected). */
  async memoryProfile() {
    return this.submodule?.memoryProfile() ?? null;
  }

  /**
   * Whether the selected model can take image input right now (vision capability + mmproj on disk).
   * This is a filesystem check, not a model load, so it is cheap enough to call from the UI.
   */
  async supportsVision(): Promise<boolean> {
    return OnDeviceProvider.modelSupportsVision(this.model);
  }

  static modelSupportsVision(modelId: string | null | undefined): Promise<boolean> {
    return LlamaRnWrapper.modelSupportsVision(modelId);
  }

  /** Reload the loaded model before the next prompt (eg: its vision projector was just downloaded). */
  requestReload() {
    this.submodule?.requestReload();
  }

  /**
   * Interrupts the response currently being generated, if any.
   */
  async stopGeneration() {
    if (this.submodule) await this.submodule.stop();
  }

  /**
   * Streams one LLM round through llama.rn, forwarding the turn's abort signal so
   * generation can be interrupted mid-response.
   */
  private runSubmoduleStream(messages: any[], callback: (token: string) => void, availableTools: any[]): Promise<ICompleteResponse> {
    if (!this.submodule) throw new Error(i18n.t('models.no_model_loaded_error'));
    return this.submodule.streamGetChatCompletion(messages, callback, availableTools, this.abortSignal);
  }

  async loadNewModel(model: string | null) {
    if (!model) {
      this.log('No model provided to loadNewModel - cleaning up.');
      if (this.submodule) {
        await this.submodule.cleanup();
        this.submodule = null;
      }
      this.model = null;
      return;
    }

    if (this.model === model) return;
    this.model = model;
    if (this.submodule) {
      await this.submodule.cleanup();
    }
    this.submodule = this.setSubmodule(this.model);
    this.log(`${this.name}::${this.submodule.name} re-initialized with model ${this.model}`);
  }

  /**
   * Turns a storage folder name like "Lucy-gguf" or "Qwen3-1.7B-GGUF" into a
   * readable title like "Lucy" or "Qwen3 1.7B".
   */
  static humanizeModelFolderName(folderName: string) {
    return folderName
      .replace(/[-_.]?gguf$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim()
      .replace(/^./, c => c.toUpperCase());
  }

  /**
   * Scans the gguf storage folder for models that are installed on the device
   * but are not part of any list we know about (eg: a model we removed from
   * the catalog, or one added by hand). These are returned as generic entries
   * so the user can still see, select and uninstall them.
   *
   * Storage layout is `models/gguf/<creator>/<model>/<file>.gguf`, mirroring
   * the HuggingFace url the file was downloaded from, so we can rebuild a url
   * that `resolveDestinationPathFromGGUFUrl` resolves back to the same path.
   */
  async discoverUnknownStoredModels(knownModelIds: string[]): Promise<IOnDeviceAvailableModel[]> {
    const known = new Set([...knownModelIds, EMBEDDING_MODEL.modelId, RERANKER_MODEL.modelId]);
    // Imported models are keyed `org/repo/file.gguf`, so their folder is known by prefix.
    const knownFolders = new Set(
      [...known].map(id => (id.endsWith('.gguf') ? id.split('/').slice(0, 2).join('/') : id)),
    );
    const unknownModels: IOnDeviceAvailableModel[] = [];

    try {
      if (!(await RNFS.exists(DEFAULT_GGUF_FOLDER))) return [];
      const creators = (await RNFS.readDir(DEFAULT_GGUF_FOLDER)).filter(item => item.isDirectory());

      for (const creator of creators) {
        const modelDirs = (await RNFS.readDir(creator.path)).filter(item => item.isDirectory());
        for (const modelDir of modelDirs) {
          const modelId = `${creator.name}/${modelDir.name}`;
          if (knownFolders.has(modelId)) continue;

          const ggufFile = (await RNFS.readDir(modelDir.path)).find(file => file.isFile() && file.name.toLowerCase().endsWith('.gguf'));
          if (!ggufFile) continue;

          unknownModels.push({
            id: modelId,
            modelId,
            name: OnDeviceProvider.humanizeModelFolderName(modelDir.name),
            description: i18n.t('models.unknown_model_description', { modelId }),
            size: Number(ggufFile.size),
            downloadUrl: `https://huggingface.co/${modelId}/resolve/main/${ggufFile.name}`,
            isPreset: false,
            isUnknown: true,
            imageUrl: null,
          });
        }
      }
    } catch (error) {
      this.log('Failed to scan storage for unknown models', error);
    }

    return unknownModels;
  }

  // @ts-ignore
  override async availableModels(): Promise<IOnDeviceAvailableModel[]> {
    // Presets alias a catalog entry (same modelId + url). Prefer the catalog's exact byte
    // count over the preset's display string so memory-fit badges and the download
    // confirmation work from the same number.
    const basicModels: IOnDeviceAvailableModel[] = MODEL_CARDS.map(m => ({
      id: m.id,
      name: i18n.t(m.name),
      description: i18n.t(m.description),
      size: defaultModels.find(d => d.id === m.modelId)?.size ?? m.size,
      modelId: m.modelId,
      downloadUrl: m.tag,
      isPreset: true,
    }));

    const crossPlatformModels: IOnDeviceAvailableModel[] = defaultModels
      .map(m => ({ ...m, id: m.id.endsWith('.gguf') ? m.id.split('/').slice(0, -1).join('/') : m.id }))
      .map(m => {
        return {
          id: m.id,
          // @ts-ignore
          description: m.description ? i18n.t(m.description) : '',
          name: m.name,
          size: m.size,
          modelId: m.id,
          downloadUrl: m.downloadUrl || '',
          isPreset: false,
          provider: m.author,
          // @ts-ignore
          imageUrl: m.imageUrl ?? null,
          mmproj: m.mmproj,
        }
      });
    const importedModels: IOnDeviceAvailableModel[] = (await ImportedModels.list()).map(m => ({
      id: m.modelId,
      modelId: m.modelId,
      name: m.name,
      description: m.repoId ? describeImportedModel(m) : m.description,
      size: m.size,
      downloadUrl: m.downloadUrl,
      isPreset: false,
      isImported: true,
      provider: m.author,
      imageUrl: null,
    }));
    const knownModels = [...basicModels, ...crossPlatformModels, ...importedModels];
    const unknownModels = await this.discoverUnknownStoredModels(knownModels.map(m => m.modelId));
    return [
      ...knownModels,
      ...unknownModels,
    ];
  }

  async runBasicChatCompletion(messages: any[]): Promise<ICompleteResponse> {
    return this.submodule!.getChatCompletion(messages);
  }

  /** The workspace context length the model is loaded with. */
  override async contextWindow(): Promise<number | null> {
    return this.submodule?.contextLength ?? this.workspace?.contextLength ?? LlamaRnWrapper.DEFAULT_CONTEXT_LENGTH;
  }

  /**
   * A tool-free llama.rn completion for housekeeping (eg: chat summaries). Queued behind any running
   * generation, and cancelled by `options.signal` only - never by the stop button of a reply.
   */
  override async utilityCompletion(messages: { role: string; content: string }[], options: UtilityCompletionOptions = {}): Promise<string> {
    if (!this.submodule) throw new Error(i18n.t('models.no_model_loaded_error'));
    const text = await this.submodule.completeUtility(messages as CompactionChatMessage[], options.maxTokens, options.signal ?? null);
    throwIfAborted(options.signal);
    return text;
  }

  /**
   * Memories share the small on-device window with history and RAG, so the always-on block gets a
   * fixed slice of the prompt budget (a 2k window with 35% held for the reply leaves ~130 tokens,
   * about four or five short facts). Anything beyond it is retrieved per prompt instead.
   */
  static MEMORY_BUDGET_RATIO = 0.1;
  protected override memoryTokenBudget(): number {
    const promptBudget = this.submodule?.promptBudget
      ?? Math.floor((this.workspace?.contextLength ?? LlamaRnWrapper.DEFAULT_CONTEXT_LENGTH) * (1 - LlamaRnWrapper.RESPONSE_RESERVE_RATIO));
    return Math.max(48, Math.floor(promptBudget * OnDeviceProvider.MEMORY_BUDGET_RATIO));
  }

  /**
   * Fits the prompt to the on-device context window before it is rendered:
   *  - RAG chunks are capped to their share of the prompt budget (they are prepended to the latest user message, which pruning only shrinks as a last resort)
   *  - the oldest chats are replaced by the thread's newest summary (see `ContextCompactor`)
   * `buildPrompt` already cut the history after the newest saved summary and passes it in `summary`.
   * Compaction normally runs in the background after each reply (`scheduleCompaction`), so this
   * only summarises inline when history outgrew the budget since then - the user sees a status line for it.
   */
  protected override async shapePrompt(rawShape: PromptShape, { threadSlug, onStatus }: { threadSlug: string | null; onStatus?: (status: string) => void }): Promise<PromptShape> {
    if (!this.submodule) return rawShape;
    // Photos from earlier turns are never re-sent on-device: each one costs hundreds of tokens of a
    // 1-2k window and seconds of CPU to re-encode. Only the images on the prompt being sent go to the
    // model (see `buildPrompt`); the summariser also only ever sees text (`ContextCompactor.toMessages`).
    const shape: PromptShape = { ...rawShape, history: withoutImageAttachments(rawShape.history) };
    const contextTexts = await this.submodule.fitContextTexts(shape.contextTexts);
    if (!threadSlug || !shape.history.length) return { ...shape, contextTexts };

    const compactor = this.submodule.compactor;
    const workspaceSlug = this.workspace?.slug ?? '';
    const base = shape.summaryRecord ?? null;
    let resolved = { summary: shape.summary, coveredCount: base?.chatCount ?? 0, recent: shape.history, record: base };

    if (compactor.isRunning) {
      this.log('A background compaction is still running - waiting for it before building the prompt');
      onStatus?.(i18n.t('models.status.summarizing'));
      resolved = await compactor.compact({ threadSlug, workspaceSlug, history: shape.history, base, trigger: 'inline before prompt, after waiting on background pass' });
    } else if (await compactor.shouldCompact(resolved.recent)) {
      this.log('History outgrew the prompt budget since the last background pass (or that pass was skipped/failed) - compacting before this prompt');
      onStatus?.(i18n.t('models.status.summarizing'));
      resolved = await compactor.compact({ threadSlug, workspaceSlug, history: shape.history, base, trigger: 'inline before prompt' });
    }
    if (resolved.summary) {
      this.log(`Sending a summary in place of the ${resolved.coveredCount} oldest chat(s); ${resolved.recent.length} sent verbatim`);
      onStatus?.(i18n.t('models.status.using_summary', { count: resolved.coveredCount }));
    }
    return { history: resolved.recent, contextTexts, summary: resolved.summary, summaryRecord: resolved.record };
  }

  /**
   * Folds old chats into the thread summary once history is over the trigger, so the next prompt
   * is already compacted when the user sends it. Fire-and-forget: the compactor never throws and
   * llama.rn rounds are queued, so a prompt sent meanwhile simply waits its turn.
   */
  private scheduleCompaction(messages: DynamicChatMessage[], textResponse: string) {
    if (!this.submodule) return;
    const last = messages[messages.length - 1];
    const threadSlug = last?.workspaceThreadSlug;
    if (!threadSlug || !last.uuid) return;
    const history = [...messages.slice(0, -1), { ...last, response: { ...(last.response as any), textResponse } }];
    this.submodule.compactor
      .compact({ threadSlug, workspaceSlug: this.workspace?.slug ?? '', history, trigger: 'background after reply' })
      .catch((error) => this.log('Background context compaction failed', error));
  }

  override async chat({
    messages,
    streaming = false,
    onComplete = () => { },
    onStream = () => { },
  }: {
    messages: DynamicChatMessage[];
    streaming?: boolean;
    onComplete?: (response: any) => void;
    onStream?: IStreamCallback | IOnDeviceStreamCallback;
    /** Accepted for signature parity with the cloud providers - scheduled jobs never run on-device */
    toolset?: unknown;
    autoApproveTools?: boolean;
  }) {
    if (!this.submodule || !this.model) throw new Error(i18n.t('models.no_model_loaded_error'));
    // Loading a GGUF into memory can take several seconds on first use - surface it in the
    // activity chain instead of leaving the user staring at an empty bubble.
    if (streaming && this.runtimeInfo === null) {
      onStream('report_status', i18n.t('models.status.loading_model'));
    }
    const { formattedMessages, citations } = await this.buildPrompt(messages, streaming ? (status) => onStream('report_status', status) : undefined);
    if (!streaming) {
      const response = await this.submodule.getChatCompletion(formattedMessages as any);
      onComplete({
        textResponse: response.textResponse,
        metrics: response.metrics,
      });
      return;
    }

    let availableTools = await ToolsManager.injectAvailableTools();
    const lastUserMessage = [...formattedMessages].reverse().find(m => m.role === 'user');
    const userPrompt = typeof lastUserMessage?.content === 'string' ? lastUserMessage.content : '';
    availableTools = await ToolsManager.rerankTools(
        availableTools, userPrompt, 'on-device',
        (status) => onStream('report_status', status),
    );
    this.log(`Streaming ${this.model} on CPU`);
    this.log('Available tools:', availableTools.map(t => t.function.name));
    let fullResult = await this.runSubmoduleStream(formattedMessages as any, (token: string) => onStream('chunk', token), availableTools);
    // `stopCompletion` makes llama.rn return the partial text as a normal result - never
    // treat an aborted round as a finished reply (no tool calls, no completion event).
    throwIfAborted(this.abortSignal);

    // Recursive tool call loop
    const finalResult = await ToolsManager.toolCallLoop({
      currentResponse: fullResult,
      runStreamCompletion: async (messages: any[], callback: IOnDeviceStreamCallback | IStreamCallback, availableTools: any[]) => {
        const result = await this.runSubmoduleStream(messages, callback as any, availableTools);
        throwIfAborted(this.abortSignal);
        return result;
      },
      streamEmitter: (event: IStreamEvent, data: any) => onStream(event, data),
      currentMessageHistory: formattedMessages,
      signal: this.abortSignal,
      maxToolResultChars: this.submodule.maxToolResultChars,
      maxToolCalls: Workspace.maxToolCallsFor(this.workspace, 'on-device'),
    });

    throwIfAborted(this.abortSignal);
    if (finalResult.truncatedByContext) onStream('report_status', i18n.t('models.status.reply_truncated'));
    if (fullResult.metrics) onStream('report_metrics', {
      ...fullResult.metrics,
      // The prompt of the last round holds every earlier round too, so it is what fills the window.
      context_tokens: finalResult.metrics?.context_tokens ?? fullResult.metrics.context_tokens,
      // Tools are only rendered into the prompt when the model's template takes them.
      tool_tokens: this.submodule.supportsNativeToolCalling && availableTools.length
        ? new TokenManager().countFromString(JSON.stringify(availableTools))
        : 0,
      ...(finalResult.truncatedByContext ? { truncated: true, context_full: true } : {}),
    });
    if (citations) onStream('report_citations', citations);
    onStream('complete', '');
    this.scheduleCompaction(messages, finalResult.textResponse);
  }
}