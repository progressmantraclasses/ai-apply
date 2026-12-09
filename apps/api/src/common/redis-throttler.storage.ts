import { Injectable } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { CacheService } from './cache.module';

/**
 * Redis-backed rate-limit counters so limits are enforced across ALL API replicas
 * (the default in-memory storage gives each replica its own counter).
 * Fails open: if Redis is unreachable requests are allowed rather than 500'd.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly cache: CacheService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const redis = this.cache.getClient();
    const hitsKey = `throttle:${throttlerName}:${key}`;
    const blockKey = `${hitsKey}:block`;
    try {
      const blockedMs = await redis.pttl(blockKey);
      if (blockedMs > 0) {
        const left = Math.ceil(blockedMs / 1000);
        return { totalHits: limit + 1, timeToExpire: left, isBlocked: true, timeToBlockExpire: left };
      }

      const results = await redis.multi().incr(hitsKey).pttl(hitsKey).exec();
      const totalHits = Number(results?.[0]?.[1] ?? 1);
      let ttlMs = Number(results?.[1]?.[1] ?? -1);
      if (ttlMs < 0) {
        await redis.pexpire(hitsKey, ttl);
        ttlMs = ttl;
      }
      const timeToExpire = Math.ceil(ttlMs / 1000);

      if (totalHits > limit && blockDuration > 0) {
        await redis.set(blockKey, '1', 'PX', blockDuration);
        return {
          totalHits,
          timeToExpire,
          isBlocked: true,
          timeToBlockExpire: Math.ceil(blockDuration / 1000),
        };
      }
      return { totalHits, timeToExpire, isBlocked: totalHits > limit, timeToBlockExpire: 0 };
    } catch {
      return { totalHits: 1, timeToExpire: Math.ceil(ttl / 1000), isBlocked: false, timeToBlockExpire: 0 };
    }
  }
}
