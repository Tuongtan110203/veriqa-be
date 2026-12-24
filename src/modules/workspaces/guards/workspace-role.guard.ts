import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserIdentity } from '../../users/repositories/users.repository';
import {
  type MemberRole,
  type MembershipRequest,
  REQUIRED_ROLE,
} from '../roles';
import { type PlanFeature, REQUIRED_FEATURE } from '../plan-features';
import { PlanLimitsService } from '../services/plan-limits.service';
import { WorkspaceAccessService } from '../services/workspace-access.service';

/**
 * Guards routes under /workspaces/:workspaceId — the caller must be a member with at least
 * the @RequireRole(...) role (default viewer). Puts the membership on the request for
 * @CurrentMembership(). With @RequireFeature(...) the plan must include it (403 PLAN_FEATURE_REQUIRED).
 * Routes without :workspaceId pass through.
 * Runs after the global SessionGuard, so req.user is set.
 */
@Injectable()
export class WorkspaceRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: WorkspaceAccessService,
    private readonly plans: PlanLimitsService,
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
    // @RequireFeature: only members learn that the plan lacks it
    const feature = this.reflector.getAllAndOverride<PlanFeature>(
      REQUIRED_FEATURE,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (feature) await this.plans.assertFeature(String(workspaceId), feature);
    return true;
  }
}
