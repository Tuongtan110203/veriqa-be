import { Injectable } from '@nestjs/common';
import { ActivityRetentionService } from '../../activity/services/activity-retention.service';
import { HealthService } from '../../health/services/health.service';
import { WORKSPACE_PLANS, type WorkspacePlanId } from '../../workspaces/plans';
import { AdminRepository, type Page } from '../repositories/admin.repository';

/** What happens on the platform: numbers, AI, payments, the activity log and the system's health. */
@Injectable()
export class AdminInsightsService {
  constructor(
    private readonly repo: AdminRepository,
    private readonly health: HealthService,
    private readonly retention: ActivityRetentionService,
  ) {}

  async overview(days: number) {
    const [totals, daily, breakdowns, paying, attention] = await Promise.all([
      this.repo.totals(),
      this.repo.daily(days),
      this.repo.breakdowns(days),
      this.repo.paying(),
      this.repo.attention(),
    ]);
    // monthly recurring revenue: what the paying workspaces bring in a month (a year = 10 months' price over 12)
    let mrrVnd = 0;
    let workspacesPaying = 0;
    for (const p of paying) {
      const price =
        WORKSPACE_PLANS[p.plan as WorkspacePlanId]?.monthlyPriceVnd ?? 0;
      mrrVnd += (p.cycle === 'annual' ? (price * 10) / 12 : price) * p.n;
      workspacesPaying += p.n;
    }
    return {
      totals: { ...totals, mrrVnd: Math.round(mrrVnd), workspacesPaying },
      attention,
      daily,
      breakdowns,
    };
  }

  aiJobs(
    f: { status: string; kind: string; workspaceId: string; model: string },
    p: Page,
  ) {
    return this.repo.aiJobs(f, p);
  }

  aiStats(days: number) {
    return this.repo.aiStats(days);
  }

  orders(status: string, p: Page) {
    return this.repo.orders(status, p);
  }

  activity(
    f: {
      q: string;
      workspaceId: string;
      actorUserId: string;
      types: string[];
      failed: boolean;
      days: number;
    },
    p: Page,
  ) {
    return this.repo.activity(f, p);
  }

  adminActions(p: Page & { adminId?: string }) {
    return this.repo.adminActions(p);
  }

  async systemHealth() {
    return {
      ...(await this.health.report()),
      retention: this.retention.report(),
    };
  }

  pruneNow() {
    return this.retention.run();
  }
}
