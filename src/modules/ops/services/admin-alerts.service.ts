import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { type AuthConfig, authConfig } from '../../../config/auth.config';
import { type OpsConfig, opsConfig } from '../../../config/ops.config';
import { MailTemplates } from '../../mail/mail-templates';
import { Mailer } from '../../mail/mailer';
import { OpsRepository } from '../repositories/ops.repository';
import { OpsSettingsService } from './ops-settings.service';

const CHECK_MS = 5 * 60_000;
const vnd = (n: number) => `${Math.round(n).toLocaleString('vi-VN')} ₫`;

/**
 * Emails the Veriqa admins when something needs them now: a payment, money no order matched, AI spending past the
 * day's limit, a burst of server errors, many failed sign-ins from one address. The same alert is not repeated
 * within a few hours (admin_alerts remembers what was sent). Never throws.
 */
@Injectable()
export class AdminAlertsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AdminAlerts');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly repo: OpsRepository,
    private readonly settings: OpsSettingsService,
    private readonly mailer: Mailer,
    @Inject(authConfig.KEY) private readonly auth: AuthConfig,
    @Inject(opsConfig.KEY) private readonly ops: OpsConfig,
  ) {}

  onModuleInit() {
    if (!this.ops.background) return;
    this.timer = setInterval(() => void this.runChecks(), CHECK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /**
   * Records the alert and emails every admin, unless the same kind + key was sent within `quietHours`.
   * Returns whether it was sent.
   */
  async alert(a: {
    kind: string;
    key?: string;
    title: string;
    body: string;
    path?: string;
    details?: Record<string, unknown>;
    quietHours?: number;
  }) {
    try {
      const key = a.key ?? '';
      if (
        a.quietHours &&
        (await this.repo.alertedWithin(a.kind, key, a.quietHours))
      )
        return false;
      await this.repo.insertAlert({ ...a, key });
      const admins = await this.repo.platformAdmins();
      const url = `${this.auth.adminUrl}${a.path ?? '/admin'}`;
      for (const admin of admins)
        await this.mailer
          .send(
            MailTemplates.adminAlert({
              to: admin.email,
              title: a.title,
              body: a.body,
              url,
              appUrl: this.auth.appUrl,
            }),
          )
          .catch((e: unknown) =>
            this.log.warn(`Alert not emailed to ${admin.email}: ${String(e)}`),
          );
      return true;
    } catch (e) {
      this.log.warn(`Alert "${a.title}" not sent: ${String(e)}`);
      return false;
    }
  }

  /** A customer paid (SePay, or a free order from a 100 % code). */
  async paymentReceived(o: {
    orderCode: number;
    workspaceName: string;
    plan: string;
    cycle: string;
    amountVnd: number;
    coupon?: string | null;
  }) {
    if (!(await this.settings.get()).alerts.payment) return;
    await this.alert({
      kind: 'payment',
      key: String(o.orderCode),
      title: `${o.workspaceName} paid ${vnd(o.amountVnd)}`,
      body: `${o.workspaceName} bought ${o.plan} (${o.cycle}) — order ${o.orderCode}${o.coupon ? `, code ${o.coupon}` : ''}.`,
      path: '/admin/billing',
      details: o,
    });
  }

  /** Money came in that no order matched: someone paid and nothing started. */
  async unmatchedPayment(o: {
    reason: string;
    amountVnd: number;
    content: string;
    orderCode?: number;
  }) {
    if (!(await this.settings.get()).alerts.unmatchedPayment) return;
    await this.alert({
      kind: 'unmatched_payment',
      key: `${o.orderCode ?? ''}:${o.amountVnd}:${o.content.slice(0, 60)}`,
      title: `A payment of ${vnd(o.amountVnd)} matched no order`,
      body: `${o.reason}\nTransfer text: "${o.content.slice(0, 200)}". Check the bank and mark the order paid by hand if it is one.`,
      path: '/admin/billing?status=pending',
      details: o,
      quietHours: 24,
    });
  }

  /** The checks that look back over time; every five minutes in the background (tests call it). */
  async runChecks() {
    try {
      const s = (await this.settings.get()).alerts;
      if (s.errors.enabled) {
        const errors = await this.repo.serverErrorsSince(10);
        if (errors.n >= s.errors.perTenMinutes)
          await this.alert({
            kind: 'errors',
            title: `${errors.n} server errors in 10 minutes`,
            body: `Customers are getting "Something went wrong". Latest: ${errors.last ?? '—'}`,
            path: '/admin/errors',
            details: errors,
            quietHours: 1,
          });
      }
      if (s.signIns.enabled) {
        for (const ip of await this.repo.failedSignInsByIp(
          15,
          s.signIns.failedPerIp,
        ))
          await this.alert({
            kind: 'sign_ins',
            key: ip.ip,
            title: `${ip.n} failed sign-ins from ${ip.ip}`,
            body: `Within 15 minutes, for ${ip.emails.filter(Boolean).join(', ') || 'unknown accounts'}. Someone may be guessing passwords; lock the account if it keeps on.`,
            path: '/admin/activity',
            details: ip,
            quietHours: 3,
          });
      }
      if (s.aiCost.enabled) {
        const cost = await this.repo.aiCostToday(this.ops.timeZone);
        if (cost.usd >= s.aiCost.usdPerDay)
          await this.alert({
            kind: 'ai_cost',
            key: new Date().toLocaleDateString('en-CA', {
              timeZone: this.ops.timeZone,
            }),
            title: `AI spending today is $${cost.usd.toFixed(2)}`,
            body: `${cost.jobs} AI calls today, past your limit of $${s.aiCost.usdPerDay}. See which workspaces use it in AI usage.`,
            path: '/admin/ai',
            details: cost,
            quietHours: 20,
          });
      }
    } catch (e) {
      this.log.warn(`Alert checks failed: ${String(e)}`);
    }
  }

  /** Keeps a line in "Recently sent" without emailing the admins (the message went elsewhere). */
  async record(a: {
    kind: string;
    key?: string;
    title: string;
    body: string;
    details?: Record<string, unknown>;
  }) {
    await this.repo
      .insertAlert({ ...a, key: a.key ?? '' })
      .catch((e: unknown) => this.log.warn(`Not recorded: ${String(e)}`));
  }

  recent(limit = 20) {
    return this.repo.recentAlerts(limit);
  }
}
