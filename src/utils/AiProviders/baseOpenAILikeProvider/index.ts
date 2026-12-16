import Workspace, { type WorkspaceType } from "@/database/models/Workspace";
import { IAgentCitation, IAgentToolCall, IDocumentCitation, IToolApprovalRequest, IToolApprovalResult } from "@/database/models/WorkspaceChat";
import { DynamicChatMessage } from "@/screens/WorkspaceChat/ChatHistory";
import { formatChatHistory } from "@/utils/chat/helpers";
import { StreamMetrics } from "@/utils/chat/LLMPerformanceMonitor";
import { MonitoredStream } from "@/utils/chat/LLMPerformanceMonitor";
import LLMPerformanceMonitor from "@/utils/chat/LLMPerformanceMonitor";
import getEmbedder from "@/utils/Embedder";
import OpenAILite from "@/utils/openai";
import VectorDB, { SemanticSearchResult } from "@/utils/VectorDB";
import DocumentReranker from "@/utils/DocumentReranker";
import { type IAgentAction } from "@/database/models/WorkspaceChat";
import ToolsManager, { type ToolExecutionContext, type ToolManagerTool } from "@/utils/ToolsManager";
import { isAbortError, linkAbortSignal, throwIfAborted } from "@/utils/chat/abort";
import MemoryManager, { type PromptMemories } from "@/utils/Memories";
import Document from "@/database/models/Document";
import { estimateTokens, formatDocumentsBlock, type FullContextDocument } from "@/utils/documents/fullContext";
import i18n from "@/i18n";
import WorkspaceChatSummary, { type ChatSummaryType } from "@/database/models/WorkspaceChatSummary";
import { chatsAfterSummary } from "@/utils/chat/compaction";
import TokenManager from "@/utils/tiktoken";
import { contextLimitFlags } from "@/utils/chat/contextLimit";

interface BaseLLMProviderConfig {
  provider: string;
  config: { [key: string]: any };
}

export type ICompleteResponse = {
  textResponse: string;
  /** True when the reply stopped because the context window was full rather than because the model finished. */
  truncatedByContext?: boolean;
  /** True when the provider said the reply stopped at a token limit (`finish_reason: "length"`). */
  hitTokenLimit?: boolean;
  toolCalls?: {
    type: 'function'
    function: {
      name: string
      arguments: string
    }
    id?: string
    /** Provider specific payload that must be echoed back with the call (Gemini thought signatures). */
    extra_content?: any
  }[];
  metrics: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    outputTps: number;
    duration: number;
    /**
     * Size of the context window after this turn: the prompt of the turn's last completion plus its
     * reply. A turn with tool calls makes several completions, and `prompt_tokens` is only the first.
     */
    context_tokens?: number;
    /** Token estimate of the tool definitions sent with the turn. */
    tool_tokens?: number;
    /** The reply stopped at a token limit instead of where the model meant to end it. */
    truncated?: boolean;
    /** The context window was full: it cut the reply off, or older messages were left out of the prompt. */
    context_full?: boolean;
  },
}

export type IStreamableResponse = {
  stream: any;
  abortController: AbortController;
}

type IContent = {
  type: string;
  text?: string;
  image_url?: {
    url: string;
    detail: string;
  };
}

export type IStreamEvent = 'chunk' |
  'complete' |
  'abort' | // will throw and crash the app!
  'timed_out' |
  'report_citations' |
  'report_metrics' |
  'will_call_tools' |
  'report_tool_call' |
  'report_tool_call_result' |
  'report_action' |
  'report_in_progress_thought' |
  /** Short human readable progress line eg: "Searching the web for cats" - rolls up into the activity chain */
  'report_status' |
  /** A tool is asking the user for consent before continuing - renders an approve/reject card (see ToolApprovalManager) */
  'request_tool_approval' |
  /** The approval request settled (user answer, timeout or abort) - collapses the card into the activity chain */
  'report_tool_approval_result';
export type IStreamResponse = string | ICompleteResponse['metrics'] | IDocumentCitation[] | IAgentCitation[] | IAgentToolCall | IAgentAction | IToolApprovalRequest | IToolApprovalResult;
export type IStreamCallback = (
  event: IStreamEvent,
  response: IStreamResponse
) => void;

/**
 * An image sent along with a prompt. `contentString` is a base64 data URL (`data:image/jpeg;base64,...`)
 * of the already downscaled image - see `useAttachments` for the sizing rules. Stored verbatim on the
 * chat row (`response.attachments`) so the image can be shown in the history and re-sent to the model.
 */
export type IAttachment = {
  name: string;
  mime: string;
  contentString: string;
}

/**
 * Returns a shallow copy of the chats with their image attachments removed. Used where images would
 * only bloat the prompt: on-device history (re-encoding every old photo each turn is slow and eats the
 * context window) and any transcript handed to the summariser.
 */
export function withoutImageAttachments(chats: DynamicChatMessage[]): DynamicChatMessage[] {
  return chats.map((chat) => {
    if (!chat.response?.attachments?.length) return chat;
    return { ...chat, response: { ...chat.response, attachments: [] } };
  });
}

export type IAvailableModel = {
  id: string;
  object: string;
  owned_by: string;
}

