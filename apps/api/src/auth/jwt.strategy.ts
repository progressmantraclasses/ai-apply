import { Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { CacheService } from '../common/cache.module';
import { jwtAccessSecret } from '../common/security';
import { PrismaService } from '../prisma/prisma.module';

export interface JwtPayload {
  sub: string;
  email: string;
  role?: 'USER' | 'RECRUITER' | 'ADMIN';
  iat?: number;
}

interface CachedAuthUser {
  user: { userId: string; email: string; role: 'USER' | 'RECRUITER' | 'ADMIN' };
  expiresAt: number;
}

// Auth identity cache: removes the per-request users lookup (the #1 DB query at scale).
// Deactivated users are rejected within AUTH_CACHE_TTL_MS at worst, or immediately when invalidate() is called.
const AUTH_CACHE_TTL_MS = Number(process.env.AUTH_CACHE_TTL_MS || 30_000);
const AUTH_CACHE_MAX = 20_000;

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly authCache = new Map<string, CachedAuthUser>();
  private readonly revokedBeforeMemory = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: CacheService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: jwtAccessSecret(),
      algorithms: ['HS256'], // pin the algorithm: never accept 'none' or a swapped algorithm
    });
  }

  /** Call when a user is deactivated / role-changed / logged out / password-reset to take effect immediately. */
  invalidate(userId: string, revokeTokensBeforeNow = false): void {
    this.authCache.delete(userId);
    if (revokeTokensBeforeNow) {
      const nowSec = Math.floor(Date.now() / 1000);
      this.revokedBeforeMemory.set(userId, nowSec);
      if (this.revokedBeforeMemory.size > AUTH_CACHE_MAX) {
        const firstKey = this.revokedBeforeMemory.keys().next().value;
        if (firstKey) this.revokedBeforeMemory.delete(firstKey);
      }
      if (this.cache) {
        void this.cache
          .getClient()
          .set(`auth:revoked-at:${userId}`, String(nowSec), 'EX', 900)
          .catch(() => undefined);
      }
    }
  }

  async validate(payload: JwtPayload) {
    const now = Date.now();
    const memRevoked = this.revokedBeforeMemory.get(payload.sub);
    if (memRevoked && payload.iat !== undefined && payload.iat < memRevoked) {
      throw new UnauthorizedException('Session has been revoked. Please sign in again.');
    }
    if (this.cache && payload.iat !== undefined) {
      const redisRaw = await this.cache
        .getClient()
        .get(`auth:revoked-at:${payload.sub}`)
        .catch(() => null);
      const redisRevoked = redisRaw !== null ? Number(redisRaw) : null;
      if (redisRevoked !== null && Number.isFinite(redisRevoked) && payload.iat < redisRevoked) {
        this.authCache.delete(payload.sub);
        throw new UnauthorizedException('Session has been revoked. Please sign in again.');
      }
    }

    const hit = this.authCache.get(payload.sub);
    if (hit && hit.expiresAt > now) return hit.user;

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, isActive: true, scheduledDeletionAt: true },
    });
    if (!user || !user.isActive || (user.scheduledDeletionAt && user.scheduledDeletionAt <= new Date())) {
      this.authCache.delete(payload.sub);
      throw new UnauthorizedException('User account is invalid or inactive');
    }
    const identity = { userId: user.id, email: user.email, role: user.role };
    if (this.authCache.size >= AUTH_CACHE_MAX) {
      let drop = AUTH_CACHE_MAX / 10;
      for (const k of this.authCache.keys()) {
        this.authCache.delete(k);
        if (--drop <= 0) break;
      }
    }
    this.authCache.set(payload.sub, { user: identity, expiresAt: now + AUTH_CACHE_TTL_MS });
    return identity;
  }
}
