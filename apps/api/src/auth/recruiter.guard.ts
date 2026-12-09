import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../common/current-user.decorator';

@Injectable()
export class RecruiterGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    if (!request.user || (request.user.role !== 'RECRUITER' && request.user.role !== 'ADMIN')) {
      throw new ForbiddenException('Recruiter privileges required.');
    }
    return true;
  }
}
