import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserIdentity } from '../../users/repositories/users.repository';
import {
  type MemberRole,
  type MembershipRequest,
  REQUIRED_ROLE,
} from '../roles';
import { WorkspaceAccessService } from '../services/workspace-access.service';

/**
 * Guards routes under /workspaces/:workspaceId — the caller must be a member with at least
 * the @RequireRole(...) role (default viewer). Puts the membership on the request for
 * @CurrentMembership(). Routes without :workspaceId pass through.
 * Runs after the global SessionGuard, so req.user is set.
 */
@Injectable()
export class WorkspaceRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: WorkspaceAccessService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx
      .switchToHttp()
      .getRequest<MembershipRequest & { user?: UserIdentity }>();
    const workspaceId = req.params?.workspaceId;
    if (!workspaceId || !req.user) return true;

    const min =
      this.reflector.getAllAndOverride<MemberRole>(REQUIRED_ROLE, [
        ctx.getHandler(),
        ctx.getClass(),
      ]) ?? 'viewer';
    req.membership = await this.access.require(
      String(workspaceId),
      req.user.id,
      min,
    );
    return true;
  }
}
