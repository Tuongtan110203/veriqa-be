import { Inject, Injectable } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { type Executor, UnitOfWork } from '../../../db/database.module';
import { MailTemplates } from '../../mail/mail-templates';
import { Mailer } from '../../mail/mailer';
import { TokenService } from '../../security/token.service';
import {
  type UserIdentity,
  UsersRepository,
} from '../../users/repositories/users.repository';
import { InvitationsRepository } from '../repositories/invitations.repository';
import { MembersRepository } from '../repositories/members.repository';
import { WorkspacesRepository } from '../repositories/workspaces.repository';
import { PlanLimitsService } from './plan-limits.service';
import {
  type AssignableRole,
  type Membership,
  type MemberRole,
  Roles,
} from '../roles';
import { WorkspaceErrors } from '../workspaces.errors';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';

/** Invite by email → single-use link (7 days) → the invited user accepts and becomes a member. */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly invitations: InvitationsRepository,
    private readonly members: MembersRepository,
    private readonly workspaces: WorkspacesRepository,
    private readonly users: UsersRepository,
    private readonly tokens: TokenService,
    private readonly mailer: Mailer,
    private readonly uow: UnitOfWork,
    private readonly realtime: RealtimeService,
    private readonly planLimits: PlanLimitsService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  listOpen(membership: Membership) {
    return this.invitations.listOpen(membership.workspaceId);
  }

  /** Admins invite member/viewer, the owner can also invite admins. Re-inviting resends. */
  async invite(
    actor: Membership,
    inviter: UserIdentity,
    email: string,
    role: AssignableRole,
  ) {
    if (!Roles.outranks(actor.role, role))
      throw WorkspaceErrors.cannotManageMember();
    await this.planLimits.assertEditorSlot(actor.workspaceId, role);

    const existing = await this.users.findByEmail(email);
    if (existing && (await this.members.find(actor.workspaceId, existing.id))) {
      throw WorkspaceErrors.alreadyMember();
    }
    const workspace = await this.workspaces.findById(actor.workspaceId);
    if (!workspace) throw WorkspaceErrors.notFound();

    const token = this.tokens.random();
    const invitation = await this.invitations.createReplacingOpen({
      workspaceId: actor.workspaceId,
      email,
      role,
      tokenHash: this.tokens.hash('invite', token),
      invitedBy: inviter.id,
      expiresAt: new Date(Date.now() + this.cfg.inviteTtlMs),
    });

    const link = `${this.cfg.appUrl}/invite?token=${encodeURIComponent(token)}`;
    await this.mailer.send(
      MailTemplates.workspaceInvitation({
        to: email,
        inviterName: inviter.name,
        workspaceName: workspace.name,
        link,
        ttlDays: this.cfg.inviteTtlMs / 86_400_000,
        appUrl: this.cfg.appUrl,
      }),
    );
    await this.notifications.send({
      workspaceId: actor.workspaceId,
      roles: ['owner', 'admin'],
      except: actor.userId,
      event: 'workspace',
      kind: 'info',
      title: 'A teammate was invited to the workspace',
      body: `${email} invited as ${role} by ${inviter.name}`,
      href: '/settings?tab=workspace',
    });
    this.realtime.emitToWorkspace(actor.workspaceId, 'workspace');
    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      // Shown once to the inviter, to share another way when mail is filtered (school/company spam
      // filters often quarantine first mails). Only a hash is stored, so it can't be shown again —
      // inviting the same email again issues a new link.
      inviteUrl: link,
    };
  }

  async revoke(actor: Membership, invitationId: string) {
    if (!(await this.invitations.revoke(actor.workspaceId, invitationId))) {
      throw WorkspaceErrors.invitationNotFound();
    }
  }

  /** For the accept screen (public): who invited me, to which workspace, as what. */
  async check(token: string) {
    const inv = await this.findOpen(token);
    return {
      workspaceName: inv.workspaceName,
      invitedBy: inv.invitedByName,
      email: inv.email,
      role: inv.role,
      expiresAt: inv.expiresAt,
    };
  }

  /** The signed-in user accepts — only if the invite was sent to their email. */
  async accept(token: string, user: UserIdentity) {
    const inv = await this.findOpen(token);
    if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
      throw WorkspaceErrors.invitationEmailMismatch(inv.email);
    }
    if (await this.members.find(inv.workspaceId, user.id))
      throw WorkspaceErrors.alreadyMember();

    await this.uow.run(async (tx) => {
      await this.members.add(inv.workspaceId, user.id, inv.role, tx);
      await this.invitations.markAccepted(inv.id, tx);
    });
    await this.joined(inv.workspaceId, user.id, user.email);
    return {
      workspaceId: inv.workspaceId,
      workspaceName: inv.workspaceName,
      role: inv.role,
    };
  }

  /** Tells the admins. Sign-up calls it too, once its transaction has committed. */
  async joined(workspaceId: string, userId: string, email: string) {
    await this.notifications.send({
      workspaceId,
      roles: ['owner', 'admin'],
      except: userId,
      kind: 'info',
      event: 'workspace',
      title: 'Someone joined the workspace',
      body: `${email} accepted the invitation and joined the workspace`,
      href: '/settings?tab=workspace',
    });
    this.realtime.emitToWorkspace(workspaceId, 'workspace');
  }

  /**
   * Sign-up from an invitation link: the open invitation behind `token`, checked against the email
   * being registered. Throws INVITATION_INVALID / INVITATION_EMAIL_MISMATCH.
   */
  async openFor(token: string, email: string) {
    const inv = await this.findOpen(token);
    if (inv.email.toLowerCase() !== email.toLowerCase()) {
      throw WorkspaceErrors.invitationEmailMismatch(inv.email);
    }
    return inv;
  }

  /** Makes a just-created user a member per the invitation and closes it. Runs inside the caller's transaction. */
  async joinNewUser(
    inv: { id: string; workspaceId: string; role: MemberRole },
    userId: string,
    tx: Executor,
  ) {
    await this.members.add(inv.workspaceId, userId, inv.role, tx);
    await this.invitations.markAccepted(inv.id, tx);
  }

  private async findOpen(token: string) {
    const inv = await this.invitations.findOpenByTokenHash(
      this.tokens.hash('invite', token),
    );
    if (!inv) throw WorkspaceErrors.invitationInvalid();
    return inv;
  }
}
