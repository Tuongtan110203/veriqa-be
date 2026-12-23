import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../common/auth.decorators';
import { ProjectsService } from '../../projects/services/projects.service';
import { BillingService } from '../../workspaces/services/billing.service';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import { AdminErrors } from '../admin.errors';
import {
  type LimitOverrides,
  OVERRIDABLE_LIMITS,
  WORKSPACE_PLANS,
  type WorkspacePlanId,
  withOverrides,
} from '../../workspaces/plans';
import { AdminRepository, type Page } from '../repositories/admin.repository';

/** Workspaces and projects of every customer, as an admin of the platform changes them. */
@Injectable()
export class AdminWorkspacesService {
  constructor(
    private readonly repo: AdminRepository,
    private readonly workspaces: WorkspacesService,
    private readonly projects: ProjectsService,
    private readonly billing: BillingService,
  ) {}

  list(q: string, plan: string, status: string, p: Page) {
    return this.repo.workspaces(q, plan, status, p);
  }

  async get(id: string) {
    const ws = await this.repo.workspace(id);
    if (!ws) throw AdminErrors.notFound('Workspace');
    const row = ws as typeof ws & { plan: string; limitOverrides: unknown };
    const plan =
      WORKSPACE_PLANS[row.plan as WorkspacePlanId] ?? WORKSPACE_PLANS.free;
    return {
      ...ws,
      /** The plan's limits, and what this workspace really has (an admin's own limits over them). */
      planLimits: plan.limits,
      limits: withOverrides(plan, row.limitOverrides as LimitOverrides).limits,
    };
  }

  /** Gives a workspace its own limits; a key left out goes back to the plan's, null = unlimited. */
  async setLimits(
    admin: AuthUser,
    id: string,
    overrides: Record<string, number | null | undefined>,
  ) {
    const ws = await this.target(id);
    const clean: Record<string, number | null> = {};
    for (const key of OVERRIDABLE_LIMITS)
      if (overrides[key] !== undefined) clean[key] = overrides[key];
    await this.repo.setLimitOverrides(id, clean);
    await this.log(admin, 'workspace.set_limits', ws, clean);
    return this.get(id);
  }

  private async target(id: string) {
    const ws = await this.repo.workspaceBrief(id);
    if (!ws) throw AdminErrors.notFound('Workspace');
    return ws;
  }

  private log(
    admin: AuthUser,
    action: string,
    ws: { id: string; name: string },
    details?: Record<string, unknown>,
  ) {
    return this.repo.logAction({
      adminId: admin.id,
      action,
      targetType: 'workspace',
      targetId: ws.id,
      targetLabel: ws.name,
      details,
    });
  }

  async setPlan(
    admin: AuthUser,
    id: string,
    body: { plan: string; cycle?: string; expiresAt?: string },
  ) {
    const ws = await this.target(id);
    const free = body.plan === 'free';
    await this.repo.setPlan(
      id,
      body.plan,
      free ? null : (body.cycle ?? null),
      free ? null : (body.expiresAt ?? null),
    );
    await this.log(admin, 'workspace.set_plan', ws, { ...body });
    return this.get(id);
  }

  async suspend(admin: AuthUser, id: string, reason?: string) {
    const ws = await this.target(id);
    await this.repo.setSuspended(id, reason ?? '');
    await this.log(admin, 'workspace.suspend', ws, { reason: reason ?? null });
    return this.get(id);
  }

  async restore(admin: AuthUser, id: string) {
    const ws = await this.target(id);
    await this.repo.setSuspended(id, null);
    await this.log(admin, 'workspace.restore', ws);
    return this.get(id);
  }

  /** Everything in it, its stored files included (the same path as an owner deleting it). */
  async remove(admin: AuthUser, id: string) {
    const ws = await this.target(id);
    await this.workspaces.delete({
      workspaceId: id,
      userId: admin.id,
      role: 'owner',
    });
    await this.log(admin, 'workspace.delete', ws);
  }

