import { Injectable } from '@nestjs/common';
import {
  aiTurnWeight,
  type LimitOverrides,
  type PlanDefinition,
  WORKSPACE_PLANS,
  withOverrides,
} from '../plans';
import {
  FEATURE_NAME,
  lowestPlanWith,
  type PlanFeature,
} from '../plan-features';
import { NotificationsService } from '../../notifications/services/notifications.service';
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

  constructor(
    private readonly billing: BillingRepository,
    private readonly notifications: NotificationsService,
  ) {}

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

  /** Whether the workspace's plan includes a feature (always true while limits are off). */
  async hasFeature(workspaceId: string, feature: PlanFeature) {
    if (!this.enabled) return true;
    const plan = await this.effectivePlan(workspaceId);
    return plan.features[feature];
  }

  /** Same, for background work that only knows the project; false when the project is gone. */
  async projectHasFeature(projectId: string, feature: PlanFeature) {
    if (!this.enabled) return true;
    const workspaceId = await this.billing.workspaceOfProject(projectId);
    return workspaceId ? this.hasFeature(workspaceId, feature) : false;
  }

  /** 403 PLAN_FEATURE_REQUIRED when the plan does not include the feature. */
  async assertFeature(workspaceId: string, feature: PlanFeature) {
    if (!this.enabled) return;
    const plan = await this.effectivePlan(workspaceId);
    if (plan.features[feature]) return;
    throw WorkspaceErrors.planFeatureRequired(
      feature,
      FEATURE_NAME[feature],
      lowestPlanWith(feature),
      plan.name,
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
      void this.warnAiTurns(
        workspaceId,
        'used',
        usage.turnsUsed,
        limit,
        plan.name,
      );
      throw WorkspaceErrors.planLimitReached('aiTurns', limit, plan.name);
    }
    if (usage.turnsUsed + nextWeight >= limit * 0.8)
      void this.warnAiTurns(
        workspaceId,
        'low',
        usage.turnsUsed + nextWeight,
        limit,
        plan.name,
      );
  }

  /** Owners and admins hear once a month that AI turns are running out (80 %) or used up. */
  private warnAiTurns(
    workspaceId: string,
    level: 'low' | 'used',
    used: number,
    limit: number,
    planName: string,
  ) {
    const month = new Date().toISOString().slice(0, 7);
    return this.notifications.sendOnce(
      `ai-turns-${level === 'used' ? 100 : 80}:${month}`,
      {
        workspaceId,
        roles: ['owner', 'admin'],
        kind: level === 'used' ? 'fail' : 'info',
        event: 'billing',
        title:
          level === 'used'
            ? 'AI turns for this month are used up'
            : 'AI turns for this month are almost used up',
        body: `${Math.min(used, limit)} of ${limit} turns used · ${planName} plan`,
        href: '/settings?tab=billing',
      },
    );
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
