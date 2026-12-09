import { Global, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import IORedis from 'ioredis';

interface LocalEntry {
  value: unknown;
  expiresAt: number;
}

const LOCAL_MAX_ENTRIES = 5_000;
const LOCAL_MAX_TTL_MS = 10_000;

/**
 * Two-tier cache (in-process L1 + Redis L2) with:
 *  - fail-fast Redis (never blocks a request if Redis is down — falls back to L1 / compute)
 *  - single-flight de-duplication (a cache stampede computes the value once per process)
 *  - bounded memory (no unbounded Map growth with millions of keys)
 */
@Injectable()
export class CacheService implements OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  private readonly redis: IORedis;
  private readonly local = new Map<string, LocalEntry>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private lastErrorLogAt = 0;

  constructor() {
    this.redis = new IORedis({
      host: process.env.REDIS_HOST || 'localhost',
      port: Number(process.env.REDIS_PORT || 6379),
      password: process.env.REDIS_PASSWORD || undefined,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 1_000,
      commandTimeout: 250,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 200, 3_000),
    });
    this.redis.on('error', (err) => {
      const now = Date.now();
      if (now - this.lastErrorLogAt > 30_000) {
        this.lastErrorLogAt = now;
        this.logger.warn(`Redis unavailable, using in-process fallback: ${err.message}`);
      }
    });
    void this.redis.connect().catch(() => undefined);
  }

  getClient(): IORedis {
    return this.redis;
  }

  private localGet<T>(key: string): T | undefined {
    const hit = this.local.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.local.delete(key);
      return undefined;
    }
    return hit.value as T;
  }

  private localSet(key: string, value: unknown, ttlMs: number): void {
    if (this.local.size >= LOCAL_MAX_ENTRIES) {
      // Drop the oldest ~10% (Map preserves insertion order)
      let drop = Math.ceil(LOCAL_MAX_ENTRIES / 10);
      for (const k of this.local.keys()) {
        this.local.delete(k);
        if (--drop <= 0) break;
      }
    }
    this.local.set(key, { value, expiresAt: Date.now() + Math.min(ttlMs, LOCAL_MAX_TTL_MS) });
  }

  async getOrSet<T>(key: string, ttlSeconds: number, compute: () => Promise<T>): Promise<T> {
    const l1 = this.localGet<T>(key);
    if (l1 !== undefined) return l1;

    const pending = this.inflight.get(key) as Promise<T> | undefined;
    if (pending) return pending;

    const run = (async () => {
      try {
        const raw = await this.redis.get(`cache:${key}`);
        if (raw) {
          const parsed = JSON.parse(raw) as T;
          this.localSet(key, parsed, ttlSeconds * 1000);
          return parsed;
        }
      } catch {
        /* Redis down — compute directly */
      }
      const value = await compute();
      this.localSet(key, value, ttlSeconds * 1000);
      void this.redis.set(`cache:${key}`, JSON.stringify(value), 'EX', ttlSeconds).catch(() => undefined);
      return value;
    })().finally(() => this.inflight.delete(key));

    this.inflight.set(key, run);
    return run;
  }

  async del(key: string): Promise<void> {
    this.local.delete(key);
    await this.redis.del(`cache:${key}`).catch(() => undefined);
  }

  /**
   * Distributed "do this at most once per window" gate (SET NX EX).
   * Returns true if the caller won the slot. Falls back to a local gate if Redis is down.
   */
  async acquire(key: string, ttlSeconds: number): Promise<boolean> {
    try {
      const res = await this.redis.set(`lock:${key}`, '1', 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    } catch {
      if (this.localGet(`lock:${key}`)) return false;
      this.localSet(`lock:${key}`, true, ttlSeconds * 1000);
      return true;
    }
  }

  async release(key: string): Promise<void> {
    this.local.delete(`lock:${key}`);
    await this.redis.del(`lock:${key}`).catch(() => undefined);
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}

@Global()
@Module({
  providers: [CacheService],
  exports: [CacheService],
})
export class CacheModule {}
