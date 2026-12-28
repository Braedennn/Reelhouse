// A tiny in-memory cache with stale-while-revalidate.
//
// The app runs for hours inside Electron. Without a cache, every scroll of a
// shelf and every open of a title would be a burst of identical upstream
// requests. A fresh answer is returned directly; a stale one is returned
// immediately and refreshed in the background.

interface Entry {
  at: number;
  value: unknown;
  refreshing?: boolean;
}

const CACHE = new Map<string, Entry>();
const INFLIGHT = new Map<string, Promise<unknown>>();

export interface CacheOptions {
  /** How long an answer stays fresh. */
  readonly ttlMs: number;
  /** How long a stale answer may still be served while it refreshes. */
  readonly staleMs?: number;
  /** Serve a stale answer while the fresh one is fetched. */
  readonly staleWhileRevalidate?: boolean;
}

export async function cachedValue<T>(
  key: string,
  options: CacheOptions,
  loader: () => Promise<T>,
): Promise<T> {
  const { ttlMs, staleMs = ttlMs * 12, staleWhileRevalidate = true } = options;
  const hit = CACHE.get(key);
  const now = Date.now();

  if (hit) {
    const age = now - hit.at;
    if (age < ttlMs) return hit.value as T;

    if (age < staleMs) {
      if (staleWhileRevalidate && !hit.refreshing) {
        hit.refreshing = true;
        void loader()
          .then((fresh) => {
            CACHE.set(key, { at: Date.now(), value: fresh });
          })
          .catch(() => {
            const entry = CACHE.get(key);
            if (entry) entry.refreshing = false;
          });
      }
      return hit.value as T;
    }
  }

  const pending = INFLIGHT.get(key);
  if (pending) return pending as Promise<T>;

  const promise = loader()
    .then((value) => {
      CACHE.set(key, { at: Date.now(), value });
      INFLIGHT.delete(key);
      return value;
    })
    .catch((error) => {
      INFLIGHT.delete(key);
      throw error;
    });

  INFLIGHT.set(key, promise);
  return promise;
}
