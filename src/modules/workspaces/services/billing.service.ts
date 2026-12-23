import { Inject, Injectable } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { randomInt, timingSafeEqual } from 'node:crypto';
import { AppException } from '../../../common/app.exception';
import { aiConfig } from '../../../config/ai.config';
import { sepayConfig, type SepayConfig } from '../../../config/sepay.config';
import { UnitOfWork } from '../../../db/database.module';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { CreateCheckoutDto } from '../dto/billing.dto';
import { AdminAlertsService } from '../../ops/services/admin-alerts.service';
import {
  type LimitOverrides,
  PLAN_ORDER,
  WORKSPACE_PLANS,
  withOverrides,
} from '../plans';
import { BillingRepository } from '../repositories/billing.repository';
import {
  type CouponRow,
  CouponsRepository,
} from '../repositories/coupons.repository';
import type { Membership } from '../roles';
import {
  buildVietQrImageUrl,
  SepayClient,
  type SepayWebhookPayload,
} from '../sepay-client';
import { WorkspaceErrors } from '../workspaces.errors';

/** Live workspace plan details, resource usage, and SePay VietQR checkout. */
@Injectable()
export class BillingService {
  constructor(
    private readonly billing: BillingRepository,
    private readonly coupons: CouponsRepository,
    private readonly alerts: AdminAlertsService,
    private readonly sepay: SepayClient,
    private readonly uow: UnitOfWork,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    @Inject(aiConfig.KEY) private readonly ai: ConfigType<typeof aiConfig>,
    @Inject(sepayConfig.KEY) private readonly sepayCfg: SepayConfig,
  ) {}

  private isSepayConfigured(): boolean {
    return Boolean(
      this.sepayCfg.bankAccount &&
      (this.sepayCfg.webhookApiKey || this.sepayCfg.apiToken),
    );
  }

  async overview(m: Membership) {
    const state = await this.billing.workspaceBillingState(m.workspaceId);
    if (!state) throw WorkspaceErrors.notFound();

    const [members, projects, testCases, aiUsage, storage, orders] =
      await Promise.all([
        this.billing.memberCounts(m.workspaceId),
        this.billing.projectCounts(m.workspaceId),
        this.billing.testCaseCount(m.workspaceId),
        this.billing.monthAiUsage(m.workspaceId),
        this.billing.storageUsage(m.workspaceId),
        this.billing.listOrders(m.workspaceId, 10),
      ]);

    const current = WORKSPACE_PLANS[state.plan];
    const expired =
      state.plan !== 'free' &&
      state.planExpiresAt &&
      new Date(state.planExpiresAt).getTime() < Date.now();
    const effectivePlanId = expired ? 'free' : state.plan;
    const effectivePlan = withOverrides(
      WORKSPACE_PLANS[effectivePlanId],
      state.limitOverrides as LimitOverrides,
    );
    const turnsLimit =
      effectivePlan.limits.aiTurnsPerMonth === null
        ? null
        : effectivePlan.limits.aiTurnsPerEditor
          ? effectivePlan.limits.aiTurnsPerMonth * Math.max(1, members.editors)
          : effectivePlan.limits.aiTurnsPerMonth;
    void current;

    const billingAvailable = this.isSepayConfigured();
    return {
      plan: effectivePlanId,
      planCycle: expired ? null : state.planCycle,
      planExpiresAt: expired ? null : state.planExpiresAt,
      trialAvailable: state.plan === 'free' && state.planCycle === null,
      billingAvailable,
      sandboxAvailable: !billingAvailable && this.sepayCfg.allowSandbox,
      bank: billingAvailable
        ? {
            bankCode: this.sepayCfg.bankCode,
            bankAccount: this.sepayCfg.bankAccount,
            accountName: this.sepayCfg.accountName,
          }
        : null,
      plans: PLAN_ORDER.map((id) => WORKSPACE_PLANS[id]),
      /** This workspace's limits: the plan's, or what a Veriqa admin set for it. */
      limits: effectivePlan.limits,
      usage: {
        editors: members.editors,
        viewers: members.viewers,
        projects: projects.active,
        archivedProjects: projects.archived,
        testCases,
        ai: {
          ...aiUsage,
          turnsLimit,
          budgetUsd: this.ai.monthlyBudgetUsd,
        },
        storage,
      },
      orders,
    };
  }

