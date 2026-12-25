import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { Roles } from '../../workspaces/roles';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import { VisualSiteRepository } from '../repositories/visual-site.repository';
import { VisualErrors } from '../visual.errors';
import { VisualCheckService } from './visual-check.service';
import { MAX_HOURLY_TARGETS } from './visual-site.service';

const TICK_MS = 60_000;

export type ScheduleEvery = 'off' | 'hourly' | 'daily' | 'weekly';
export const EVERY_HOURS = { hourly: 1, daily: 24, weekly: 168 } as const;

/** "Check the website every day": a timer in this process looks for projects that are due. */
@Injectable()
export class VisualScheduleService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly log = new Logger(VisualScheduleService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly repo: VisualSiteRepository,
    private readonly checks: VisualCheckService,
    private readonly plans: PlanLimitsService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async set(projectId: string, userId: string, every: ScheduleEvery) {
    if (every === 'off') return this.repo.deleteSchedule(projectId);
    if (
      every === 'hourly' &&
      (await this.repo.countTargets(projectId)) > MAX_HOURLY_TARGETS
    )
      throw VisualErrors.hourlyTooMany(MAX_HOURLY_TARGETS);
    await this.repo.saveSchedule(projectId, EVERY_HOURS[every], userId);
  }

  /** Starts the checks that are due. One that cannot start is tried again at its next time. */
  async tick() {
    try {
      // claiming moves the time on, so two servers or two ticks never start the same one
      for (const due of await this.repo.claimDueSchedules()) {
        // kept for when the workspace is back on a plan with visual checks
        if (
          !(await this.plans.projectHasFeature(
            due.projectId,
            'visualRegression',
          ))
        )
          continue;
        const owner = await this.repo.scheduleOwner(due.projectId, due.userId);
        if (
          !owner ||
          owner.role === 'none' ||
          !Roles.atLeast(owner.role, 'member')
        )
          continue;
        await this.checks
          .start({ ...owner, role: owner.role }, due.projectId)
          .catch((e: unknown) =>
            this.log.warn(
              `Scheduled check of ${due.projectId} did not start — ${String(e)}`,
            ),
          );
      }
    } catch (e) {
      this.log.error('Scheduled checks could not be read', e);
    }
  }
}
