export function createAsyncCache<T>(ttlMs: number, now = Date.now) {
  let cached: { result: Promise<T>; expiresAt: number } | undefined;

  return {
    get(load: () => Promise<T>): Promise<T> {
      if (cached && cached.expiresAt > now()) return cached.result;
      const entry = { result: Promise.resolve().then(load), expiresAt: Infinity };
      cached = entry;
      void entry.result.then(
        () => { entry.expiresAt = now() + ttlMs; },
        () => { if (cached === entry) cached = undefined; },
      );
      return entry.result;
    },
    clear() { cached = undefined; },
  };
}