  async checkout(m: Membership, dto: CreateCheckoutDto) {
    const planDef = WORKSPACE_PLANS[dto.plan];
    const configured = this.isSepayConfigured();
    if (!configured && !this.sepayCfg.allowSandbox) {
      throw new AppException(
        503,
        'BILLING_NOT_CONFIGURED',
        'SePay billing is not configured on this server.',
      );
    }

    const members = await this.billing.memberCounts(m.workspaceId);
    // Flat price per workspace; the editor count is kept on the order for the record only.
    const editorsBilled = members.editors;
    const priceVnd =
      dto.cycle === 'annual'
        ? (planDef.monthlyPriceVnd ?? 0) * 10
        : (planDef.monthlyPriceVnd ?? 0);
    const coupon = dto.coupon
      ? await this.validCoupon(dto.coupon, dto.plan, dto.cycle)
      : null;
    const discountVnd = coupon ? this.discountOf(coupon, priceVnd) : 0;
    const amountVnd = priceVnd - discountVnd;

    const orderCode = Number(
      `${String(Date.now()).slice(-8)}${randomInt(100, 999)}`,
    );
    const transferContent = `VQ${orderCode}`;

    const qrCode = configured
      ? buildVietQrImageUrl({
          bankCode: this.sepayCfg.bankCode,
          bankAccount: this.sepayCfg.bankAccount,
          accountName: this.sepayCfg.accountName,
          amountVnd,
          transferContent,
        })
      : `SANDBOX:SEPAY:${orderCode}:${amountVnd}`;

    const order = await this.billing.createOrder({
      workspaceId: m.workspaceId,
      createdBy: m.userId,
      orderCode,
      plan: dto.plan,
      cycle: dto.cycle,
      editorsBilled,
      amountVnd,
      status: 'pending',
      provider: amountVnd === 0 ? 'coupon' : 'sepay',
      paymentLinkId: transferContent,
      checkoutUrl: null,
      qrCode: amountVnd === 0 ? null : qrCode,
      couponId: coupon?.id ?? null,
      discountVnd,
    });
    // nothing to pay (a 100 % code): the plan starts at once
    if (amountVnd === 0)
      return this.activatePaidOrder(orderCode, { coupon: coupon?.code });
    return order;
  }

  /** What a discount code takes off a plan, before checkout (the code is checked, not used). */
  async previewCoupon(
    code: string,
    plan: 'team' | 'business',
    cycle: 'monthly' | 'annual',
  ) {
    const planDef = WORKSPACE_PLANS[plan];
    const priceVnd =
      cycle === 'annual'
        ? (planDef.monthlyPriceVnd ?? 0) * 10
        : (planDef.monthlyPriceVnd ?? 0);
    const coupon = await this.validCoupon(code, plan, cycle);
    const discountVnd = this.discountOf(coupon, priceVnd);
    return {
      code: coupon.code,
      percentOff: coupon.percentOff,
      amountOffVnd: coupon.amountOffVnd,
      priceVnd,
      discountVnd,
      amountVnd: priceVnd - discountVnd,
    };
  }

  private async validCoupon(
    code: string,
    plan: string,
    cycle: string,
  ): Promise<CouponRow> {
    const c = await this.coupons.byCode(code);
    const refuse = (message: string) =>
      new AppException(422, 'COUPON_INVALID', message, { field: 'coupon' });
    if (!c || !c.active) throw refuse('This discount code does not exist.');
    if (c.expiresAt && new Date(c.expiresAt).getTime() < Date.now())
      throw refuse('This discount code has expired.');
    if (c.maxRedemptions !== null && c.redemptions >= c.maxRedemptions)
      throw refuse('This discount code has been used up.');
    if (c.plans?.length && !c.plans.includes(plan))
      throw refuse(
        `This code is not for the ${WORKSPACE_PLANS[plan as 'team']?.name ?? plan} plan.`,
      );
    if (c.cycles?.length && !c.cycles.includes(cycle))
      throw refuse(`This code is only for ${c.cycles.join(' or ')} billing.`);
    return c;
  }

