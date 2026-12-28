import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  assistantActions,
  assistantConversations,
  assistantDocChunks,
  assistantMessages,
  failureClusters,
  projectMembers,
  projects,
  requirements,
  requirementTestCases,
  testCases,
  testRuns,
  users,
  workspaces,
} from '../../../db/schema';
import type { AssistantChannel } from '../dto/failure-analysis.dto';

@Injectable()
export class AssistantRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async listConversations(
    workspaceId: string,
    userId: string,
    channel?: AssistantChannel,
    db: Executor = this.db,
  ) {
    return db
      .select({
        id: assistantConversations.id,
        title: assistantConversations.title,
        channel: assistantConversations.channel,
        supportStatus: assistantConversations.supportStatus,
        createdAt: assistantConversations.createdAt,
        updatedAt: assistantConversations.updatedAt,
      })
      .from(assistantConversations)
      .where(
        and(
          eq(assistantConversations.workspaceId, workspaceId),
          eq(assistantConversations.userId, userId),
          channel ? eq(assistantConversations.channel, channel) : undefined,
        ),
      )
      .orderBy(desc(assistantConversations.updatedAt))
      .limit(30);
  }

  async findConversation(
    workspaceId: string,
    userId: string,
    conversationId: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select()
      .from(assistantConversations)
      .where(
        and(
          eq(assistantConversations.id, conversationId),
          eq(assistantConversations.workspaceId, workspaceId),
          eq(assistantConversations.userId, userId),
        ),
      )
      .limit(1);
    return row;
  }

  async createConversation(
    workspaceId: string,
    userId: string,
    title: string,
    channel: AssistantChannel = 'ai',
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(assistantConversations)
      .values({ workspaceId, userId, title, channel })
      .returning();
    return row;
  }

  /** Its messages go with it (ON DELETE CASCADE). The caller must own the conversation already. */
  async deleteConversation(conversationId: string, db: Executor = this.db) {
    await db
      .delete(assistantConversations)
      .where(eq(assistantConversations.id, conversationId));
  }

  async listMessages(conversationId: string, db: Executor = this.db) {
    return db
      .select({
        id: assistantMessages.id,
        role: assistantMessages.role,
        content: assistantMessages.content,
        createdAt: assistantMessages.createdAt,
        feedback: assistantMessages.feedback,
        feedbackReason: assistantMessages.feedbackReason,
        feedbackNote: assistantMessages.feedbackNote,
        /** a Veriqa admin who answered in person (role agent) */
        authorName: users.name,
      })
      .from(assistantMessages)
      .leftJoin(users, eq(users.id, assistantMessages.authorId))
      .where(eq(assistantMessages.conversationId, conversationId))
      .orderBy(asc(assistantMessages.createdAt));
  }

  /** Only an answer in one of the caller's own conversations; false when there is none. */
  async setFeedback(
    workspaceId: string,
    userId: string,
    messageId: string,
    feedback: 1 | -1 | null,
    reason?: string | null,
    note?: string | null,
    db: Executor = this.db,
  ) {
    const isDown = feedback === -1;
    const rows = await db
      .update(assistantMessages)
      .set({
        feedback,
        feedbackReason: isDown ? (reason ?? null) : null,
        feedbackNote: isDown ? note?.trim() || null : null,
      })
      .where(
        and(
          eq(assistantMessages.id, messageId),
          eq(assistantMessages.role, 'assistant'),
          sql`exists (select 1 from assistant_conversations c where c.id = "assistant_messages"."conversation_id" and c.workspace_id = ${workspaceId} and c.user_id = ${userId})`,
        ),
      )
      .returning({ id: assistantMessages.id });
    return rows.length > 0;
  }

  /** Rated answers of everyone in the workspace, newest first, each with the question it answered. */
  async listFeedback(
    workspaceId: string,
    filter: { feedback?: 1 | -1; page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const m = assistantMessages;
    const c = assistantConversations;
    const where = and(
      eq(c.workspaceId, workspaceId),
      filter.feedback ? eq(m.feedback, filter.feedback) : isNotNull(m.feedback),
    );
    const [items, [{ total }], counts] = await Promise.all([
      db
        .select({
          id: m.id,
          rating: sql<
            'up' | 'down'
          >`case when "assistant_messages"."feedback" = 1 then 'up' else 'down' end`,
          question: sql<
            string | null
          >`(select q.content from assistant_messages q where q.conversation_id = "assistant_messages"."conversation_id" and q.role = 'user' and q.created_at <= "assistant_messages"."created_at" order by q.created_at desc limit 1)`,
          answer: m.content,
          reason: m.feedbackReason,
          note: m.feedbackNote,
          askedBy: users.name,
          createdAt: m.createdAt,
        })
        .from(m)
        .innerJoin(c, eq(c.id, m.conversationId))
        .innerJoin(users, eq(users.id, c.userId))
        .where(where)
        .orderBy(desc(m.createdAt), desc(m.id))
        .limit(filter.pageSize)
        .offset((filter.page - 1) * filter.pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(m)
        .innerJoin(c, eq(c.id, m.conversationId))
        .where(where),
      db
        .select({
          up: sql<number>`count(*) filter (where "assistant_messages"."feedback" = 1)::int`,
          down: sql<number>`count(*) filter (where "assistant_messages"."feedback" = -1)::int`,
        })
        .from(m)
        .innerJoin(c, eq(c.id, m.conversationId))
        .where(eq(c.workspaceId, workspaceId)),
    ]);
    return { items, total, counts: counts[0] };
  }

  /** Aggregated assistant quality metrics for workspace admins (Stage 4). */
  async feedbackSummary(workspaceId: string, db: Executor = this.db) {
    const m = assistantMessages;
    const c = assistantConversations;
    const [totals, last30, actionRows, docCountRows, topReasons] =
      await Promise.all([
        db
          .select({
            up: sql<number>`count(*) filter (where "assistant_messages"."feedback" = 1)::int`,
            down: sql<number>`count(*) filter (where "assistant_messages"."feedback" = -1)::int`,
          })
          .from(m)
          .innerJoin(c, eq(c.id, m.conversationId))
          .where(eq(c.workspaceId, workspaceId)),
        db
          .select({
            up: sql<number>`count(*) filter (where "assistant_messages"."feedback" = 1)::int`,
            down: sql<number>`count(*) filter (where "assistant_messages"."feedback" = -1)::int`,
          })
          .from(m)
          .innerJoin(c, eq(c.id, m.conversationId))
          .where(
            and(
              eq(c.workspaceId, workspaceId),
              sql`"assistant_messages"."created_at" >= now() - interval '30 days'`,
            ),
          ),
        db
          .select({
            pending: sql<number>`count(*) filter (where ${assistantActions.status} = 'pending')::int`,
            executed: sql<number>`count(*) filter (where ${assistantActions.status} = 'executed')::int`,
            cancelled: sql<number>`count(*) filter (where ${assistantActions.status} = 'cancelled')::int`,
            failed: sql<number>`count(*) filter (where ${assistantActions.status} = 'failed')::int`,
          })
          .from(assistantActions)
          .where(eq(assistantActions.workspaceId, workspaceId)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(assistantDocChunks),
        db
          .select({
            reason: m.feedbackReason,
            count: sql<number>`count(*)::int`,
          })
          .from(m)
          .innerJoin(c, eq(c.id, m.conversationId))
          .where(
            and(
              eq(c.workspaceId, workspaceId),
              eq(m.feedback, -1),
              isNotNull(m.feedbackReason),
            ),
          )
          .groupBy(m.feedbackReason)
          .orderBy(desc(sql`count(*)`))
          .limit(6),
      ]);

    const up = totals[0]?.up ?? 0;
    const down = totals[0]?.down ?? 0;
    const total = up + down;
    const l30Up = last30[0]?.up ?? 0;
    const l30Down = last30[0]?.down ?? 0;

    return {
      total,
      up,
      down,
      helpfulRate: total > 0 ? Math.round((up / total) * 100) : null,
      last30Days: {
        total: l30Up + l30Down,
        up: l30Up,
        down: l30Down,
      },
      actions: actionRows[0] ?? {
        pending: 0,
        executed: 0,
        cancelled: 0,
        failed: 0,
      },
      ragChunks: docCountRows[0]?.count ?? 0,
      topReasons: topReasons.filter(
        (r): r is { reason: string; count: number } => Boolean(r.reason),
      ),
    };
  }

  async addMessage(
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    aiJobId?: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(assistantMessages)
      .values({
        conversationId,
        role,
        content,
        aiJobId: aiJobId ?? null,
      })
      .returning({
        id: assistantMessages.id,
        role: assistantMessages.role,
        content: assistantMessages.content,
        createdAt: assistantMessages.createdAt,
      });
    await db
      .update(assistantConversations)
      .set({ updatedAt: sql`now()` })
      .where(eq(assistantConversations.id, conversationId));
    return row;
  }

  /** Gathers live workspace metrics + plan info so the AI Assistant answers from real DB data. */
  async getWorkspaceContext(
    workspaceId: string,
    visibleToUserId?: string,
    db: Executor = this.db,
  ) {
    const [wsRow] = await db
      .select({
        name: workspaces.name,
        plan: workspaces.plan,
        planCycle: workspaces.planCycle,
        planExpiresAt: workspaces.planExpiresAt,
      })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);

    const workspaceInfo = wsRow ?? {
      name: null,
      plan: 'free',
      planCycle: null,
      planExpiresAt: null,
    };

    const projectFilters = [
      eq(projects.workspaceId, workspaceId),
      isNull(projects.archivedAt),
    ];
    if (visibleToUserId) {
      projectFilters.push(
        sql`not exists (select 1 from ${projectMembers} pm where pm.project_id = "projects"."id" and pm.user_id = ${visibleToUserId} and pm.hidden)`,
      );
    }
    const projectRows = await db
      .select({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        // "projects"."id" is written out: Drizzle drops the table name inside sql`` (see MEMORY.md)
        testCases: sql<number>`(select count(*)::int from test_cases c where c.project_id = "projects"."id" and c.deleted_at is null)`,
        automatedTestCases: sql<number>`(select count(*)::int from test_cases c where c.project_id = "projects"."id" and c.deleted_at is null and c.automated)`,
      })
      .from(projects)
      .where(and(...projectFilters))
      .limit(20);

    const projectIds = projectRows.map((p) => p.id);
    if (projectIds.length === 0) {
      return {
        workspace: workspaceInfo,
        projects: [],
        recentRuns: [],
        recentFailures: [],
        flakyTests: [],
        coverage: { totalRequirements: 0, coveredRequirements: 0 },
      };
    }

    const [recentRuns, recentFailures, flakyTests, reqStats] =
      await Promise.all([
        db
          .select({
            number: testRuns.number,
            name: testRuns.name,
            status: testRuns.status,
            environment: testRuns.environment,
            passed: testRuns.passed,
            failed: testRuns.failed,
            total: testRuns.total,
            createdAt: testRuns.createdAt,
          })
          .from(testRuns)
          .where(inArray(testRuns.projectId, projectIds))
          .orderBy(desc(testRuns.createdAt))
          .limit(10),
        db
          .select({
            number: failureClusters.number,
            title: failureClusters.title,
            classification: failureClusters.classification,
            status: failureClusters.status,
            occurrences: failureClusters.occurrences,
            errorMessage: failureClusters.errorMessage,
          })
          .from(failureClusters)
          .where(inArray(failureClusters.projectId, projectIds))
          .orderBy(desc(failureClusters.lastSeenAt))
          .limit(10),
        db
          .select({
            number: testCases.number,
            title: testCases.title,
            flakyScore: testCases.flakyScore,
            quarantinedAt: testCases.quarantinedAt,
          })
          .from(testCases)
          .where(
            and(
              inArray(testCases.projectId, projectIds),
              isNull(testCases.deletedAt),
              sql`${testCases.flakyScore} > 0`,
            ),
          )
          .orderBy(desc(testCases.flakyScore))
          .limit(10),
        db
          .select({
            totalRequirements: sql<number>`count(distinct ${requirements.id})::int`,
            coveredRequirements: sql<number>`count(distinct ${requirementTestCases.requirementId})::int`,
          })
          .from(requirements)
          .leftJoin(
            requirementTestCases,
            eq(requirements.id, requirementTestCases.requirementId),
          )
          .where(inArray(requirements.projectId, projectIds)),
      ]);

    return {
      workspace: workspaceInfo,
      projects: projectRows,
      recentRuns,
      recentFailures,
      flakyTests,
      coverage: reqStats[0] ?? {
        totalRequirements: 0,
        coveredRequirements: 0,
      },
    };
  }
}
