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

const TICK_MS = 10 * 60_000;
const STATE_KEY = 'digest_state';
const num = (n: number) => n.toLocaleString('en-US');
const vnd = (n: number) => `${Math.round(n).toLocaleString('vi-VN')} ₫`;

export type DigestNumbers = Awaited<ReturnType<OpsRepository['digest']>>;

/**
 * Once a day, at the hour the admin chose (in OPS_TIME_ZONE), emails every Veriqa admin what happened in the last
 * 24 hours: people, money, AI, support, errors, and what needs a look. Checked every ten minutes; the day it was
 * last sent is saved, so a restart does not send it twice.
 */
@Injectable()
export class AdminDigestService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AdminDigest');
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
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private today() {
    const now = new Date();
    return {
      date: now.toLocaleDateString('en-CA', { timeZone: this.ops.timeZone }),
      hour: Number(
        now.toLocaleString('en-US', {
          timeZone: this.ops.timeZone,
          hour: 'numeric',
          hourCycle: 'h23',
        }),
      ),
    };
  }

  /** Sends today's digest when it is time and it was not sent yet. */
  async tick() {
    try {
      const s = await this.settings.get();
      if (!s.digest.enabled) return false;
      const { date, hour } = this.today();
      if (hour < s.digest.hour) return false;
      const state = await this.repo.setting<{ lastSentOn?: string }>(STATE_KEY);
      if (state?.lastSentOn === date) return false;
      // saved first: two servers (or a slow mail server) never send it twice
      await this.repo.saveSetting(STATE_KEY, { lastSentOn: date }, null);
      await this.send();
      return true;
    } catch (e) {
      this.log.warn(`Digest not sent: ${String(e)}`);
      return false;
    }
  }

  /** The numbers and the notes the digest is made of (also shown in the admin site as a preview). */
  async compose() {
    const d = await this.repo.digest();
    const notes: string[] = [];
    if (d.supportWaiting)
      notes.push(
        `${d.supportWaiting} customer${d.supportWaiting > 1 ? 's are' : ' is'} waiting for an answer in the support inbox.`,
      );
    if (d.pendingOrders)
      notes.push(
        `${d.pendingOrders} order${d.pendingOrders > 1 ? 's' : ''} not paid yet — check the bank if a customer says they paid.`,
      );
    if (d.serverErrors)
      notes.push(
        `${d.serverErrors} server error${d.serverErrors > 1 ? 's' : ''} — see System errors.`,
      );
    if (d.mailErrors)
      notes.push(
        `${d.mailErrors} email${d.mailErrors > 1 ? 's' : ''} could not be sent — customers may not get codes.`,
      );
    if (d.webhookErrors)
      notes.push(
        `${d.webhookErrors} webhook call${d.webhookErrors > 1 ? 's were' : ' was'} refused (SePay or GitHub).`,
      );
    for (const w of d.expiring)
      notes.push(
        `${w.name}'s ${w.plan} plan ends on ${new Date(w.expiresAt).toLocaleDateString('en-GB', { timeZone: this.ops.timeZone })}.`,
      );
    const headline =
      d.paidOrders > 0
        ? `${num(d.newUsers)} new ${d.newUsers === 1 ? 'person' : 'people'}, ${num(d.paidOrders)} payment${d.paidOrders > 1 ? 's' : ''} (${vnd(d.revenueVnd)}) and ${num(d.activeUsers)} active user${d.activeUsers === 1 ? '' : 's'} in the last 24 hours.`
        : `${num(d.newUsers)} new ${d.newUsers === 1 ? 'person' : 'people'} and ${num(d.activeUsers)} active user${d.activeUsers === 1 ? '' : 's'} in the last 24 hours.`;
    return {
      date: this.today().date,
      headline,
      numbers: d,
      sections: [
        {
          title: 'People',
          items: [
            { label: 'New sign-ups', value: num(d.newUsers) },
            { label: 'Active today', value: num(d.activeUsers) },
            { label: 'New workspaces', value: num(d.newWorkspaces) },
            { label: 'All users', value: num(d.users) },
          ],
        },
        {
          title: 'Money',
          items: [
            { label: 'Payments', value: num(d.paidOrders) },
            { label: 'Revenue', value: vnd(d.revenueVnd) },
            {
              label: 'Orders not paid',
              value: num(d.pendingOrders),
              flag: d.pendingOrders > 0,
            },
            { label: 'Plans ending in 7 days', value: num(d.expiring.length) },
          ],
        },
        {
          title: 'AI & support',
          items: [
            { label: 'AI calls', value: num(d.aiJobs) },
            { label: 'AI cost', value: `$${d.aiCostUsd.toFixed(2)}` },
            {
              label: 'AI calls failed',
              value: num(d.aiFailed),
              flag: d.aiFailed > 0,
            },
            {
              label: 'Waiting for support',
              value: num(d.supportWaiting),
              flag: d.supportWaiting > 0,
            },
          ],
        },
        {
          title: 'Health',
          items: [
            {
              label: 'Server errors',
              value: num(d.serverErrors),
              flag: d.serverErrors > 0,
            },
            {
              label: 'Emails not sent',
              value: num(d.mailErrors),
              flag: d.mailErrors > 0,
            },
            {
              label: 'Webhooks refused',
              value: num(d.webhookErrors),
              flag: d.webhookErrors > 0,
            },
            {
              label: 'Failed sign-ins',
              value: num(d.failedSignIns),
              flag: d.failedSignIns >= 50,
            },
          ],
        },
      ],
      notes,
    };
  }

  /** Emails the digest now: to one admin (a test from the admin site) or to all of them. */
  async send(onlyTo?: string) {
    const digest = await this.compose();
    const admins = onlyTo
      ? [{ email: onlyTo }]
      : await this.repo.platformAdmins();
    let sent = 0;
    for (const a of admins) {
      try {
        await this.mailer.send(
          MailTemplates.adminDigest({
            to: a.email,
            date: digest.date,
            headline: digest.headline,
            sections: digest.sections,
            notes: digest.notes,
            url: `${this.auth.adminUrl}/admin`,
            appUrl: this.auth.appUrl,
          }),
        );
        sent++;
      } catch (e) {
        this.log.warn(`Digest not emailed to ${a.email}: ${String(e)}`);
      }
    }
    if (!onlyTo)
      await this.repo.insertAlert({
        kind: 'digest',
        key: digest.date,
        title: `Daily digest sent to ${sent} admin${sent === 1 ? '' : 's'}`,
        body: digest.headline,
      });
    return { sent, digest };
  }
}