  private discountOf(c: CouponRow, priceVnd: number) {
    const off = c.percentOff
      ? Math.round((priceVnd * c.percentOff) / 100)
      : (c.amountOffVnd ?? 0);
    return Math.min(priceVnd, Math.max(0, off));
  }

  async startTrial(m: Membership) {
    const state = await this.billing.workspaceBillingState(m.workspaceId);
    if (!state) throw WorkspaceErrors.notFound();
    if (state.plan !== 'free' || state.planCycle !== null) {
      throw new AppException(
        409,
        'TRIAL_ALREADY_USED',
        'This workspace has already used its 14-day Business trial.',
      );
    }
    const expires = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const activated = await this.billing.activateTrial(
      m.workspaceId,
      expires.toISOString(),
    );
    if (!activated) {
      throw new AppException(
        409,
        'TRIAL_ALREADY_USED',
        'This workspace has already used its 14-day Business trial.',
      );
    }
    await this.notifications.send({
      workspaceId: m.workspaceId,
      roles: ['owner', 'admin'],
      event: 'workspace',
      kind: 'pass',
      title: '14-day Business trial started',
      body: `Business trial active until ${expires.toLocaleDateString('en-US')}`,
      href: '/settings?tab=billing',
    });
    this.realtime.emitToWorkspace(m.workspaceId, 'workspace');
    return this.overview(m);
  }

  async syncOrder(m: Membership, orderCode: number, simulate = false) {
    const order = await this.billing.findOrder(m.workspaceId, orderCode);
    if (!order) {
      throw new AppException(
        404,
        'BILLING_ORDER_NOT_FOUND',
        'Billing order not found.',
      );
    }
    if (order.status === 'paid') return order;

    const configured = this.isSepayConfigured();
    if (simulate) {
      if (configured || !this.sepayCfg.allowSandbox) {
        throw new AppException(
          400,
          'SANDBOX_DISABLED',
          'Sandbox simulation is disabled when live SePay keys are configured.',
        );
      }
      return this.activatePaidOrder(order.orderCode, {
        simulated: true,
        triggeredBy: m.userId,
      });
    }

    if (!configured || !this.sepayCfg.apiToken) return order;
    const match = await this.sepay.findMatchingPayment(
      `VQ${orderCode}`,
      order.amountVnd,
    );
    if (match.matched) {
      return this.activatePaidOrder(orderCode, match.raw ?? match);
    }
    return order;
  }

  async cancelOrder(m: Membership, orderCode: number) {
    const order = await this.billing.findOrder(m.workspaceId, orderCode);
    if (!order) {
      throw new AppException(
        404,
        'BILLING_ORDER_NOT_FOUND',
        'Billing order not found.',
      );
    }
    if (order.status !== 'pending') {
      throw new AppException(
        409,
        'ORDER_NOT_PENDING',
        'Only pending orders can be cancelled.',
      );
    }
    await this.billing.cancelPendingOrder(m.workspaceId, orderCode);
    return this.overview(m);
  }

