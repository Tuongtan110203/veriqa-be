import { Injectable } from '@nestjs/common';
import { ActivityRetentionService } from '../../activity/services/activity-retention.service';
import { HealthService } from '../../health/services/health.service';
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
    const [totals, daily, breakdowns] = await Promise.all([
      this.repo.totals(),
      this.repo.daily(days),
      this.repo.breakdowns(days),
    ]);
    return { totals, daily, breakdowns };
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
