import { Injectable } from '@nestjs/common';
import { MembersRepository } from '../repositories/members.repository';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { PlanLimitsService } from './plan-limits.service';
import { type AssignableRole, type Membership, Roles } from '../roles';
import { WorkspaceErrors } from '../workspaces.errors';

/**
 * Member management. Rule: you can only act on members ranked below you, and only
 * assign roles below your own (owner → admin/member/viewer, admin → member/viewer).
 * Anyone except the owner may leave.
 */
@Injectable()
export class MembersService {
  constructor(
    private readonly members: MembersRepository,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly planLimits: PlanLimitsService,
  ) {}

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
    if (target.role === 'viewer' && role !== 'viewer') {
      await this.planLimits.assertEditorSlot(actor.workspaceId, role);
    }
    await this.members.updateRole(actor.workspaceId, targetUserId, role);
    if (role !== target.role) {
      await this.notifications.send({
        workspaceId: actor.workspaceId,
        to: [targetUserId],
        except: actor.userId,
        kind: 'info',
        event: 'workspace',
        title: 'Your role was changed',
        body: `Your role changed from ${target.role} to ${role}`,
        href: '/settings?tab=workspace',
      });
      this.realtime.emitToWorkspace(actor.workspaceId, 'workspace');
    }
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
    if (target.userId !== actor.userId) {
      await this.notifications.send({
        workspaceId: actor.workspaceId,
        roles: ['owner', 'admin'],
        except: actor.userId,
        event: 'workspace',
        kind: 'info',
        title: 'A member was removed from the workspace',
        body: `Previous role: ${target.role} — workspace access revoked`,
        href: '/settings?tab=workspace',
      });
    }
    this.realtime.emitToWorkspace(actor.workspaceId, 'workspace');
  }

  private async findTarget(actor: Membership, userId: string) {
    const target = await this.members.find(actor.workspaceId, userId);
    if (!target) throw WorkspaceErrors.memberNotFound();
    return target;
  }
}
