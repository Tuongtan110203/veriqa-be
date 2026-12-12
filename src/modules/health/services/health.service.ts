import { Injectable, Logger } from '@nestjs/common';
import { Mailer } from '../../mail/mailer';
import { HealthRepository } from '../repositories/health.repository';

export type CheckStatus = 'operational' | 'degraded' | 'down';
export type HealthReport = {
  status: CheckStatus;
  checkedAt: string;
  uptimeS: number;
  version: string;
  checks: {
    api: { status: CheckStatus };
    database: { status: CheckStatus; latencyMs: number | null };
    email: { status: CheckStatus; delivery: 'smtp' | 'log' };
  };
};

const DB_TIMEOUT_MS = 3000;
const DB_SLOW_MS = 500;
/** Signing in to the mail server is remembered this long: /health is public and may be asked often. */
const MAIL_CHECK_MS = 5 * 60_000;

/** System status for the public /status page and uptime monitors. Reveals no hosts, keys or config. */
@Injectable()
export class HealthService {
  private readonly logger = new Logger('Health');
  private mail: { at: number; reachable: Promise<boolean> } | null = null;

  constructor(
    private readonly repo: HealthRepository,
    private readonly mailer: Mailer,
  ) {}

  async report(): Promise<HealthReport> {
    const database = await this.database();
    const email = await this.email();
    return {
      // without mail people can still sign in and work: only the database takes the system down
      status:
        database.status === 'down'
          ? 'down'
          : [database.status, email.status].some((s) => s !== 'operational')
            ? 'degraded'
            : 'operational',
      checkedAt: new Date().toISOString(),
      uptimeS: Math.round(process.uptime()),
      version: process.env.npm_package_version ?? 'dev',
      checks: { api: { status: 'operational' }, database, email },
    };
  }

  private async email(): Promise<HealthReport['checks']['email']> {
    if (!this.mailer.delivers) return { status: 'degraded', delivery: 'log' };
    if (!this.mail || Date.now() - this.mail.at > MAIL_CHECK_MS)
      this.mail = { at: Date.now(), reachable: this.mailer.reachable() };
    return {
      status: (await this.mail.reachable) ? 'operational' : 'down',
      delivery: 'smtp',
    };
  }

  private async database(): Promise<HealthReport['checks']['database']> {
    const start = performance.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.repo.ping(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), DB_TIMEOUT_MS);
        }),
      ]);
      const latencyMs = Math.round(performance.now() - start);
      return {
        status: latencyMs > DB_SLOW_MS ? 'degraded' : 'operational',
        latencyMs,
      };
    } catch (e) {
      this.logger.error(`Database check failed: ${(e as Error).message}`);
      return { status: 'down', latencyMs: null };
    } finally {
      clearTimeout(timer);
    }
  }
}
