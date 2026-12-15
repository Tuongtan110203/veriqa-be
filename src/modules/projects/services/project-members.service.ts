import { Injectable } from '@nestjs/common';
import {
  type MemberRole,
  type Membership,
  type ProjectRole,
  Roles,
} from '../../workspaces/roles';
import { WorkspaceErrors } from '../../workspaces/workspaces.errors';
import type { ProjectRoleOverride } from '../dto/project-members.dto';
import { ProjectErrors } from '../projects.errors';
import { ProjectMembersRepository } from '../repositories/project-members.repository';

/** Who may do what in one project. */
@Injectable()
export class ProjectMembersService {
  constructor(private readonly members: ProjectMembersRepository) {}

  list(projectId: string) {
    return this.members.list(projectId);
  }

  /** The workspace role, replaced by the project's own role (or 'none' when hidden) for members and viewers. */
  async roleIn(
    projectId: string,
    userId: string,
    workspaceRole: MemberRole,
  ): Promise<ProjectRole> {
    if (Roles.atLeast(workspaceRole, 'admin')) return workspaceRole;
    const override = await this.members.findOverride(projectId, userId);
    if (override?.hidden) return 'none';
    return override?.role ?? workspaceRole;
  }

  /** `role: null` goes back to the workspace role. `role: 'none'` hides the project. Only workspace admins decide this. */
  async setRole(
    m: Membership,
    projectId: string,
    userId: string,
    role: ProjectRoleOverride | null,
  ) {
    // being made admin of one project does not let you hand out roles
    if (!Roles.atLeast(m.workspaceRole ?? m.role, 'admin'))
      throw WorkspaceErrors.insufficientRole('admin');
    const target = (await this.members.list(projectId)).find(
      (p) => p.userId === userId,
    );
    if (!target) throw ProjectErrors.memberNotFound();
    if (Roles.atLeast(target.workspaceRole, 'admin'))
      throw ProjectErrors.roleFixed();
    if (role === null) await this.members.remove(projectId, userId);
    else if (role === 'none')
      await this.members.set({
        projectId,
        workspaceId: m.workspaceId,
        userId,
        role: 'viewer',
        hidden: true,
      });
    else
      await this.members.set({
        projectId,
        workspaceId: m.workspaceId,
        userId,
        role,
        hidden: false,
      });
    return {
      userId,
      workspaceRole: target.workspaceRole,
      projectRole: role,
      role: role ?? target.workspaceRole,
    };
  }
}
