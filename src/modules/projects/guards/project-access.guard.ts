import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../../common/auth.decorators';
import { AppException } from '../../../common/app.exception';
import {
  type MemberRole,
  type Membership,
  type MembershipRequest,
  REQUIRED_ROLE,
  Roles,
} from '../../workspaces/roles';
import { WorkspaceErrors } from '../../workspaces/workspaces.errors';
import { ProjectMembersService } from '../services/project-members.service';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import { ProjectErrors } from '../projects.errors';
import { ProjectsService } from '../services/projects.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Guards routes under /projects/:projectId — resolves the project's workspace and requires the
 * caller to be a member with at least @RequireRole(...) (default viewer). Non-members get
 * 404 PROJECT_NOT_FOUND, so project ids can't be probed.
 */
@Injectable()
export class ProjectAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly projects: ProjectsService,
    private readonly access: WorkspaceAccessService,
    private readonly members: ProjectMembersService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx
      .switchToHttp()
      .getRequest<MembershipRequest & { user?: AuthUser }>();
    const projectId = String(req.params?.projectId ?? '');
    const project = UUID.test(projectId)
      ? await this.projects.findById(projectId)
      : undefined;
    if (!project || !req.user) throw ProjectErrors.notFound();

    const min =
      this.reflector.getAllAndOverride<MemberRole>(REQUIRED_ROLE, [
        ctx.getHandler(),
        ctx.getClass(),
      ]) ?? 'viewer';
    let membership: Membership;
    try {
      membership = await this.access.require(project.workspaceId, req.user.id);
    } catch (e) {
      // not a member → pretend the project doesn't exist
      if (e instanceof AppException && e.code === 'WORKSPACE_NOT_FOUND')
        throw ProjectErrors.notFound();
      throw e;
    }
    const role = await this.members.roleIn(
      projectId,
      req.user.id,
      membership.role,
    );
    if (role === 'none') throw ProjectErrors.notFound();
    if (!Roles.atLeast(role, min)) throw WorkspaceErrors.insufficientRole(min);
    // services see the role that counts in this project
    req.membership = { ...membership, role, workspaceRole: membership.role };
    return true;
  }
}
