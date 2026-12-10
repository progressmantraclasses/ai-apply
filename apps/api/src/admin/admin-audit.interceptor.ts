import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import type { AuthenticatedUser } from '../common/current-user.decorator';
import { AdminAuditService } from './admin-insights.service';

const SENSITIVE_KEY = /pass|token|secret|key|signature|authorization|cookie/i;

/** Keeps the shape of what changed without storing secrets or long free text. */
function redact(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') return typeof value === 'string' ? value.slice(0, 200) : value;
  if (depth > 2) return '[nested]';
  if (Array.isArray(value)) return { items: value.length };
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .slice(0, 25)
      .map(([k, v]) => [k, SENSITIVE_KEY.test(k) ? '[redacted]' : redact(v, depth + 1)]),
  );
}

/**
 * Records every state-changing admin request (POST / PATCH / PUT / DELETE) after it succeeds: who, what route,
 * which target, from which IP, and a redacted summary of the body. Reads that expose personal data log themselves.
 */
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AdminAuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const mutating = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method);
    if (!mutating || !req.user) return next.handle();
    return next.handle().pipe(
      tap(() => {
        const route = (req.route?.path as string | undefined) ?? req.path;
        void this.audit.log(
          { userId: req.user!.userId, email: req.user!.email },
          `${req.method} ${route}`.slice(0, 120),
          { type: 'route', id: typeof req.params?.id === 'string' ? req.params.id : undefined },
          { body: redact(req.body), query: redact(req.query) } as Record<string, unknown>,
          req.ip,
        );
      }),
    );
  }
}
