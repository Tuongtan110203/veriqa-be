import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type AuthedRequest, IS_PUBLIC } from '../../../common/auth.decorators';
import { AuthErrors } from '../auth.errors';
import { SessionService } from '../services/session.service';
import { SessionCookie } from '../session-cookie';

/**
 * Global guard (registered in AuthModule): every route needs a valid session cookie
 * unless marked @Public(). Sets req.user for @CurrentUser().
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly cookie: SessionCookie,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
        ctx.getHandler(),
        ctx.getClass(),
      ])
    )
      return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = this.cookie.read(req);
    const user = token ? await this.sessions.resolve(token) : null;
    if (!user) throw AuthErrors.unauthenticated();
    this.sessions.markSeen(user);
    req.user = user;
    return true;
  }
}
