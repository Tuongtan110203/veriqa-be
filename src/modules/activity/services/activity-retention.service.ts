import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { SystemEventsService } from '../../ops/services/system-events.service';
import { ActivityRepository } from '../repositories/activity.repository';

const DAY_MS = 24 * 60 * 60_000;

export type RetentionReport = {
  /** days the activity log is kept; 0 = forever */
  days: number;
  lastRunAt: string | null;
  deletedLines: number;
  deletedSessions: number;
};

/**
 * Keeps the activity log from growing for ever: once a day, lines older than ACTIVITY_RETENTION_DAYS go, and so do
 * expired sessions. The admins' own log (admin_actions) is kept.
 */
@Injectable()
export class ActivityRetentionService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly log = new Logger('ActivityRetention');
  private timer: NodeJS.Timeout | null = null;
  private last: RetentionReport;

  constructor(
    private readonly repo: ActivityRepository,
    private readonly events: SystemEventsService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {
    this.last = {
      days: cfg.activityRetentionDays,
      lastRunAt: null,
      deletedLines: 0,
      deletedSessions: 0,
    };
  }

  onApplicationBootstrap() {
    // a minute after start (not during it), then daily
    const first = setTimeout(() => void this.run(), 60_000);
    first.unref?.();
    this.timer = setInterval(() => void this.run(), DAY_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  report(): RetentionReport {
    return this.last;
  }

  async run(): Promise<RetentionReport> {
    try {
      const days = this.cfg.activityRetentionDays;
      const deletedLines = days > 0 ? await this.repo.pruneLines(days) : 0;
      const deletedSessions = await this.repo.pruneSessions();
      // server errors and failed mails are kept 30 days
      await this.events.prune().catch(() => 0);
      this.last = {
        days,
        lastRunAt: new Date().toISOString(),
        deletedLines,
        deletedSessions,
      };
      if (deletedLines || deletedSessions)
        this.log.log(
          `Removed ${deletedLines} log lines older than ${days} days and ${deletedSessions} expired sessions`,
        );
    } catch (e) {
      this.log.warn(`Clean-up failed: ${String(e)}`);
    }
    return this.last;
  }
}
