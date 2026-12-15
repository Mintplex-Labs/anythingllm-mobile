/**
 * How each external provider learns its model's context window - see `BaseOpenAILikeProvider.contextWindow`.
 * - Hosted providers with a static map: `MODEL_MAP` (bundled, refreshed from the LiteLLM model list).
 * - Providers whose model list or server reports it: `cachedContextWindow` around a fetcher below.
 */
export { ContextWindowCache, sharedContextWindowCache, cachedContextWindow } from './cache';
export { MODEL_MAP, openAIBaseModel } from './modelMap';

const REQUEST_TIMEOUT_MS = 15_000;

/** How long a hosted provider's model list is trusted. Context windows of listed models rarely change. */
export const MODEL_LIST_TTL = 60 * 60 * 1000;

/** Local servers can reload a model with another context length at any time. */
export const LOADED_MODEL_TTL = 30 * 1000;

/** Rejects when `promise` takes longer than `ms`, so a server that never answers cannot hold a lookup open. */
export function withTimeout<T>(promise: Promise<T>, ms: number = REQUEST_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Request timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** GET/POST a JSON endpoint with a timeout. Throws on a non-2xx status. */
export async function fetchJSON(url: string, init: RequestInit = {}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`${url} answered with status ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function authHeaders(apiKey?: string | null): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}

/** Origin of a configured base URL, or '' when it is not a valid URL. */
export function originOf(baseURL?: string | null): string {
  try {
    return baseURL ? new URL(baseURL).origin : '';
  } catch {
    return '';
  }
}

/**
 * Model id -> `field` from a provider's model list (eg: OpenRouter's `context_length`).
 * Models without a positive value are left out.
 */
export function contextWindowsFromModels(models: any[] = [], field: string): Record<string, number> {
  const limits: Record<string, number> = {};
  for (const model of models ?? []) {
    const limit = Number(model?.[field]);
    if (model?.id && limit > 0) limits[model.id] = limit;
  }
  return limits;
}

/**
 * Runtime context window of every model an Ollama-API server (Ollama, llmman) has loaded, from `/api/ps`.
 * The app chats over the OpenAI-compatible `/v1` route, which cannot set `num_ctx`, so the server's
 * load-time context length is the real limit - the most a model supports (`/api/show`) is not.
 * Models that are not loaded are not listed.
 */
export async function ollamaLoadedContextWindows(origin: string, apiKey?: string | null): Promise<Record<string, number>> {
  if (!origin) return {};
  const { models = [] } = await fetchJSON(`${origin}/api/ps`, { method: 'GET', headers: authHeaders(apiKey) });
  const limits: Record<string, number> = {};
  for (const model of models ?? []) {
    const limit = Number(model?.context_length);
    if (!(limit > 0)) continue;
    if (model.name) limits[model.name] = limit;
    if (model.model) limits[model.model] = limit;
  }
  return limits;
}
