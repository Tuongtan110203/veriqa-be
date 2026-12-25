import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { type OpsConfig, opsConfig } from '../../../config/ops.config';
import { RunsService } from '../../executions/services/runs.service';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import { TestReportRepository } from '../repositories/test-report.repository';
import { TestSchedulesRepository } from '../repositories/test-schedules.repository';
import { nextAt } from '../when';
import { TestReportService } from './test-report.service';
import { TestSchedulesService } from './test-schedules.service';

const TICK_MS = 30_000;
const HOUR_MS = 3_600_000;
/** After the server was down: tests meant for the night must not start during the day… */
const RUN_LATE_MS = 2 * HOUR_MS;
/** …but a report is still worth reading at noon. */
const REPORT_LATE_MS = 12 * HOUR_MS;

/** A timer in this process: starts the test runs and sends the reports that are due. */
@Injectable()
export class ScheduleClockService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(ScheduleClockService.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly schedules: TestSchedulesRepository,
    private readonly reports: TestReportRepository,
    private readonly runner: TestSchedulesService,
    private readonly reporter: TestReportService,
    private readonly runs: RunsService,
    private readonly plans: PlanLimitsService,
    @Inject(opsConfig.KEY) private readonly ops: OpsConfig,
  ) {}

  onModuleInit() {
    if (!this.ops.background) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.step('Runs CI never answered', () =>
        this.runs.closeUnanswered(),
      );
      await this.step('Scheduled runs', () => this.startRuns());
      await this.step('Test reports', () => this.sendReports());
    } finally {
      this.busy = false;
    }
  }

  private async startRuns() {
    for (const { row, active } of await this.schedules.claimDue(nextAt))
      if (await this.goes(row.projectId, active, row.nextRunAt, RUN_LATE_MS))
        await this.runner.startDue(row);
  }

  private async sendReports() {
    for (const { row, active } of await this.reports.claimDue(nextAt))
      if (
        await this.goes(row.projectId, active, row.nextSendAt, REPORT_LATE_MS)
      )
        await this.step(`Report of ${row.projectId}`, () =>
          this.reporter.sendDue(row),
        );
  }

  /** Settings of a project that may not run now (archived, suspended, plan ended) stay for when it may again. */
  private async goes(
    projectId: string,
    active: boolean,
    wantedAt: string,
    lateMs: number,
  ) {
    if (!active || Date.now() - Date.parse(wantedAt) > lateMs) return false;
    return this.plans.projectHasFeature(projectId, 'integrations');
  }

  /** One thing that goes wrong must not stop the others. */
  private async step(what: string, work: () => Promise<unknown>) {
    try {
      await work();
    } catch (e) {
      this.log.error(`${what}: ${String(e)}`);
    }
  }
}