  async handleSepayWebhook(
    authHeader: string | undefined,
    payload: SepayWebhookPayload,
  ) {
    if (!this.sepayCfg.webhookApiKey) {
      throw new AppException(
        503,
        'BILLING_NOT_CONFIGURED',
        'SePay webhook API key is not configured.',
      );
    }

    const token = authHeader?.replace(/^Apikey\s+/i, '').trim() ?? '';
    const expected = Buffer.from(this.sepayCfg.webhookApiKey, 'utf8');
    const actual = Buffer.from(token, 'utf8');
    if (
      expected.length !== actual.length ||
      !timingSafeEqual(expected, actual)
    ) {
      throw new AppException(
        401,
        'INVALID_WEBHOOK_KEY',
        'Invalid SePay webhook API key.',
      );
    }

    if (payload.transferType && payload.transferType !== 'in') {
      return { success: true, activated: false };
    }

    const text = `${payload.code ?? ''} ${payload.content ?? ''} ${payload.description ?? ''}`;
    const amount = Number(payload.transferAmount ?? 0);
    const unmatched = (reason: string, orderCode?: number) => {
      void this.alerts.unmatchedPayment({
        reason,
        amountVnd: amount,
        content: text.trim(),
        orderCode,
      });
      return { success: true, activated: false };
    };
    const match = /VQ(\d{6,16})/i.exec(text);
    if (!match)
      return unmatched('The transfer text has no Veriqa order code (VQ…).');

    const orderCode = Number(match[1]);
    const existing = await this.billing.findOrderByCode(orderCode);
    if (!existing) return unmatched(`No order ${orderCode} exists.`, orderCode);
    if (existing.status === 'paid') {
      return { success: true, activated: false };
    }

    if (amount < existing.amountVnd) {
      return unmatched(
        `Order ${orderCode} costs ${existing.amountVnd.toLocaleString('vi-VN')} ₫ but less arrived.`,
        orderCode,
      );
    }

    await this.activatePaidOrder(orderCode, payload);
    return { success: true, activated: true };
  }

  /** An order paid outside SePay (bank transfer, cash): an admin of the platform marks it, the plan starts. */
  markPaidByAdmin(orderCode: number, adminId: string) {
    return this.activatePaidOrder(orderCode, { manual: true, by: adminId });
  }

  private async activatePaidOrder(orderCode: number, rawWebhook: unknown) {
    const existing = await this.billing.findOrderByCode(orderCode);
    if (!existing) {
      throw new AppException(
        404,
        'BILLING_ORDER_NOT_FOUND',
        'Billing order not found.',
      );
    }
    const state = await this.billing.workspaceBillingState(
      existing.workspaceId,
    );
    const activeSamePlan =
      state &&
      state.plan === existing.plan &&
      state.planCycle !== 'trial' &&
      state.planExpiresAt &&
      new Date(state.planExpiresAt).getTime() > Date.now();
    const expires = activeSamePlan
      ? new Date(state.planExpiresAt!)
      : new Date();
    if (existing.cycle === 'annual') {
      expires.setFullYear(expires.getFullYear() + 1);
    } else {
      expires.setMonth(expires.getMonth() + 1);
    }

    const activated = await this.uow.run((tx) =>
      this.billing.markOrderPaidAndActivatePlan(
        orderCode,
        expires.toISOString(),
        rawWebhook,
        tx,
      ),
    );
    if (!activated) return existing;
    if (activated.couponId)
      await this.coupons.redeem(activated.couponId).catch(() => undefined);
    const manual =
      typeof rawWebhook === 'object' &&
      rawWebhook !== null &&
      'manual' in rawWebhook;
    if (!manual)
      void this.billing
        .workspaceBillingState(activated.workspaceId)
        .then((ws) =>
          this.alerts.paymentReceived({
            orderCode: activated.orderCode,
            workspaceName: ws?.name ?? '',
            plan: activated.plan,
            cycle: activated.cycle,
            amountVnd: activated.amountVnd,
            coupon:
              typeof rawWebhook === 'object' &&
              rawWebhook &&
              'coupon' in rawWebhook
                ? String((rawWebhook as { coupon?: string }).coupon ?? '')
                : null,
          }),
        )
        .catch(() => undefined);

    const planName =
      WORKSPACE_PLANS[activated.plan as 'team' | 'business']?.name ??
      activated.plan;
    await this.notifications.send({
      workspaceId: activated.workspaceId,
      roles: ['owner', 'admin'],
      event: 'workspace',
      kind: 'pass',
      title: 'Workspace plan upgraded',
      body: `${planName} (${activated.cycle}) · ${activated.amountVnd.toLocaleString('en-US')} VND`,
      href: '/settings?tab=billing',
    });
    this.realtime.emitToWorkspace(activated.workspaceId, 'workspace');
    return activated;
  }
}
