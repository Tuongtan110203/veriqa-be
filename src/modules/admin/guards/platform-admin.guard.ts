import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { AuthedRequest } from '../../../common/auth.decorators';
import { SessionService } from '../../auth/services/session.service';
import { SessionCookie } from '../../auth/session-cookie';
import { AdminRepository } from '../repositories/admin.repository';
import { AdminErrors } from '../admin.errors';

/**
 * The admin site's guard: an admin session (own cookie, never a product session) of a user who is still a
 * platform admin and not locked. Routes using it are @Public() for the product's SessionGuard.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionService,
    private readonly cookie: SessionCookie,
    private readonly admins: AdminRepository,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = this.cookie.readAdmin(req);
    // ends after 30 minutes without use (and 8 hours at most)
    const user = token ? await this.sessions.resolveAdmin(token) : null;
    if (!user) throw AdminErrors.unauthenticated();
    const brief = await this.admins.userBrief(user.id);
    if (!brief?.isAdmin) throw AdminErrors.unauthenticated();
    req.user = { id: user.id, email: user.email, name: user.name };
    return true;
  }
}
