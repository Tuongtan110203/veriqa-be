import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, isNull, lte, ne, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  aiJobs,
  billingOrders,
  bugAttachments,
  bugs,
  projects,
  requirements,
  resultAttachments,
  testCases,
  testResults,
  workspaceMembers,
  workspaces,
} from '../../../db/schema';
import { aiTurnWeight, type WorkspacePlanId } from '../plans';

@Injectable()
export class BillingRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async workspacePlan(
    workspaceId: string,
    db: Executor = this.db,
  ): Promise<WorkspacePlanId | undefined> {
    const [row] = await db
      .select({ plan: workspaces.plan })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    return row?.plan;
  }

  async memberCounts(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        editors: sql<number>`count(*) filter (where ${workspaceMembers.role} in ('owner', 'admin', 'member'))::int`,
        viewers: sql<number>`count(*) filter (where ${workspaceMembers.role} = 'viewer')::int`,
      })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId));
    return row ?? { editors: 0, viewers: 0 };
  }

  async projectCounts(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        active: sql<number>`count(*) filter (where ${projects.archivedAt} is null)::int`,
        archived: sql<number>`count(*) filter (where ${projects.archivedAt} is not null)::int`,
      })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    return row ?? { active: 0, archived: 0 };
  }

  async testCaseCount(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(testCases)
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          sql`${testCases.deletedAt} is null`,
        ),
      );
    return row?.count ?? 0;
  }

  async monthAiUsage(workspaceId: string, db: Executor = this.db) {
    const rows = await db
      .select({
        kind: aiJobs.kind,
        jobs: sql<number>`count(*)::int`,
        costUsd: sql<string>`coalesce(sum(${aiJobs.costUsd}), 0)`,
      })
      .from(aiJobs)
      .where(
        and(
          eq(aiJobs.workspaceId, workspaceId),
          gte(aiJobs.createdAt, sql`date_trunc('month', now())`),
        ),
      )
      .groupBy(aiJobs.kind);

    let jobsThisMonth = 0;
    let usedUsd = 0;
    let turnsUsed = 0;
    for (const r of rows) {
      jobsThisMonth += r.jobs;
      usedUsd += Number(r.costUsd);
      turnsUsed += r.jobs * aiTurnWeight(r.kind);
    }
    return {
      jobsThisMonth,
      usedUsd: Math.round(usedUsd * 10_000) / 10_000,
      turnsUsed: Math.round(turnsUsed * 10) / 10,
    };
  }

  async storageUsage(workspaceId: string, db: Executor = this.db) {
    const [req, resAtt, bugAtt] = await Promise.all([
      db
        .select({
          bytes: sql<string>`coalesce(sum(${requirements.fileSizeBytes}), 0)`,
          files: sql<number>`count(${requirements.fileSizeBytes})::int`,
        })
        .from(requirements)
        .innerJoin(projects, eq(projects.id, requirements.projectId))
        .where(eq(projects.workspaceId, workspaceId)),
      db
        .select({
          bytes: sql<string>`coalesce(sum(${resultAttachments.sizeBytes}), 0)`,
          files: sql<number>`count(*)::int`,
        })
        .from(resultAttachments)
        .innerJoin(testResults, eq(testResults.id, resultAttachments.resultId))
        .innerJoin(projects, eq(projects.id, testResults.projectId))
        .where(eq(projects.workspaceId, workspaceId)),
      db
        .select({
          bytes: sql<string>`coalesce(sum(${bugAttachments.sizeBytes}), 0)`,
          files: sql<number>`count(*)::int`,
        })
        .from(bugAttachments)
        .innerJoin(bugs, eq(bugs.id, bugAttachments.bugId))
        .innerJoin(projects, eq(projects.id, bugs.projectId))
        .where(eq(projects.workspaceId, workspaceId)),
    ]);

    const usedBytes =
      Number(req[0]?.bytes ?? 0) +
      Number(resAtt[0]?.bytes ?? 0) +
      Number(bugAtt[0]?.bytes ?? 0);
    const fileCount =
      (req[0]?.files ?? 0) + (resAtt[0]?.files ?? 0) + (bugAtt[0]?.files ?? 0);
    return { usedBytes, fileCount };
  }

  /** The workspace a project belongs to (plan checks for jobs that only know the project). */
  async workspaceOfProject(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ workspaceId: projects.workspaceId })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    return row?.workspaceId ?? null;
  }

  /** Paid or trial plans whose end falls between the two moments (suspended workspaces left out). */
  plansEndingBetween(from: string, to: string, db: Executor = this.db) {
    return db
      .select({
        id: workspaces.id,
        plan: workspaces.plan,
        planCycle: workspaces.planCycle,
        planExpiresAt: workspaces.planExpiresAt,
      })
      .from(workspaces)
      .where(
        and(
          ne(workspaces.plan, 'free'),
          gte(workspaces.planExpiresAt, from),
          lte(workspaces.planExpiresAt, to),
          isNull(workspaces.suspendedAt),
        ),
      );
  }

  async workspaceBillingState(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        plan: workspaces.plan,
        planCycle: workspaces.planCycle,
        planExpiresAt: workspaces.planExpiresAt,
        limitOverrides: workspaces.limitOverrides,
        name: workspaces.name,
      })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    return row;
  }

  async createOrder(
    data: {
      workspaceId: string;
      createdBy: string;
      orderCode: number;
      plan: 'team' | 'business';
      cycle: 'monthly' | 'annual';
      editorsBilled: number;
      amountVnd: number;
      status: string;
      provider?: string;
      paymentLinkId?: string | null;
      checkoutUrl?: string | null;
      qrCode?: string | null;
      couponId?: string | null;
      discountVnd?: number;
    },
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(billingOrders)
      .values({
        workspaceId: data.workspaceId,
        createdBy: data.createdBy,
        orderCode: data.orderCode,
        plan: data.plan,
        cycle: data.cycle,
        editorsBilled: data.editorsBilled,
        amountVnd: data.amountVnd,
        status: data.status,
        provider: data.provider ?? 'sepay',
        paymentLinkId: data.paymentLinkId ?? null,
        checkoutUrl: data.checkoutUrl ?? null,
        qrCode: data.qrCode ?? null,
        couponId: data.couponId ?? null,
        discountVnd: data.discountVnd ?? 0,
      })
      .returning();
    return row;
  }

  async findOrder(
    workspaceId: string,
    orderCode: number,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select()
      .from(billingOrders)
      .where(
        and(
          eq(billingOrders.workspaceId, workspaceId),
          eq(billingOrders.orderCode, orderCode),
        ),
      )
      .limit(1);
    return row;
  }

  async findOrderByCode(orderCode: number, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(billingOrders)
      .where(eq(billingOrders.orderCode, orderCode))
      .limit(1);
    return row;
  }

  listOrders(workspaceId: string, limit = 10, db: Executor = this.db) {
    return db
      .select({
        id: billingOrders.id,
        orderCode: billingOrders.orderCode,
        plan: billingOrders.plan,
        cycle: billingOrders.cycle,
        editorsBilled: billingOrders.editorsBilled,
        amountVnd: billingOrders.amountVnd,
        status: billingOrders.status,
        provider: billingOrders.provider,
        checkoutUrl: billingOrders.checkoutUrl,
        qrCode: billingOrders.qrCode,
        paidAt: billingOrders.paidAt,
        createdAt: billingOrders.createdAt,
      })
      .from(billingOrders)
      .where(eq(billingOrders.workspaceId, workspaceId))
      .orderBy(desc(billingOrders.createdAt))
      .limit(limit);
  }

  async cancelPendingOrder(
    workspaceId: string,
    orderCode: number,
    db: Executor = this.db,
  ) {
    const [updated] = await db
      .update(billingOrders)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(billingOrders.workspaceId, workspaceId),
          eq(billingOrders.orderCode, orderCode),
          eq(billingOrders.status, 'pending'),
        ),
      )
      .returning();
    return updated;
  }

  async markOrderPaidAndActivatePlan(
    orderCode: number,
    expiresAt: string,
    rawWebhook: unknown,
    db: Executor,
  ) {
    const [updated] = await db
      .update(billingOrders)
      .set({
        status: 'paid',
        paidAt: new Date().toISOString(),
        rawWebhook: rawWebhook ?? null,
      })
      .where(
        and(
          eq(billingOrders.orderCode, orderCode),
          sql`${billingOrders.status} != 'paid'`,
        ),
      )
      .returning();
    if (!updated) return null;

    await db
      .update(workspaces)
      .set({
        plan: updated.plan as WorkspacePlanId,
        planCycle: updated.cycle,
        planExpiresAt: expiresAt,
      })
      .where(eq(workspaces.id, updated.workspaceId));

    return updated;
  }

  async activateTrial(
    workspaceId: string,
    expiresAt: string,
    db: Executor = this.db,
  ) {
    const [updated] = await db
      .update(workspaces)
      .set({
        plan: 'business',
        planCycle: 'trial',
        planExpiresAt: expiresAt,
      })
      .where(
        and(
          eq(workspaces.id, workspaceId),
          eq(workspaces.plan, 'free'),
          sql`${workspaces.planCycle} is null`,
        ),
      )
      .returning({ id: workspaces.id });
    return Boolean(updated);
  }
}