  /** An owner can only stop being one while another owner remains. */
  async setMemberRole(
    admin: AuthUser,
    id: string,
    userId: string,
    role: string,
  ) {
    const ws = await this.target(id);
    const m = await this.repo.member(id, userId);
    if (!m) throw AdminErrors.notFound('Member');
    if (
      m.role === 'owner' &&
      role !== 'owner' &&
      (await this.repo.owners(id)) <= 1
    )
      throw AdminErrors.lastOwner();
    await this.repo.setMemberRole(id, userId, role);
    await this.log(admin, 'workspace.member_role', ws, {
      member: m.email,
      from: m.role,
      to: role,
    });
    return this.get(id);
  }

  async removeMember(admin: AuthUser, id: string, userId: string) {
    const ws = await this.target(id);
    const m = await this.repo.member(id, userId);
    if (!m) throw AdminErrors.notFound('Member');
    if (m.role === 'owner' && (await this.repo.owners(id)) <= 1)
      throw AdminErrors.lastOwner();
    await this.repo.removeMember(id, userId);
    await this.log(admin, 'workspace.member_remove', ws, {
      member: m.email,
      role: m.role,
    });
    return this.get(id);
  }

  /** Paid outside SePay: the plan starts as a SePay payment would start it. */
  async markOrderPaid(admin: AuthUser, orderId: string) {
    const o = await this.repo.order(orderId);
    if (!o) throw AdminErrors.notFound('Order');
    if (o.status !== 'pending') throw AdminErrors.orderState(o.status);
    await this.billing.markPaidByAdmin(o.orderCode, admin.id);
    await this.repo.logAction({
      adminId: admin.id,
      action: 'order.mark_paid',
      targetType: 'workspace',
      targetId: o.workspaceId,
      targetLabel: o.workspaceName,
      details: { order: o.orderCode, plan: o.plan },
    });
    return this.repo.order(orderId);
  }

  async cancelOrder(admin: AuthUser, orderId: string) {
    const o = await this.repo.order(orderId);
    if (!o) throw AdminErrors.notFound('Order');
    if (!(await this.repo.setOrderStatus(orderId, 'cancelled', ['pending'])))
      throw AdminErrors.orderState(o.status);
    await this.repo.logAction({
      adminId: admin.id,
      action: 'order.cancel',
      targetType: 'workspace',
      targetId: o.workspaceId,
      targetLabel: o.workspaceName,
      details: { order: o.orderCode },
    });
    return this.repo.order(orderId);
  }

  /** Money returned: the order is marked refunded; with `downgrade` the workspace goes back to Free. */
  async refundOrder(admin: AuthUser, orderId: string, downgrade: boolean) {
    const o = await this.repo.order(orderId);
    if (!o) throw AdminErrors.notFound('Order');
    if (!(await this.repo.setOrderStatus(orderId, 'refunded', ['paid'])))
      throw AdminErrors.orderState(o.status);
    if (downgrade) await this.repo.setPlan(o.workspaceId, 'free', null, null);
    await this.repo.logAction({
      adminId: admin.id,
      action: 'order.refund',
      targetType: 'workspace',
      targetId: o.workspaceId,
      targetLabel: o.workspaceName,
      details: { order: o.orderCode, downgrade },
    });
    return this.repo.order(orderId);
  }

  listProjects(q: string, p: Page) {
    return this.repo.projects(q, p);
  }

  async removeProject(admin: AuthUser, id: string) {
    const project = await this.repo.projectBrief(id);
    if (!project) throw AdminErrors.notFound('Project');
    await this.projects.delete(
      { workspaceId: project.workspaceId, userId: admin.id, role: 'owner' },
      id,
    );
    await this.repo.logAction({
      adminId: admin.id,
      action: 'project.delete',
      targetType: 'project',
      targetId: id,
      targetLabel: `${project.key} ${project.name}`,
    });
  }
}