/**
 * Reasoning models send their thinking as a separate delta/message field rather
 * than inline think tags, and every API names it differently. Mirrors
 * `extractReasoningContent` in the desktop server (utils/helpers/chat/responses.js).
 * - `reasoning_content`: DeepSeek, LM Studio, vLLM, Ollama's OpenAI endpoint
 * - `reasoning`: OpenRouter
 * - `thinking`: Ollama native
 */
export function extractReasoningContent(messageOrDelta: any): string | undefined {
  return (
    messageOrDelta?.reasoning_content ||
    messageOrDelta?.reasoning ||
    messageOrDelta?.thinking ||
    undefined
  );
}

/**
 * The pieces of a prompt a provider may reshape before it is rendered - see `shapePrompt`.
 */
export type PromptShape = {
  /** Saved chats sent verbatim, oldest first (the new user prompt is not included). */
  history: DynamicChatMessage[];
  /** RAG chunks that go into the system prompt. */
  contextTexts: string[];
  /** Summary of earlier chats that `history` no longer contains - rendered into the system prompt. */
  summary: string | null;
  /** The saved summary `summary` comes from, when there is one (see `WorkspaceChatSummary`). */
  summaryRecord?: ChatSummaryType | null;
};

/** Options for `utilityCompletion`. */
export type UtilityCompletionOptions = {
  /** Cancels the completion. The turn's own abort signal (`attachAbortSignal`) does not. */
  signal?: AbortSignal | null;
  /** Most tokens to generate. Only the on-device provider applies it. */
  maxTokens?: number;
};

/** How long the end of a reply waits to learn the model's context window before going on without it. */
const CONTEXT_WINDOW_WAIT_MS = 1_500;

class SilentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SilentError';
  }
}

export default abstract class BaseOpenAILikeProvider {
  protected _provider: string;
  protected _config: any;
  private _workspace: WorkspaceType | null = null;
  // Effectively infinite (~1h). The user can cancel a generation manually now, so we no longer
  // bail out when a slow connector takes a while to emit its first token (see issue #58).
  private streamingTimeoutLimit: number = 3_600_000;
  protected abstract client: OpenAILite;
  protected abstract isOTypeModel: boolean;
  protected abstract model: string;
  protected abstract log: (message: string, ...args: any[]) => void;
  protected abstract loadNewModel(model: string): Promise<void>;
  protected abstract unloadModel(): Promise<void>;
  public isExternalProvider: boolean = false;
  abstract availableModels(): Promise<IAvailableModel[]>;

  /**
   * Abort signal for the chat turn currently being generated, attached by the chat handler.
   * Every request the provider makes while it is set is cancelled when it fires (stop button),
   * so the model stops generating instead of the UI merely no longer listening.
   */
  protected abortSignal: AbortSignal | null = null;

  /**
   * Attach (or clear with `null`) the abort signal for the next chat turn.
   * Request methods read the signal at call time, so this can be called once per turn.
   */
  attachAbortSignal(signal: AbortSignal | null = null) {
    this.abortSignal = signal;
  }

  /**
   * Total tokens the selected model can see (prompt + reply), or null when it cannot be determined.
   * Providers override this - see `utils/AiProviders/contextWindows`.
   */
  async contextWindow(): Promise<number | null> {
    return null;
  }

  static DEFAULT_SYSTEM_MESSAGE = 'You are a helpful assistant that can answer questions and help with tasks.';

  /**
   * Provider specific fields merged into every chat completion request body.
   * eg: OpenRouter needs `include_reasoning: true` to stream reasoning tokens.
   */
  protected extraRequestParams(_hasTools: boolean = false): Record<string, any> {
    return {};
  }

  /**
   * Whether streamed requests ask for `stream_options.include_usage`. Without it most hosted APIs
   * never report token usage on a stream and metrics fall back to a local token estimate.
   * Generic OpenAI-compatible servers may reject unknown options, so those providers opt out.
   */
  protected supportsStreamUsage(): boolean {
    return true;
  }

  /**
   * Whether `temperature` is sent at all. Some APIs (Moonshot's Kimi models) reject any value
   * other than their fixed default, so those providers omit the parameter entirely.
   */
  protected supportsTemperature(): boolean {
    return true;
  }

  /**
   * `{ temperature }` for the request body, or nothing when the provider does not accept it
   * or the workspace has no temperature set (`null`) - in which case the provider/model default applies.
   */
  private temperatureParam(): Record<string, number> {
    if (!this.supportsTemperature()) return {};
    const temperature = this.workspace?.temperature;
    if (typeof temperature !== 'number') return {};
    return { temperature: this.isOTypeModel ? 1 : temperature };
  }

  private DEFAULT_TOP_N = 2;
  private SEMANTIC_SEARCH_MIN_RELEVANCE_SCORE = 0.45;

  constructor({ provider, config }: BaseLLMProviderConfig) {
    this._provider = provider;
    this._config = config;
  }

  /**
   * Returns the name of the provider.
   */
  get name() {
    return this._provider;
  }

  get workspace() {
    if (!this._workspace) this.log('\x1b[43m\x1b[34m[ERROR]\x1b[0m No workspace attached to provider - you likely forgot to call attachWorkspaceToProvider(workspace) before using this method in any call stack.');
    return this._workspace || null;
  }

  get topN() {
    return this.DEFAULT_TOP_N;
    // return this.workspace.topN;
  }

  get minRelevanceScore() {
    return this.SEMANTIC_SEARCH_MIN_RELEVANCE_SCORE;
    // return this.workspace.minRelevanceScore;
  }

