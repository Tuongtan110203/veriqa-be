import { Injectable } from '@nestjs/common';
import { MembersRepository } from '../repositories/members.repository';
import { type AssignableRole, type Membership, Roles } from '../roles';
import { WorkspaceErrors } from '../workspaces.errors';

/**
 * Member management. Rule: you can only act on members ranked below you, and only
 * assign roles below your own (owner → admin/member/viewer, admin → member/viewer).
 * Anyone except the owner may leave.
 */
@Injectable()
export class MembersService {
  constructor(private readonly members: MembersRepository) {}

  list(membership: Membership) {
    return this.members.list(membership.workspaceId);
  }

  async changeRole(
    actor: Membership,
    targetUserId: string,
    role: AssignableRole,
  ) {
    const target = await this.findTarget(actor, targetUserId);
    if (
      !Roles.outranks(actor.role, target.role) ||
      !Roles.outranks(actor.role, role)
    ) {
      throw WorkspaceErrors.cannotManageMember();
    }
    await this.members.updateRole(actor.workspaceId, targetUserId, role);
    return { userId: targetUserId, role };
  }

  /** Remove someone (needs a higher role) or leave yourself. */
  async remove(actor: Membership, targetUserId: string) {
    const target = await this.findTarget(actor, targetUserId);
    if (target.userId === actor.userId) {
      if (target.role === 'owner') throw WorkspaceErrors.ownerCannotLeave();
    } else if (!Roles.outranks(actor.role, target.role)) {
      throw WorkspaceErrors.cannotManageMember();
    }
    await this.members.remove(actor.workspaceId, targetUserId);
  }

  private async findTarget(actor: Membership, userId: string) {
    const target = await this.members.find(actor.workspaceId, userId);
    if (!target) throw WorkspaceErrors.memberNotFound();
    return target;
  }
}
