import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../../common/auth.decorators';
import type { CreateAnnouncementDto } from '../../announcements/dto/announcement.dto';
import { AnnouncementsService } from '../../announcements/services/announcements.service';
import type { OpsSettings } from '../../ops/ops-settings';
import { AdminAlertsService } from '../../ops/services/admin-alerts.service';
import { AdminDigestService } from '../../ops/services/admin-digest.service';
import { OpsSettingsService } from '../../ops/services/ops-settings.service';
import { SystemEventsService } from '../../ops/services/system-events.service';
import { CouponsService } from '../../workspaces/services/coupons.service';
import type { CreateCouponDto } from '../dto/admin-ops.dto';
import { AdminRepository } from '../repositories/admin.repository';

type Page = { page: number; pageSize: number };

/** Running Veriqa from the admin site: alerts and digest, system errors, discount codes, announcements. */
@Injectable()
export class AdminOpsService {
  constructor(
    private readonly repo: AdminRepository,
    private readonly settings: OpsSettingsService,
    private readonly alerts: AdminAlertsService,
    private readonly digest: AdminDigestService,
    private readonly events: SystemEventsService,
    private readonly coupons: CouponsService,
    private readonly announcements: AnnouncementsService,
  ) {}

  private log(
    admin: AuthUser,
    action: string,
    targetType: string,
    target: { id: string | null; label: string | null },
    details?: Record<string, unknown>,
  ) {
    return this.repo.logAction({
      adminId: admin.id,
      action,
      targetType,
      targetId: target.id,
      targetLabel: target.label,
      details,
    });
  }

  // ── alerts & digest ──

  async opsOverview() {
    const [settings, recent] = await Promise.all([
      this.settings.get(),
      this.alerts.recent(30),
    ]);
    return { settings, recent };
  }

  async saveSettings(admin: AuthUser, next: OpsSettings) {
    const saved = await this.settings.save(next, admin.id);
    await this.log(
      admin,
      'ops.settings',
      'platform',
      { id: null, label: 'Alerts & digest' },
      { ...saved },
    );
    return saved;
  }

  previewDigest() {
    return this.digest.compose();
  }

  async sendDigest(admin: AuthUser, everyone: boolean) {
    const r = await this.digest.send(everyone ? undefined : admin.email);
    await this.log(admin, 'ops.digest_sent', 'platform', {
      id: null,
      label: everyone ? 'all admins' : admin.email,
    });
    return { sent: r.sent };
  }

  async runChecks() {
    await this.alerts.runChecks();
    return this.alerts.recent(30);
  }

  // ── system errors ──

  eventList(f: { kind: string; q: string; days: number }, p: Page) {
    return this.events.list(f, p);
  }

  eventSummary() {
    return this.events.summary();
  }

  // ── discount codes ──

  couponList(q: string, p: Page) {
    return this.coupons.list(q, p);
  }

  async createCoupon(admin: AuthUser, dto: CreateCouponDto) {
    const c = await this.coupons.create(admin.id, dto);
    await this.log(
      admin,
      'coupon.create',
      'coupon',
      { id: c.id, label: c.code },
      { ...dto },
    );
    return c;
  }

  async setCouponActive(admin: AuthUser, id: string, active: boolean) {
    const c = await this.coupons.setActive(id, active);
    await this.log(
      admin,
      active ? 'coupon.enable' : 'coupon.disable',
      'coupon',
      { id, label: c.code },
    );
    return c;
  }

  // ── announcements ──

  announcementList(p: Page) {
    return this.announcements.list(p);
  }

  async createAnnouncement(admin: AuthUser, dto: CreateAnnouncementDto) {
    const a = await this.announcements.create(admin.id, dto);
    await this.log(
      admin,
      'announcement.create',
      'announcement',
      { id: a.id, label: a.title },
      { ...dto },
    );
    return a;
  }

  async endAnnouncement(admin: AuthUser, id: string) {
    const a = await this.announcements.end(id);
    await this.log(admin, 'announcement.end', 'announcement', {
      id,
      label: a.title,
    });
    return a;
  }

  async removeAnnouncement(admin: AuthUser, id: string) {
    await this.announcements.remove(id);
    await this.log(admin, 'announcement.delete', 'announcement', {
      id,
      label: null,
    });
  }
}