  /**
   * Attaches a workspace to the provider so it can be referenced
   * when generating a system message.
   */
  attachWorkspaceToProvider(workspace: WorkspaceType) {
    if (!workspace) return;

    const existingWorkspace = this._workspace ? Workspace.toWorkspaceObject(this._workspace) : null;
    const newWorkspace = Workspace.toWorkspaceObject(workspace);

    // If the workspace is the same as the existing workspace, do nothing
    if (existingWorkspace && JSON.stringify(existingWorkspace) === JSON.stringify(newWorkspace)) return;

    this.log(`Attached workspace "${workspace.slug}" to LLM provider!`);
    this._workspace = workspace;
    this.unloadModelOnWorkspaceChange(existingWorkspace, newWorkspace);
  }

  private unloadModelOnWorkspaceChange(previousWorkspace: WorkspaceType | null, newWorkspace: WorkspaceType) {
    const trackableChanges = {
      contextLength: previousWorkspace?.contextLength !== newWorkspace.contextLength,
      temperature: previousWorkspace?.temperature !== newWorkspace.temperature,
    }

    for (const [key, value] of Object.entries(trackableChanges)) {
      if (!value) continue;
      this.log(`Workspace "${newWorkspace.slug}" changed ${key} - unloading model`);
      this.unloadModel();
      break; // break out of the loop after the first change true
    }

    return;
  }

  /**
   * Generates the system message for the provider.
   * If the workspace has a system prompt, it will be used.
   * Otherwise, the default system message will be used.
   *
   * Only stable content lives here so the prefix stays byte-identical across turns and provider-side
   * prompt caches (llama.cpp KV reuse, OpenAI/Anthropic prefix caching) keep hitting. Per-turn content
   * (RAG chunks) goes on the user message - see `withContextTexts`. The current time is a tool
   * (`get_current_datetime`), never a system prompt line.
   * The rolling summary only changes on compaction, which rewrites the history after it anyway.
   * The documents block (full text of files attached with an external provider, see
   * utils/documents/fullContext) only changes when the user adds or removes a file, so it comes first.
   * The memory block (user-authored facts, see `MemoryManager`) only changes when the user edits their
   * memories, so it sits before the summary to keep the shared prefix as long as possible.
   */
  defaultSystemMessage(summary: string | null = null, memoryBlock: string | null = null, documentsBlock: string | null = null) {
    const baseMessage = this.workspace?.systemPrompt || BaseOpenAILikeProvider.DEFAULT_SYSTEM_MESSAGE;
    const parts = [baseMessage];
    if (documentsBlock) parts.push(documentsBlock);
    if (memoryBlock) parts.push(memoryBlock);
    if (summary) parts.push(`Summary of the conversation so far (earlier messages are not shown):\n${summary}`);
    return parts.join('\n\n');
  }

  /**
   * Tokens the always-on memory block may occupy in the system prompt. Cloud models have room to
   * spare; the on-device provider overrides this with a slice of its prompt budget.
   */
  protected memoryTokenBudget(): number {
    return BaseOpenAILikeProvider.DEFAULT_MEMORY_TOKEN_BUDGET;
  }
  static DEFAULT_MEMORY_TOKEN_BUDGET = 600;

  /**
   * Prepends the RAG chunks for this turn to the user's prompt, context first and question last so the
   * model attends to what it is being asked. The chunks are only sent with the live prompt - history
   * replays the raw stored prompt (see `formatChatHistory`) so stale chunks never pile up in later turns.
   */
  static withContextTexts(userPrompt: string, contextTexts: string[] = [], memoryBlock: string | null = null): string {
    const blocks: string[] = [];
    if (memoryBlock) blocks.push(memoryBlock);
    if (contextTexts.length) {
      const context = contextTexts
        .map((text, i) => `Context ${i + 1}: ${text}`)
        .join("\n\n");
      blocks.push(`[CONTEXT_START]\n${context}\n[CONTEXT_END]`);
    }
    if (!blocks.length) return userPrompt;
    return `${blocks.join('\n\n')}\n\n${userPrompt}`;
  }

  /**
   * Hook for providers to fit the prompt to their context window before it is rendered:
   * swap old history for a summary, trim RAG chunks, etc. The default sends everything.
   * `threadSlug` identifies where a provider may persist per-thread state (eg: a rolling summary).
   */
  protected async shapePrompt(shape: PromptShape, _options: { threadSlug: string | null; onStatus?: (status: string) => void }): Promise<PromptShape> {
    return shape;
  }

  /**
   * Generates appropriate content array for a message + attachments.
  */
  private generateContent({ content, attachments = [] }: { content: string, attachments: IAttachment[] }) {
    if (!attachments.length) return content;

    const msgContent: IContent[] = [{ type: "text", text: content }];
    for (let attachment of attachments) {
      msgContent.push({
        type: "image_url",
        image_url: {
          url: attachment.contentString,
          detail: "high",
        },
      });
    }
    return msgContent;
  }

