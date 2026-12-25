import { Injectable, Logger } from '@nestjs/common';
import { ExecutionErrors } from '../../executions/executions.errors';
import { CiConnectionsService } from '../../executions/services/ci-connections.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import type { Membership } from '../../workspaces/roles';
import type {
  CreateTestScheduleDto,
  UpdateTestScheduleDto,
} from '../dto/test-schedules.dto';
import { TestSchedulesRepository } from '../repositories/test-schedules.repository';
import { TestScheduleErrors } from '../test-schedules.errors';
import { nextAt } from '../when';

const MAX_SCHEDULES = 10;

type Startable = {
  id: string;
  projectId: string;
  name: string;
  branch: string | null;
  grep: string | null;
};

/** "Run the tests every night at 1": the project's GitHub workflow is started at the times people chose. */
@Injectable()
export class TestSchedulesService {
  private readonly log = new Logger(TestSchedulesService.name);

  constructor(
    private readonly repo: TestSchedulesRepository,
    private readonly ci: CiConnectionsService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(projectId: string) {
    const rows = await this.repo.list(projectId);
    return rows.map((r) => ({
      ...r,
      lastRun: r.lastRun?.id ? r.lastRun : null,
    }));
  }

  async get(projectId: string, id: string) {
    const row = await this.repo.find(projectId, id);
    if (!row) throw TestScheduleErrors.notFound();
    return { ...row, lastRun: row.lastRun?.id ? row.lastRun : null };
  }

  async create(m: Membership, projectId: string, dto: CreateTestScheduleDto) {
    if (!(await this.ci.repoAccess(projectId)))
      throw ExecutionErrors.ciNotConnected();
    if ((await this.repo.count(projectId)) >= MAX_SCHEDULES)
      throw TestScheduleErrors.tooMany(MAX_SCHEDULES);
    const id = await this.repo.insert({
      projectId,
      name: dto.name,
      enabled: dto.enabled ?? true,
      atTime: dto.atTime,
      timezone: dto.timezone,
      days: [...dto.days].sort(),
      branch: dto.branch ?? null,
      grep: dto.grep ?? null,
      nextRunAt: nextAt(dto).toISOString(),
      createdBy: m.userId,
      updatedBy: m.userId,
    });
    return this.get(projectId, id);
  }

  async update(
    m: Membership,
    projectId: string,
    id: string,
    dto: UpdateTestScheduleDto,
  ) {
    const before = await this.get(projectId, id);
    const when = {
      atTime: dto.atTime ?? before.atTime,
      timezone: dto.timezone ?? before.timezone,
      days: dto.days ? [...dto.days].sort() : before.days,
    };
    await this.repo.update(projectId, id, {
      ...dto,
      ...when,
      // also when it is switched on again: the time it slept through is not made up for
      nextRunAt: nextAt(when).toISOString(),
      updatedBy: m.userId,
      updatedAt: new Date().toISOString(),
    });
    return this.get(projectId, id);
  }

  async remove(projectId: string, id: string) {
    if (!(await this.repo.delete(projectId, id)))
      throw TestScheduleErrors.notFound();
  }

  /** "Run now": the same run the schedule would start. The error is the caller's to see. */
  async runNow(m: Membership, projectId: string, id: string) {
    const schedule = await this.get(projectId, id);
    await this.start({ ...schedule, projectId }, m.userId);
    return this.get(projectId, id);
  }

  /** On time, with nobody watching: a failure is kept on the schedule and told to the people who can fix it. */
  async startDue(schedule: Startable) {
    try {
      await this.start(schedule);
    } catch (e) {
      const reason = (e as Error).message;
      this.log.warn(`Schedule ${schedule.id} did not start — ${reason}`);
      await this.notifications.send({
        projectId: schedule.projectId,
        roles: ['owner', 'admin'],
        event: 'run_failed',
        kind: 'fail',
        title: 'A scheduled test run could not start',
        body: `${schedule.name} · ${reason}`,
        href: `/executions?project=${schedule.projectId}&schedules=1`,
      });
    }
  }

  private async start(schedule: Startable, userId?: string) {
    const { projectId, id } = schedule;
    const lastRunAt = new Date().toISOString();
    try {
      const { runId } = await this.ci.trigger(
        projectId,
        { branch: schedule.branch ?? undefined },
        userId,
        // only sent when set: a workflow without this input refuses it
        schedule.grep ? { grep: schedule.grep } : undefined,
        { trigger: 'schedule', name: schedule.name },
      );
      await this.repo.update(projectId, id, {
        lastRunAt,
        lastRunId: runId,
        lastError: null,
      });
    } catch (e) {
      await this.repo.update(projectId, id, {
        lastRunAt,
        lastError: (e as Error).message.slice(0, 500),
      });
      throw e;
    }
  }
}
