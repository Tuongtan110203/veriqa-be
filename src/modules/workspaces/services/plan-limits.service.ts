import { Injectable } from '@nestjs/common';
import {
  aiTurnWeight,
  type LimitOverrides,
  type PlanDefinition,
  WORKSPACE_PLANS,
  withOverrides,
} from '../plans';
import { BillingRepository } from '../repositories/billing.repository';
import type { MemberRole } from '../roles';
import { WorkspaceErrors } from '../workspaces.errors';

/** Enforces per-plan quotas from BILLING.md (editors, projects, test cases, AI turns, storage). */
@Injectable()
export class PlanLimitsService {
  /** Enforced in dev/production; test suites flip this on when testing quota behavior. */
  public enabled =
    process.env.NODE_ENV !== 'test' ||
    process.env.ENFORCE_PLAN_LIMITS === 'true';

  constructor(private readonly billing: BillingRepository) {}

  private async effectivePlan(workspaceId: string): Promise<PlanDefinition> {
    const state = await this.billing.workspaceBillingState(workspaceId);
    if (!state) throw WorkspaceErrors.notFound();
    const expired =
      state.plan !== 'free' &&
      state.planExpiresAt &&
      new Date(state.planExpiresAt).getTime() < Date.now();
    return withOverrides(
      WORKSPACE_PLANS[expired ? 'free' : state.plan],
      state.limitOverrides as LimitOverrides,
    );
  }

  async assertEditorSlot(workspaceId: string, role: MemberRole) {
    if (!this.enabled || role === 'viewer') return;
    const plan = await this.effectivePlan(workspaceId);
    if (plan.limits.editors === null) return;
    const { editors } = await this.billing.memberCounts(workspaceId);
    if (editors >= plan.limits.editors) {
      throw WorkspaceErrors.planLimitReached(
        'editors',
        plan.limits.editors,
        plan.name,
      );
    }
  }

  async assertProjectSlot(workspaceId: string) {
    if (!this.enabled) return;
    const plan = await this.effectivePlan(workspaceId);
    if (plan.limits.projects === null) return;
    const { active } = await this.billing.projectCounts(workspaceId);
    if (active >= plan.limits.projects) {
      throw WorkspaceErrors.planLimitReached(
        'projects',
        plan.limits.projects,
        plan.name,
      );
    }
  }

  async assertTestCaseSlots(workspaceId: string, incoming = 1) {
    if (!this.enabled) return;
    const plan = await this.effectivePlan(workspaceId);
    if (plan.limits.testCases === null) return;
    const current = await this.billing.testCaseCount(workspaceId);
    if (current + incoming > plan.limits.testCases) {
      throw WorkspaceErrors.planLimitReached(
        'testCases',
        plan.limits.testCases,
        plan.name,
      );
    }
  }

  async assertAiTurnAllowed(workspaceId: string, jobKind: string) {
    if (!this.enabled) return;
    const plan = await this.effectivePlan(workspaceId);
    if (plan.limits.aiTurnsPerMonth === null) return;

    const [{ editors }, usage] = await Promise.all([
      this.billing.memberCounts(workspaceId),
      this.billing.monthAiUsage(workspaceId),
    ]);
    const limit = plan.limits.aiTurnsPerEditor
      ? plan.limits.aiTurnsPerMonth * Math.max(1, editors)
      : plan.limits.aiTurnsPerMonth;
    const nextWeight = aiTurnWeight(jobKind);
    if (usage.turnsUsed + nextWeight > limit) {
      throw WorkspaceErrors.planLimitReached('aiTurns', limit, plan.name);
    }
  }

  async assertStorageSlot(workspaceId: string, incomingBytes: number) {
    if (!this.enabled || incomingBytes <= 0) return;
    const plan = await this.effectivePlan(workspaceId);
    if (plan.limits.storageBytes === null) return;
    const { usedBytes } = await this.billing.storageUsage(workspaceId);
    if (usedBytes + incomingBytes > plan.limits.storageBytes) {
      throw WorkspaceErrors.planLimitReached(
        'storage',
        plan.limits.storageBytes,
        plan.name,
      );
    }
  }
}