  /**
  * Construct the user prompt for this model.
  */
  private constructMessages({
    contextTexts = [],
    chatHistory = [],
    userPrompt = "",
    attachments = [],
    summary = null,
    memories = null,
    documentsBlock = null,
  }: {
    contextTexts: string[];
    chatHistory: DynamicChatMessage[];
    userPrompt: string;
    attachments?: IAttachment[];
    summary?: string | null;
    memories?: PromptMemories | null;
    /** Full text of the workspace's non-embedded documents, rendered by `formatDocumentsBlock` */
    documentsBlock?: string | null;
  }) {
    // o1 Models do not support the "system" role
    // in order to combat this, we can use the "user" role as a replacement for now
    // https://community.openai.com/t/o1-models-do-not-support-system-role-in-chat-completion/953880
    const prompt = {
      role: this.isOTypeModel ? "user" : "system",
      content: this.defaultSystemMessage(summary, memories?.systemBlock ?? null, documentsBlock),
    };

    return [
      prompt,
      ...formatChatHistory(chatHistory, this.generateContent),
      {
        role: "user",
        content: this.generateContent({
          content: BaseOpenAILikeProvider.withContextTexts(userPrompt, contextTexts, memories?.promptBlock ?? null),
          attachments,
        }),
      },
    ];
  }

  private buildDocumentCitations(vectorSearchResults: SemanticSearchResult[]): IDocumentCitation[] {
    return vectorSearchResults.map((r) => ({
      type: 'document',
      document: {
        uuid: String(r.id),
        name: String(r.metadata.name),
        chunk: String(r.metadata.content),
        score: r.score, // numberToPercentageString(r.score) will be run on the frontend to convert to a percentage string
      },
    }));
  }

  /**
   * Filters the semantic search results to only include relevant results.
   * 
   * @param results - The semantic search results to filter.
   * @returns The filtered semantic search results.
   */
  private filterSemanticSearchResults(results: SemanticSearchResult[]): SemanticSearchResult[] {
    return results
      .map((r) => {
        const percentRelevance = 1 - r.score;
        const isRelevant = percentRelevance >= this.minRelevanceScore;
        if (isRelevant) return { ...r, score: percentRelevance };
        this.log(`Semantic search result "${r.metadata.name}" is not relevant enough (${percentRelevance})`);
        return null;
      })
      .filter((r) => r !== null);
  }

  /**
   * Gets the context texts for the user prompt from semantic search
   * of the workspace's vector store. When the reranker model is available,
   * performs a wider vector search then reranks with a cross-encoder for
   * significantly better retrieval on follow-up and adjacent questions.
   */
  async getContextTexts(userPrompt: string, onStatus?: (status: string) => void): Promise<SemanticSearchResult[]> {
    try {
      if (!this.workspace) throw new SilentError('No workspace attached to provider');
      if (userPrompt.length < 10) throw new SilentError('User prompt is too short to get context texts');
      const totalEmbeddings = await VectorDB.getWorkspaceVectorCount(this.workspace.slug);
      if (totalEmbeddings === 0) throw new SilentError('No vectors in vector store');
      onStatus?.(i18n.t('models.status.searching_documents'));

      const embedder = getEmbedder('native');
      const queryVector = await embedder.embed(userPrompt, 'query');

      const reranker = new DocumentReranker();
      const canRerank = await reranker.isModelReady();

      let results: SemanticSearchResult[];
      if (canRerank) {
        const searchLimit = DocumentReranker.searchLimit(totalEmbeddings);
        const wideResults = await VectorDB.runSemanticSearch(this.workspace.slug, queryVector, searchLimit);
        onStatus?.(i18n.t('models.status.reranking'));
        const reranked = await reranker.rerank(userPrompt, wideResults, this.topN);
        results = reranked
          .filter(r => {
            const similarity = 1 - r.score;
            if (similarity < this.minRelevanceScore) {
              this.log(`Semantic search result "${r.metadata.name}" is not relevant enough (${similarity})`);
              return false;
            }
            return true;
          })
          .map(r => ({ ...r, score: r.rerankScore }));
      } else {
        results = await VectorDB
          .runSemanticSearch(this.workspace.slug, queryVector, this.topN)
          .then((results) => this.filterSemanticSearchResults(results));
      }

      if (results.length === 0) return [];
      this.log(`\nGot ${results.length} contexts (reranked: ${canRerank}):`, JSON.stringify({ topN: this.topN, minRelevanceScore: this.minRelevanceScore, dimensions: queryVector.length, query: `${userPrompt.slice(0, 50)}...`, results: results.map((r) => r.score) }, null, 2));
      return results;
    } catch (e) {
      if (e instanceof Error) this.log(e.message);
      else this.log('Error getting context texts:', e);
      return [];
    }
  }

