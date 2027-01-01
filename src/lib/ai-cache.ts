/**
 * P4-T05 — a small TTL cache for repeated AI replies (spec 9: «cache پاسخ‌های
 * تکراری»).
 *
 * The chat router is deterministic, so identical normalized questions get
 * identical answers. Caching the REPLY (not the tool result) means a
 * repeated question within the TTL window does not re-execute the tools —
 * which is exactly the cost the spec wants to avoid.
 *
 * Safety rules:
 * - Only GUIDANCE replies (static text, no data) are cached. Data replies
 *   (kcal, macros, …) depend on the user's live data and are never cached.
 * - Entries are per-user and expire after the TTL, so a stale answer can
 *   never be served forever.
 * - The cache is in-process (the deployment is a single SQLite server);
 *   a restart simply means an empty cache — nothing is lost.
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes

export class AiReplyCache {
  private store = new Map<string, CacheEntry<unknown>>();
  private ttlMs: number;

  constructor(ttlMs = DEFAULT_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  private key(userId: string, cacheKey: string): string {
    return `${userId}:${cacheKey}`;
  }

  get<T>(userId: string, cacheKey: string): T | undefined {
    const entry = this.store.get(this.key(userId, cacheKey));
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(this.key(userId, cacheKey));
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(userId: string, cacheKey: string, value: T): void {
    this.store.set(this.key(userId, cacheKey), {
      value,
      expiresAt: Date.now() + this.ttlMs,
    });
  }

  clear(userId?: string): void {
    if (!userId) {
      this.store.clear();
      return;
    }
    for (const key of [...this.store.keys()]) {
      if (key.startsWith(`${userId}:`)) this.store.delete(key);
    }
  }

  /** How many live entries exist — used by tests and health checks. */
  size(userId?: string): number {
    if (!userId) return this.store.size;
    let count = 0;
    for (const key of this.store.keys()) {
      if (!key.startsWith(`${userId}:`)) continue;
      const entry = this.store.get(key);
      if (entry && entry.expiresAt > Date.now()) count++;
    }
    return count;
  }
}

/** The shared cache used by the chat router. */
export const aiReplyCache = new AiReplyCache();
