const DEFAULT_TTL = 5 * 60 * 1000;

type Limits = Record<string, number | null | undefined>;

export interface ContextWindowCacheOptions {
  /** Map of model name to context window for every available model. A null forgets the model. */
  fetchAll: () => Promise<Limits>;
  /** Context window for one model, or null if it has none (eg: embedders). */
  fetchOne?: ((model: string) => Promise<number | null>) | null;
  /** Identifies the current connection; a new value discards cached entries. */
  connection?: () => string;
  /** Maps equivalent model names to one cache key. */
  normalize?: (model: string) => string;
  /** Milliseconds before an entry is refreshed. */
  ttl?: number;
  log?: (text: string, ...args: any[]) => void;
}

type Bucket = {
  key: string;
  windows: Map<string, { limit: number; expiresAt: number }>;
  pending: Map<string, Promise<void>>;
  inventory: Promise<void> | null;
  inventoryExpiresAt: number;
};

/**
 * Context window cache for providers that discover model limits from their
 * server at runtime instead of a static model map.
 * Port of `server/utils/helpers/contextWindowCache.js` in the desktop app.
 *
 * - Entries are scoped to the connection (base path, auth, ...) so changing
 *   provider settings starts from an empty cache.
 * - Entries expire after `ttl` and are refreshed on the next lookup.
 * - Concurrent lookups share a single in-flight request.
 * - A failed refresh keeps the last known values.
 * - A `null` limit from `fetchAll` forgets the model, for providers whose
 *   models can lose their context window (eg: when unloaded).
 *
 * Providers supply `fetchAll` (one request returns every model's limit) and
 * optionally `fetchOne` (inspect a single model). With `fetchOne`, a chat
 * only ever inspects its own model; without it, a miss refreshes the
 * inventory, at most once per `ttl`.
 */
export class ContextWindowCache {
  private ttl: number;
  private connection: () => string;
  private fetchAll: () => Promise<Limits>;
  private fetchOne: ((model: string) => Promise<number | null>) | null;
  private normalize: (model: string) => string;
  private log: (text: string, ...args: any[]) => void;
  private bucket: Bucket | null = null;

  constructor({
    fetchAll,
    fetchOne = null,
    connection = () => '',
    normalize = (model) => model,
    ttl = DEFAULT_TTL,
    log = () => {},
  }: ContextWindowCacheOptions) {
    this.fetchAll = fetchAll;
    this.fetchOne = fetchOne;
    this.connection = connection;
    this.normalize = normalize;
    this.ttl = ttl;
    this.log = log;
  }

  private current(): Bucket {
    const key = this.connection();
    if (this.bucket?.key !== key) {
      this.bucket = {
        key,
        windows: new Map(),
        pending: new Map(),
        inventory: null,
        inventoryExpiresAt: 0,
      };
    }
    return this.bucket;
  }

  private store(bucket: Bucket, model: string, limit: unknown) {
    if (!(Number(limit) > 0)) return;
    bucket.windows.set(this.normalize(model), {
      limit: Number(limit),
      expiresAt: Date.now() + this.ttl,
    });
  }

  /** Number of models with a known context window. */
  get size(): number {
    return this.current().windows.size;
  }

  /** The cached context window, expired or not. */
  get(model: string): number | null {
    if (!model) return null;
    return this.current().windows.get(this.normalize(model))?.limit ?? null;
  }

  /** Record a context window learned outside of the fetchers. */
  set(model: string, limit: number) {
    if (!model) return;
    this.store(this.current(), model, limit);
  }

  /**
   * Refresh every model's context window.
   * `force` refreshes even if the inventory has not expired. Never rejects.
   */
  async refresh({ force = false }: { force?: boolean } = {}): Promise<void> {
    const bucket = this.current();
    if (!force && bucket.inventoryExpiresAt > Date.now()) return;

    bucket.inventory ??= Promise.resolve()
      .then(() => this.fetchAll())
      .then((limits: Limits = {}) => {
        for (const [model, limit] of Object.entries(limits ?? {})) {
          if (limit === null) bucket.windows.delete(this.normalize(model));
          else this.store(bucket, model, limit);
        }
        bucket.inventoryExpiresAt = Date.now() + this.ttl;
      })
      .catch((e) => this.log('Error caching context windows:', e?.message ?? e))
      .finally(() => {
        bucket.inventory = null;
      });
    await bucket.inventory;
  }

  /** Make sure the model's context window is cached and current. Never rejects. */
  async ensure(model: string): Promise<void> {
    if (!model) return;
    const bucket = this.current();
    const key = this.normalize(model);
    const cached = bucket.windows.get(key);
    if (cached && cached.expiresAt > Date.now()) return;
    const fetchOne = this.fetchOne;
    if (!fetchOne) return this.refresh();

    if (!bucket.pending.has(key)) {
      bucket.pending.set(
        key,
        Promise.resolve()
          .then(() => fetchOne(model))
          .then((limit) => this.store(bucket, model, limit))
          .catch((e) => this.log(`Error caching context window for ${model}:`, e?.message ?? e))
          .finally(() => {
            bucket.pending.delete(key);
          })
      );
    }
    await bucket.pending.get(key);
  }
}

const scopedCaches = new Map<string, { connection: string; cache: ContextWindowCache }>();

/**
 * The shared cache for one provider (`scope`). Mobile providers keep their base URL and key on the
 * instance rather than in process-wide settings, so the provider passes its current connection in and
 * every instance with the same connection shares one cache. The fetchers are bound to the connection
 * they were made for, so a new connection replaces the cache with an empty one - the same outcome as
 * the desktop cache's `connection` option. `options` is only read when a cache is created.
 */
export function sharedContextWindowCache(
  scope: string,
  connection: string,
  options: () => Omit<ContextWindowCacheOptions, 'connection'>,
): ContextWindowCache {
  const existing = scopedCaches.get(scope);
  if (existing?.connection === connection) return existing.cache;
  const cache = new ContextWindowCache(options());
  scopedCaches.set(scope, { connection, cache });
  return cache;
}

/**
 * Context window of `model` from the provider's shared cache, or null when the server does not report
 * one. Never rejects.
 */
export async function cachedContextWindow(
  scope: string,
  connection: string,
  model: string | null | undefined,
  options: () => Omit<ContextWindowCacheOptions, 'connection'>,
): Promise<number | null> {
  try {
    if (!model) return null;
    const cache = sharedContextWindowCache(scope, connection, options);
    await cache.ensure(model);
    return cache.get(model);
  } catch {
    return null;
  }
}