  /**
   * Builds the prompt from the message history.
   */
  async buildPrompt(messages: DynamicChatMessage[], onStatus?: (status: string) => void): Promise<{ citations: IDocumentCitation[], formattedMessages: any[] }> {
    if (messages.length === 0) throw new Error("Messages array must contain at least one element");
    const history = messages.slice(0, -1);
    const userPrompt = messages[messages.length - 1];
    const vectorSearchResults = await this.getContextTexts(userPrompt.prompt as string, onStatus);
    const contextTexts = vectorSearchResults
      .filter((r) => r.metadata.content !== undefined && r.metadata.content !== null && r.metadata.content !== '')
      .map((r) => String(r.metadata.content));

    // User-authored memories. Disabled or empty -> null blocks and nothing changes in the prompt.
    const memories = await MemoryManager.forPrompt({
      workspaceSlug: this.workspace?.slug ?? null,
      userPrompt: userPrompt.prompt as string,
      budgetTokens: this.memoryTokenBudget(),
      onStatus,
    });

    const threadSlug = userPrompt.workspaceThreadSlug ?? history[0]?.workspaceThreadSlug ?? null;
    // A compacted thread is sent as its newest summary and the chats after it.
    const summaryRecord = await this.latestSummary(threadSlug);
    const shaped = await this.shapePrompt(
      { history: chatsAfterSummary(history, summaryRecord), contextTexts, summary: summaryRecord?.summary ?? null, summaryRecord },
      { threadSlug, onStatus },
    );

    // Files attached with an external provider were never embedded - the model gets them whole, but
    // only the ones attached in this thread. The on-device provider never reads these: its window only
    // has room for retrieved chunks.
    const fullDocuments = this.isExternalProvider ? await this.getFullContextDocuments(threadSlug, onStatus) : [];

    return {
      citations: [
        ...this.buildDocumentCitations(vectorSearchResults),
        ...this.buildFullDocumentCitations(fullDocuments),
      ],
      formattedMessages: this.constructMessages({
        chatHistory: shaped.history,
        userPrompt: userPrompt.prompt as string,
        attachments: (userPrompt.response?.attachments ?? []) as IAttachment[],
        contextTexts: shaped.contextTexts,
        summary: shaped.summary,
        memories,
        documentsBlock: formatDocumentsBlock(fullDocuments),
      }),
    }
  }

  /** The summary that stands in for the oldest chats of the thread. A failed lookup sends the full history. */
  private async latestSummary(threadSlug: string | null): Promise<ChatSummaryType | null> {
    if (!threadSlug) return null;
    try {
      return await WorkspaceChatSummary.latest(threadSlug);
    } catch (e) {
      this.log('Could not load the thread summary - sending the full history:', e);
      return null;
    }
  }

  /**
   * The documents sent in full with prompts in `threadSlug` (see `Document.fullContextDocumentsFor`).
   * Only external providers call this; failures degrade to "no documents" rather than blocking the chat.
   */
  protected async getFullContextDocuments(threadSlug: string | null, onStatus?: (status: string) => void): Promise<FullContextDocument[]> {
    if (!this.workspace?.slug) return [];
    try {
      const documents = await Document.fullContextDocumentsFor(this.workspace.slug, threadSlug);
      if (!documents.length) return [];
      onStatus?.(i18n.t('models.status.reading_documents', { count: documents.length }));
      const tokens = documents.reduce((sum, doc) => sum + estimateTokens(doc.content), 0);
      this.log(`Sending ${documents.length} document(s) in full (~${tokens} tokens): ${documents.map((doc) => doc.name).join(', ')}`);
      return documents;
    } catch (e) {
      this.log('Could not load the workspace documents to send in full:', e);
      return [];
    }
  }

  /** Full-context documents show up as sources too, so the user can see what the model was given. */
  private buildFullDocumentCitations(documents: FullContextDocument[]): IDocumentCitation[] {
    const PREVIEW_CHARS = 300;
    return documents.map((doc) => ({
      type: 'document',
      document: {
        uuid: doc.uuid,
        name: doc.name,
        chunk: doc.content.length > PREVIEW_CHARS ? `${doc.content.slice(0, PREVIEW_CHARS).trimEnd()}...` : doc.content,
        score: 1, // the whole document was sent - shown as 100% in the citations sheet
      },
    }));
  }

  /**
   * Runs a basic chat completion with already formatted messages {role: 'system', content: '...'}
   * This is a wrapper around the getChatCompletion method that returns the text response and metrics.
   * 
   * @param messages - The messages to send to the model.
   * @returns The text response and metrics.
   */
  async runBasicChatCompletion(messages: any[]): Promise<ICompleteResponse> {
    return this.getChatCompletion(messages);
  }

