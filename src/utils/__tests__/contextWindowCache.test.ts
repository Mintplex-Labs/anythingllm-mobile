import { ContextWindowCache, cachedContextWindow, sharedContextWindowCache } from '@/utils/AiProviders/contextWindows/cache';

let now = 1_000_000;
beforeEach(() => {
  now = 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => jest.restoreAllMocks());

/** A promise the test resolves by hand, to hold a request open. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('ContextWindowCache', () => {
  it('serves a cached value until the ttl passes, then refreshes it', async () => {
    const fetchOne = jest.fn().mockResolvedValueOnce(8192).mockResolvedValueOnce(16384);
    const cache = new ContextWindowCache({ fetchAll: jest.fn(), fetchOne, ttl: 1000 });

    await cache.ensure('llama');
    await cache.ensure('llama');
    expect(fetchOne).toHaveBeenCalledTimes(1);
    expect(cache.get('llama')).toBe(8192);

    now += 1001;
    expect(cache.get('llama')).toBe(8192); // expired values are still served until refreshed
    await cache.ensure('llama');
    expect(fetchOne).toHaveBeenCalledTimes(2);
    expect(cache.get('llama')).toBe(16384);
  });

  it('refreshes the inventory at most once per ttl on a miss without fetchOne', async () => {
    const fetchAll = jest.fn().mockResolvedValue({ a: 4096 });
    const cache = new ContextWindowCache({ fetchAll, ttl: 1000 });

    await cache.ensure('missing');
    await cache.ensure('missing');
    expect(fetchAll).toHaveBeenCalledTimes(1);
    expect(cache.get('a')).toBe(4096);

    now += 1001;
    await cache.ensure('missing');
    expect(fetchAll).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight request between concurrent lookups', async () => {
    const request = deferred<number>();
    const fetchOne = jest.fn(() => request.promise);
    const cache = new ContextWindowCache({ fetchAll: jest.fn(), fetchOne });

    const lookups = [cache.ensure('llama'), cache.ensure('llama'), cache.ensure('llama')];
    request.resolve(32768);
    await Promise.all(lookups);
    expect(fetchOne).toHaveBeenCalledTimes(1);
    expect(cache.get('llama')).toBe(32768);

    const inventory = deferred<Record<string, number>>();
    const fetchAll = jest.fn(() => inventory.promise);
    const listCache = new ContextWindowCache({ fetchAll });
    const refreshes = [listCache.refresh(), listCache.refresh(), listCache.ensure('a')];
    inventory.resolve({ a: 2048 });
    await Promise.all(refreshes);
    expect(fetchAll).toHaveBeenCalledTimes(1);
    expect(listCache.get('a')).toBe(2048);
  });

  it('keeps the last known values when a refresh fails', async () => {
    const fetchAll = jest.fn()
      .mockResolvedValueOnce({ a: 4096, b: 8192 })
      .mockRejectedValueOnce(new Error('offline'));
    const fetchOne = jest.fn()
      .mockResolvedValueOnce(1024)
      .mockRejectedValueOnce(new Error('offline'));
    const cache = new ContextWindowCache({ fetchAll, ttl: 1000 });
    const single = new ContextWindowCache({ fetchAll: jest.fn(), fetchOne, ttl: 1000 });

    await cache.refresh();
    await single.ensure('c');
    now += 1001;
    await expect(cache.refresh()).resolves.toBeUndefined();
    await expect(single.ensure('c')).resolves.toBeUndefined();

    expect(cache.get('a')).toBe(4096);
    expect(cache.get('b')).toBe(8192);
    expect(single.get('c')).toBe(1024);
  });

  it('forgets a model when the inventory reports null for it and ignores non-positive limits', async () => {
    const fetchAll = jest.fn()
      .mockResolvedValueOnce({ a: 4096, b: 8192 })
      .mockResolvedValueOnce({ a: null, b: 0 });
    const cache = new ContextWindowCache({ fetchAll });

    await cache.refresh();
    await cache.refresh({ force: true });
    expect(cache.get('a')).toBeNull();
    expect(cache.get('b')).toBe(8192);
    expect(cache.size).toBe(1);
  });

  it('starts from an empty cache when the connection changes', async () => {
    let connection = 'http://one';
    const fetchAll = jest.fn().mockResolvedValue({ a: 4096 });
    const cache = new ContextWindowCache({ fetchAll, connection: () => connection });

    await cache.refresh();
    expect(cache.get('a')).toBe(4096);
    connection = 'http://two';
    expect(cache.get('a')).toBeNull();
    expect(cache.size).toBe(0);
  });

  it('maps equivalent model names to one entry', async () => {
    const fetchOne = jest.fn().mockResolvedValue(4096);
    const cache = new ContextWindowCache({
      fetchAll: jest.fn(),
      fetchOne,
      normalize: (model) => (model.includes(':') ? model : `${model}:latest`),
    });

    await cache.ensure('llama3');
    await cache.ensure('llama3:latest');
    expect(fetchOne).toHaveBeenCalledTimes(1);
    expect(cache.get('llama3:latest')).toBe(4096);
  });
});

describe('sharedContextWindowCache', () => {
  it('shares one cache per connection and replaces it with an empty one when the connection changes', async () => {
    const first = jest.fn().mockResolvedValue({ a: 4096 });
    const second = jest.fn().mockResolvedValue({ a: 8192 });

    expect(await cachedContextWindow('test-scope', 'http://one|key', 'a', () => ({ fetchAll: first }))).toBe(4096);
    expect(await cachedContextWindow('test-scope', 'http://one|key', 'a', () => ({ fetchAll: second }))).toBe(4096);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    const replaced = sharedContextWindowCache('test-scope', 'http://two|key', () => ({ fetchAll: second }));
    expect(replaced.get('a')).toBeNull();
    expect(await cachedContextWindow('test-scope', 'http://two|key', 'a', () => ({ fetchAll: second }))).toBe(8192);
  });

  it('returns null instead of throwing when the server reports nothing', async () => {
    const fetchAll = jest.fn().mockRejectedValue(new Error('offline'));
    await expect(cachedContextWindow('test-null', 'conn', 'a', () => ({ fetchAll }))).resolves.toBeNull();
    await expect(cachedContextWindow('test-null', 'conn', '', () => ({ fetchAll }))).resolves.toBeNull();
  });
});
