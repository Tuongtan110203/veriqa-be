import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { type OpsConfig, opsConfig } from '../../../config/ops.config';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { WORKSPACE_PLANS, type WorkspacePlanId } from '../plans';
import { BillingRepository } from '../repositories/billing.repository';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** How long before the end owners and admins are told. */
export const ENDING_NOTICE_DAYS = 3;
/** An end older than this is not announced any more (e.g. the first check after a long outage). */
const ENDED_NOTICE_DAYS = 7;

/**
 * Tells a workspace's owners and admins, once, that its plan (or trial) ends in a few days and when it has ended.
 * Plans are not renewed automatically (paid by bank transfer), so without this nobody would know in time.
 * Checks every hour; under Jest the timer is off and tests call `runChecks()`.
 */
@Injectable()
export class PlanRemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('PlanReminders');
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly billing: BillingRepository,
    private readonly notifications: NotificationsService,
    @Inject(opsConfig.KEY) private readonly ops: OpsConfig,
  ) {}

  onModuleInit() {
    if (!this.ops.background) return;
    const first = setTimeout(() => void this.runChecks(), 60_000);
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
      const at = now.getTime();
      const iso = (ms: number) => new Date(ms).toISOString();
      const ending = await this.billing.plansEndingBetween(
        iso(at),
        iso(at + ENDING_NOTICE_DAYS * DAY),
      );
      for (const w of ending) await this.tell(w, 'ending');
      const ended = await this.billing.plansEndingBetween(
        iso(at - ENDED_NOTICE_DAYS * DAY),
        iso(at),
      );
      for (const w of ended) await this.tell(w, 'ended');
    } catch (e) {
      this.log.warn(`Plan reminders failed — ${String(e)}`);
    }
  }

  private tell(
    w: {
      id: string;
      plan: string;
      planCycle: string | null;
      planExpiresAt: string | null;
    },
    when: 'ending' | 'ended',
  ) {
    if (!w.planExpiresAt) return;
    const trial = w.planCycle === 'trial';
    const name =
      WORKSPACE_PLANS[w.plan as WorkspacePlanId]?.name ?? String(w.plan);
    const date = new Date(w.planExpiresAt).toISOString().slice(0, 10);
    const title =
      when === 'ending'
        ? trial
          ? 'Your trial ends soon'
          : 'Your plan ends soon'
        : trial
          ? 'Your trial has ended'
          : 'Your plan has ended';
    return this.notifications.sendOnce(
      `plan-${when}:${new Date(w.planExpiresAt).toISOString()}`,
      {
        workspaceId: w.id,
        roles: ['owner', 'admin'],
        kind: when === 'ended' ? 'fail' : 'info',
        event: 'billing',
        title,
        body:
          when === 'ending'
            ? `${name}${trial ? ' trial' : ''} · ends ${date}`
            : `${name}${trial ? ' trial' : ''} ended ${date} · now on Free`,
        href: '/settings?tab=billing',
      },
    );
  }
}