  async chat({
    messages,
    streaming = false,
    onComplete = (response: ICompleteResponse) => { console.log('Debug: onComplete - if you are seeing this you forgot to handle completion responses but got one.', response) },
    onStream = (event: IStreamEvent, data: any) => { console.log('Debug: onStream - if you are seeing this you forgot to handle stream responses but got one.', event, data) },
    toolset,
    autoApproveTools = false,
    toolContext = {},
  }: {
    messages: DynamicChatMessage[];
    streaming?: boolean;
    /** On complete is for non-streaming responses - it will not be called if streaming is true */
    onComplete?: (response: ICompleteResponse) => void;
    /** On stream is for streaming responses - will fire for each token */
    onStream?: IStreamCallback;
    /**
     * Exactly these tools instead of the user's enabled set, with no relevance reranking - the
     * caller has already curated them (scheduled jobs). An empty array means no tools at all.
     */
    toolset?: ToolManagerTool[];
    /** Unattended turn - tools that ask the user for consent proceed without waiting (scheduled jobs) */
    autoApproveTools?: boolean;
    /** Extra per-turn context handed to every tool this turn runs (see `ToolExecutionContext`) */
    toolContext?: Omit<ToolExecutionContext, 'signal' | 'autoApproveTools'>;
  }) {
    const { formattedMessages, citations } = await this.buildPrompt(messages, streaming ? (status) => onStream('report_status', status) : undefined);
    if (!streaming) {
      const response = await this.getChatCompletion(formattedMessages);
      onComplete({
        textResponse: response.textResponse,
        metrics: response.metrics,
      });
      return;
    }

    let availableTools: ToolManagerTool['definition'][];
    if (toolset) {
      // Pre-curated by the caller - offer them all, no reranking.
      availableTools = toolset.map(tool => tool.definition);
    } else {
      availableTools = await ToolsManager.injectAvailableTools();
      const lastUserMessage = [...formattedMessages].reverse().find(m => m.role === 'user');
      const userPrompt = typeof lastUserMessage?.content === 'string' ? lastUserMessage.content : '';
      availableTools = await ToolsManager.rerankTools(
          availableTools, userPrompt, 'cloud',
          (status) => onStream('report_status', status),
      );
    }
    this.log(`Streaming ${this.model} with ${availableTools.length} available tools`);
    // Counted before the tool loop adds its rounds to the history.
    const estimatedMessageTokens = LLMPerformanceMonitor.countTokens(formattedMessages);
    // Asked for now so it is usually there when the reply ends: a local server can take a while to
    // say what its window is, and the end of a reply must not wait on that.
    const windowLookup = this.contextWindow().catch(() => null);
    const { stream, abortController } = await this.streamGetChatCompletion(formattedMessages, availableTools);
    const fullResult = await this.handleDefaultStreamResponse(stream, onStream, abortController);
    // A user abort resolves the stream handler with whatever was generated so far - never
    // treat that as a finished reply (no tool calls, no completion event).
    throwIfAborted(this.abortSignal);

    const finalResult = await ToolsManager.toolCallLoop({
      currentResponse: fullResult,
      runStreamCompletion: async (messages: any[], _callback: IStreamCallback, availableTools: any[]) => {
        const { stream, abortController } = await this.streamGetChatCompletion(messages, availableTools);
        const result = await this.handleDefaultStreamResponse(stream, (event: IStreamEvent, data: any) => onStream(event, data), abortController);
        throwIfAborted(this.abortSignal);
        return result;
      },
      streamEmitter: (event: IStreamEvent, data: any) => onStream(event, data),
      currentMessageHistory: formattedMessages,
      mergeToolCallResults: false,
      signal: this.abortSignal,
      toolset,
      executionContext: { ...toolContext, autoApproveTools },
      maxToolCalls: Workspace.maxToolCallsFor(this.workspace, 'cloud'),
    });

    throwIfAborted(this.abortSignal);
    if (fullResult.metrics) {
      // The prompt of the last round holds every earlier round too, so it is what fills the window.
      const contextTokens = (finalResult.metrics?.prompt_tokens ?? 0) + (finalResult.metrics?.completion_tokens ?? 0);
      const toolTokens = availableTools.length ? new TokenManager().countFromString(JSON.stringify(availableTools)) : 0;
      onStream('report_metrics', {
        ...fullResult.metrics,
        context_tokens: contextTokens,
        tool_tokens: toolTokens,
        ...contextLimitFlags({
          hitTokenLimit: !!finalResult.hitTokenLimit,
          contextWindow: await Promise.race([windowLookup, new Promise<null>((resolve) => setTimeout(() => resolve(null), CONTEXT_WINDOW_WAIT_MS))]),
          contextTokens,
          estimatedPromptTokens: estimatedMessageTokens + toolTokens,
          reportedPromptTokens: fullResult.metrics.prompt_tokens,
        }),
      });
    }
    if (citations) onStream('report_citations', citations);
    onStream('complete', '');
  }

  /**
   * A tool-free completion for housekeeping (eg: chat summaries), streamed because some providers
   * refuse or time out long non-streamed requests. Nothing it generates is shown. Returns the text
   * with any reasoning still in it - callers strip it.
   * Cancelled by `options.signal` only: it neither reads nor disturbs the turn's `abortSignal`.
   * @throws when the request fails, times out or is cancelled
   */
  async utilityCompletion(messages: { role: string; content: string }[], options: UtilityCompletionOptions = {}): Promise<string> {
    const signal = options.signal ?? null;
    throwIfAborted(signal);

    const { stream, abortController } = await this.streamGetChatCompletion(messages, [], signal);
    let timedOut = false;
    const result = await this.handleDefaultStreamResponse(stream, (event) => {
      if (event === 'timed_out') timedOut = true;
    }, abortController);
    throwIfAborted(signal);
    if (timedOut) throw new Error('The request timed out before a response was received.');
    return result.textResponse ?? '';
  }

