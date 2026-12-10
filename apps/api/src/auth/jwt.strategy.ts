import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { jwtAccessSecret } from '../common/security';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.module';

export interface JwtPayload {
  sub: string;
  email: string;
  role?: 'USER' | 'RECRUITER' | 'ADMIN';
}

interface CachedAuthUser {
  user: { userId: string; email: string; role: 'USER' | 'RECRUITER' | 'ADMIN' };
  expiresAt: number;
}

// Auth identity cache: removes the per-request users lookup (the #1 DB query at scale).
// Deactivated users are rejected within AUTH_CACHE_TTL_MS at worst.
const AUTH_CACHE_TTL_MS = Number(process.env.AUTH_CACHE_TTL_MS || 30_000);
const AUTH_CACHE_MAX = 20_000;

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly authCache = new Map<string, CachedAuthUser>();

  constructor(private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: jwtAccessSecret(),
      algorithms: ['HS256'], // pin the algorithm: never accept 'none' or a swapped algorithm
    });
  }

  /** Call when a user is deactivated / role-changed to take effect immediately on this replica. */
  invalidate(userId: string): void {
    this.authCache.delete(userId);
  }

  async validate(payload: JwtPayload) {
    const now = Date.now();
    const hit = this.authCache.get(payload.sub);
    if (hit && hit.expiresAt > now) return hit.user;

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, isActive: true },
    });
    if (!user || !user.isActive) {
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
