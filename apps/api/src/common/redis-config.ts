import type { RedisOptions } from 'ioredis';

/**
 * Shared Redis connection helper for production & local dev.
 * Supports:
 *  - REDIS_URL (e.g. rediss://default:<pass>@host:port for Upstash, Render, Railway, Redis Cloud)
 *  - REDIS_HOST / REDIS_PORT / REDIS_PASSWORD (local Docker or private VPC Redis)
 */
export function buildRedisOptions(overrides: RedisOptions = {}): RedisOptions {
  const url = process.env.REDIS_URL?.trim().replace(/^["']|["']$/g, '');
  if (url) {
    const parsed = new URL(url);
    const isTls = parsed.protocol === 'rediss:';
    const caCert = process.env.REDIS_CA_CERT?.replace(/\\n/g, '\n').trim();
    const rejectUnauthorized =
      process.env.REDIS_TLS_REJECT_UNAUTHORIZED === 'false' ? false : true;
    return {
      host: parsed.hostname,
      port: Number(parsed.port || (isTls ? 6380 : 6379)),
      username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      password: parsed.password ? decodeURIComponent(parsed.password) : process.env.REDIS_PASSWORD || undefined,
      db: parsed.pathname && parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) || 0 : 0,
      ...(isTls
        ? {
            tls: {
              rejectUnauthorized,
              ...(caCert ? { ca: caCert } : {}),
            },
          }
        : {}),
      ...overrides,
    };
  }
  return {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT || 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    ...overrides,
  };
}
