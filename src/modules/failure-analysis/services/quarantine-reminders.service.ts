import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { type OpsConfig, opsConfig } from '../../../config/ops.config';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { passStreak, QUARANTINE_REMINDER_DAYS, STABLE_AFTER } from '../flaky';
import { FlakyRepository } from '../repositories/flaky.repository';
import { flakyHref } from './flaky.service';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/**
 * Keeps quarantine from becoming a place where tests are forgotten: tells the person in charge, once per quarantine,
 * that a test passed STABLE_AFTER times in a row (release it), and that one has been out for too long (fix it).
 * Checks every hour; under Jest the timer is off and tests call `runChecks()`.
 */
@Injectable()
export class QuarantineRemindersService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly log = new Logger('QuarantineReminders');
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly flaky: FlakyRepository,
    private readonly notifications: NotificationsService,
    @Inject(opsConfig.KEY) private readonly ops: OpsConfig,
  ) {}

  onModuleInit() {
    if (!this.ops.background) return;
    const first = setTimeout(() => void this.runChecks(), 90_000);
    const every = setInterval(() => void this.runChecks(), HOUR);
    first.unref();
    every.unref();
    this.timers = [first, every];
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
  }

  /** Never throws. */
  async runChecks(now = new Date()) {
    try {
      const tests = await this.flaky.quarantinedEverywhere();
      const outcomes = await this.flaky.outcomes({
        caseIds: tests.map((t) => t.id),
      });
      for (const t of tests) {
        const since = new Date(t.quarantinedAt);
        const days = Math.floor((now.getTime() - since.getTime()) / DAY);
        const streak = passStreak(outcomes.get(t.id) ?? []);
        const notice = (title: string, detail: string) => ({
          workspaceId: t.workspaceId,
          projectId: t.projectId,
          // nobody in charge is left in the workspace: its owners and admins
          ...(t.inCharge
            ? { to: [t.inCharge] }
            : { roles: ['owner' as const, 'admin' as const] }),
          kind: 'info' as const,
          event: 'assigned' as const,
          title,
          body: `${t.code} ${t.title} · ${detail}`,
          href: flakyHref(t.projectId, t.id),
        });
        const key = `${t.id}:${since.toISOString()}`;
        // stable again says more than "for too long", so only one of the two is sent at a time
        if (streak >= STABLE_AFTER)
          await this.notifications.sendOnce(
            `quarantine-stable:${key}`,
            notice(
              'A quarantined test is stable again',
              `passed ${streak} runs in a row`,
            ),
          );
        else if (days >= QUARANTINE_REMINDER_DAYS)
          await this.notifications.sendOnce(
            `quarantine-old:${key}`,
            notice('A test has been in quarantine for long', `${days} days`),
          );
      }
    } catch (e) {
      this.log.warn(`Quarantine reminders failed — ${String(e)}`);
    }
  }
}
