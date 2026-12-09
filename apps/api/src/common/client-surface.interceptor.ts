import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import type { AuthenticatedUser } from './current-user.decorator';
import { PrismaService } from '../prisma/prisma.module';

export type ClientSurface = 'WEB' | 'EXTENSION';

export function detectClientSurface(req: Request): ClientSurface | null {
  const headerVal = String(req.headers['x-applypilot-client'] || '')
    .trim()
    .toLowerCase();
  const origin = String(req.headers['origin'] || '')
    .trim()
    .toLowerCase();
  const path = String(req.originalUrl || req.url || '').toLowerCase();

  if (
    headerVal === 'extension' ||
    origin.startsWith('chrome-extension://') ||
    path.includes('/ats/') ||
    path.includes('/ai/autofill')
  ) {
    return 'EXTENSION';
  }
  if (headerVal === 'web' || origin.includes('localhost:3000') || origin.includes('127.0.0.1:3000')) {
    return 'WEB';
  }
  return null;
}

@Injectable()
export class ClientSurfaceInterceptor implements NestInterceptor {
  private readonly lastWritten = new Map<string, number>();

  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
      const userId = req?.user?.userId;
      if (userId) {
        const surface = detectClientSurface(req);
        if (surface) {
          const cacheKey = `${userId}:${surface}`;
          const nowMs = Date.now();
          const prev = this.lastWritten.get(cacheKey) ?? 0;
          if (nowMs - prev > 15_000) {
            this.lastWritten.set(cacheKey, nowMs);
            const now = new Date(nowMs);
            void this.prisma.user
              .update({
                where: { id: userId },
                data:
                  surface === 'EXTENSION'
                    ? { lastExtensionSeenAt: now, lastClientSurface: 'EXTENSION' }
                    : { lastWebSeenAt: now, lastClientSurface: 'WEB' },
              })
              .catch(() => undefined);
          }
        }
      }
    }

    return next.handle();
  }
}
