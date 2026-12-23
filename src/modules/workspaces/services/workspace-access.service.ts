import { Injectable } from '@nestjs/common';
import { MembersRepository } from '../repositories/members.repository';
import { type Membership, type MemberRole, Roles } from '../roles';
import { WorkspaceErrors } from '../workspaces.errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Policy: is this user a member of the workspace, with at least role `min`? */
@Injectable()
export class WorkspaceAccessService {
  constructor(private readonly members: MembersRepository) {}

  /**
   * Returns the membership, or throws:
   *  - 404 WORKSPACE_NOT_FOUND when not a member (doesn't reveal that the workspace exists)
   *  - 403 INSUFFICIENT_ROLE when the role is too low
   */
  async require(
    workspaceId: string,
    userId: string,
    min: MemberRole = 'viewer',
  ): Promise<Membership> {
    const membership = UUID.test(workspaceId)
      ? await this.members.find(workspaceId, userId)
      : undefined;
    if (!membership) throw WorkspaceErrors.notFound();
    if (await this.members.suspended(workspaceId))
      throw WorkspaceErrors.suspended();
    if (!Roles.atLeast(membership.role, min))
      throw WorkspaceErrors.insufficientRole(min);
    return membership;
  }
}