  /**
   * Shapes the working history into what an OpenAI-style API accepts. ToolsManager annotates tool
   * result messages with bookkeeping fields (`signature`, `function`) that strict APIs reject as
   * unknown properties, so `tool` messages are reduced to `{ role, tool_call_id, content }`.
   */
  protected formatMessagesForRequest(messages: any[] = []): any[] {
    return messages.map((message) => {
      if (message?.role !== 'tool') return message;
      return {
        role: 'tool',
        ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
        content: typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? ''),
      };
    });
  }

  /**
   * Gets the chat completion from the model.
   * Returns the text response and metrics in a single call, no streaming.
   */
  private async getChatCompletion(messages: any[] = [], availableTools: any[] = []): Promise<ICompleteResponse> {
    this.log('Running chat completion...');
    const result = await LLMPerformanceMonitor.measureAsyncFunction(
      // @ts-ignore
      this.client.chat.completions
        .create({
          model: this.model,
          messages: this.formatMessagesForRequest(messages),
          ...this.temperatureParam(),
          tools: availableTools,
          ...this.extraRequestParams(availableTools.length > 0),
        }, { signal: this.abortSignal ?? undefined })
    ) as unknown as { duration: number, output: Partial<any> & MonitoredStream & { usage: StreamMetrics } };

    const choices = result.output?.choices;
    if (!choices || choices.length === 0 || !choices[0].message.content) throw new Error('No response from LLM');

    // Reasoning arrives as its own field - fold it back into the think-tag format the UI parses.
    let textResponse: string = choices[0].message.content;
    const reasoning = extractReasoningContent(choices[0].message);
    if (reasoning && reasoning.trim().length > 0) textResponse = `<think>${reasoning}</think>${textResponse}`;

    return {
      textResponse,
      toolCalls: choices?.[0]?.message?.tool_calls || [],
      metrics: {
        prompt_tokens: result.output.usage?.prompt_tokens || 0,
        completion_tokens: result.output.usage?.completion_tokens || 0,
        total_tokens: result.output.usage?.total_tokens || 0,
        outputTps: (result.output.usage?.completion_tokens || 0) / result.duration,
        duration: result.duration * 1000,
      },
    };
  }

  /**
   * `signal` cancels the request in place of the turn's `abortSignal` (null: nothing cancels it).
   * Left out, the turn's signal applies. Overrides must pass it on.
   */
  async streamGetChatCompletion(messages: any[] = [], availableTools: any[] = [], signal?: AbortSignal | null): Promise<IStreamableResponse> {
    // One controller per request (the stream handler uses it for its own timeout), chained
    // to the turn-level signal so the stop button tears this request down too.
    const abortController = new AbortController();
    linkAbortSignal(abortController, signal === undefined ? this.abortSignal : signal);
    const stream = await LLMPerformanceMonitor.measureStream(
      // @ts-ignore
      this.client.chat.completions.create({
        model: this.model,
        stream: true,
        ...(this.supportsStreamUsage() ? { stream_options: { include_usage: true } } : {}),
        messages: this.formatMessagesForRequest(messages),
        ...this.temperatureParam(),
        ...(availableTools.length > 0 ? { tools: availableTools, tool_choice: 'auto' } : {}),
        ...this.extraRequestParams(availableTools.length > 0),
      }, { controller: abortController }),
      messages,
    );

    return { stream, abortController };
  }

  private async handleDefaultStreamResponse(stream: any, handler: IStreamCallback, abortController: AbortController): Promise<ICompleteResponse> {
    let hasUsageMetrics = false;
    let usage = {
      prompt_tokens: 0,
      completion_tokens: 0,
    };
    // Set once `finish_reason` arrives. OpenAI-style APIs send `usage` in a trailing chunk after
    // it (empty `choices`), so the stream is drained a little longer to pick that up.
    let finished = false;
    let hitTokenLimit = false;
    let finishedAt: number | undefined;
    let trailingTimeout: NodeJS.Timeout | null = null;
    let toolToCall: { type: 'function', id?: string, extra_content?: any, function: { name: string, arguments: string } } | null = null;
    // Stream `index` of the tool call we are assembling. One call is executed per round, so any
    // parallel call the model streams under another index is ignored rather than merged into it.
    let toolCallIndex: number | null = null;
    let timeout: NodeJS.Timeout | null = null;

    return new Promise(async (resolve, reject) => {
      let fullText = "";
      // Reasoning tokens seen so far in this round, already wrapped with the opening
      // <think> tag. Non-empty means the tag is still open.
      let reasoningText = "";

      /** Closes an open <think> block - once content starts, or at the very end if no content ever came. */
      const closeReasoning = () => {
        if (!reasoningText) return;
        handler('chunk', '</think>');
        fullText += `${reasoningText}</think>`;
        reasoningText = "";
      };

      /**
       * Closes the measurement. When the provider never reported usage, completion tokens are
       * estimated by tokenizing everything generated (reasoning, text and tool call arguments) -
       * counting chunks undercounts badly since providers like Gemini pack many tokens per chunk.
       */
      const finalizeMetrics = (): ICompleteResponse['metrics'] => {
        if (!hasUsageMetrics) {
          const generated = `${fullText}${reasoningText}${toolToCall?.function?.arguments ?? ''}`
            .replace(/<\/?think>/g, '');
          usage.completion_tokens = LLMPerformanceMonitor.countStringTokens(generated);
        }
        // Only override the locally counted prompt tokens when the provider reported a real value.
        const reported = usage.prompt_tokens > 0 ? usage : { completion_tokens: usage.completion_tokens };
        return { ...stream.endMeasurement(reported, finishedAt) };
      };

      const buildResult = (): ICompleteResponse => ({
        textResponse: fullText,
        toolCalls: toolToCall ? [toolToCall] : [],
        metrics: finalizeMetrics(),
        hitTokenLimit,
      });

      const handleAbort = () => {
        if (timeout) clearTimeout(timeout);
        if (trailingTimeout) clearTimeout(trailingTimeout);
        // Our own drain timeout fired after `finish_reason` - this is a normal completion.
        if (!finished) console.log("\x1b[43m\x1b[34m[STREAM ABORTED]\x1b[0m Client requested to abort stream. Exiting LLM stream handler early.");
        resolve(buildResult());
      };
      abortController.signal.addEventListener('abort', handleAbort);

      try {
        // If we do not see a token in the timeout limit, abort the stream with a timed out error
        timeout = setTimeout(() => {
          abortController.abort();
          handler('timed_out', 'Streaming request did not receive a response in a reasonable amount of time. Connection may be lost.');
          resolve({
            textResponse: 'The request timed out before a response was received. Connection may be lost.',
            toolCalls: [],
            metrics: {
              prompt_tokens: 0,
              completion_tokens: 0,
              total_tokens: 0,
              outputTps: 0,
              duration: stream.duration,
            },
          });
          return;
        }, this.streamingTimeoutLimit);

        for await (const chunk of stream) {
          if (timeout) clearTimeout(timeout); // on the first chunk, clear the timeout since we know the service is responding
          stream?.markFirstChunk?.();
          const delta = chunk?.choices?.[0]?.delta;
          const content = delta?.content;
          const reasoningToken = extractReasoningContent(delta);
          const toolCallDeltas: any[] = Array.isArray(delta?.tool_calls) ? delta.tool_calls : [];
          const finishReason = chunk?.choices?.[0]?.finish_reason;

          // Handle usage metrics if present
          if (chunk?.usage) {
            if (chunk.usage.prompt_tokens) {
              usage.prompt_tokens = Number(chunk.usage.prompt_tokens);
            }
            if (chunk.usage.completion_tokens) {
              hasUsageMetrics = true;
              usage.completion_tokens = Number(chunk.usage.completion_tokens);
            }
          }

          // Reasoning models return the reasoning text before the token text. Stream it
          // inside think tags so the parser/UI treat it exactly like inline <think> output.
          if (reasoningToken) {
            if (reasoningText.length === 0) {
              handler('chunk', `<think>${reasoningToken}`);
              reasoningText = `<think>${reasoningToken}`;
            } else {
              handler('chunk', reasoningToken);
              reasoningText += reasoningToken;
            }
          }

          // Handle content if present
          if (content) {
            // First visible token after reasoning closes the think block.
            if (!reasoningToken) closeReasoning();
            fullText += content;
            handler('chunk', content);
          }

          // Handle tool calls if present. Providers split one call over many chunks (name first, then
          // argument fragments, each chunk carrying only some fields) and may stream several calls
          // in parallel under different `index` values.
          for (const toolCall of toolCallDeltas) {
            if (!toolCall) continue;
            const index = typeof toolCall.index === 'number' ? toolCall.index : 0;

            if (toolToCall === null) {
              toolCallIndex = index;
              toolToCall = {
                type: 'function',
                // Kept so the tool loop can echo this call back as an assistant `tool_calls` message
                // and pair the result to it via `tool_call_id`. Missing ids are generated in the loop.
                ...(toolCall.id ? { id: toolCall.id } : {}),
                // Gemini attaches `extra_content.google.thought_signature` to its tool calls and
                // rejects the follow-up request (400) unless it is echoed back with the call.
                ...(toolCall.extra_content ? { extra_content: toolCall.extra_content } : {}),
                function: {
                  name: toolCall.function?.name ?? '',
                  arguments: toolCall.function?.arguments ?? '',
                }
              }
              continue;
            }

            // A second parallel call - only one tool runs per round, so it is dropped rather than
            // having its arguments glued onto the first call's JSON.
            if (index !== toolCallIndex) continue;

            // Later fragments of the call we are assembling - fill in whatever fields they carry.
            if (!toolToCall.id && toolCall.id) toolToCall.id = toolCall.id;
            if (!toolToCall.extra_content && toolCall.extra_content) toolToCall.extra_content = toolCall.extra_content;
            if (!toolToCall.function.name && toolCall.function?.name) toolToCall.function.name = toolCall.function.name;
            if (typeof toolCall.function?.arguments === 'string') toolToCall.function.arguments += toolCall.function.arguments;
          }

          // Check for completion. Generation time stops here even if we keep draining for usage.
          if (finishReason && !finished) {
            finished = true;
            hitTokenLimit = finishReason === 'length';
            finishedAt = Date.now();
            // A tool-call-only round can end with reasoning and no content - close the tag.
            closeReasoning();
            // Don't hang on a server that keeps the connection open after finishing.
            if (!hasUsageMetrics) trailingTimeout = setTimeout(() => abortController.abort(), 2_000);
          }
          if (finished && hasUsageMetrics) break;
        }

        if (trailingTimeout) clearTimeout(trailingTimeout);
        abortController.signal.removeEventListener('abort', handleAbort);
        closeReasoning();
        resolve(buildResult());
      } catch (e: any) {
        // A cancelled fetch rejects the iterator - `handleAbort` already resolved with the
        // partial result and the caller checks the signal, so there is nothing to report.
        if (isAbortError(e) || abortController.signal.aborted) return;
        console.log(`\x1b[43m\x1b[34m[STREAMING ERROR]\x1b[0m ${e.message}`);
        stream?.endMeasurement(usage);
        // Reject so `chat()` throws and the chat handler marks the turn failed with the real API
        // message. Emitting 'abort' here used to throw inside this executor instead, which left the
        // promise pending forever - the turn "hung" whenever a follow-up request (eg: after a tool
        // call) was rejected by the provider.
        reject(e instanceof Error ? e : new Error(String(e)));
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    });
  }
}
