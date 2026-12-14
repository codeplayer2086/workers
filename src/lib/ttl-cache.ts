export interface TtlCacheOptions {
  ttlMs: number;
  maxEntries?: number;
  leastRecentlyUsed?: boolean;
}

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

/**
 * Lightweight bounded in-memory TTL cache with oldest-entry eviction.
 * Works identically on Node.js (server auth cache) and browsers (API GET cache).
 */
export class TtlCache<V> {
  private readonly store = new Map<string, CacheEntry<V>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly leastRecentlyUsed: boolean;

  constructor(options: TtlCacheOptions) {
    this.ttlMs = Math.max(0, options.ttlMs);
    this.maxEntries = Math.max(1, options.maxEntries ?? 500);
    this.leastRecentlyUsed = options.leastRecentlyUsed ?? false;
  }

  get(key: string, now: number = Date.now()): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      return undefined;
    }
    if (this.leastRecentlyUsed) {
      this.store.delete(key);
      this.store.set(key, entry);
    }
    return entry.value;
  }

  set(key: string, value: V, ttlMsOverride?: number, now: number = Date.now()): void {
    const ttl = ttlMsOverride ?? this.ttlMs;
    if (ttl <= 0) {
      this.store.delete(key);
      return;
    }
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: now + ttl,
    });
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  deleteWhere(matches: (key: string) => boolean): void {
    for (const key of this.store.keys()) {
      if (matches(key)) this.store.delete(key);
    }
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
