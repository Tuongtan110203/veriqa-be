import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  explorerCases,
  explorerFindings,
  explorerSessions,
  explorerSteps,
  users,
} from '../../../db/schema';

const s = explorerSessions;
const ACTIVE = ['queued', 'running'] as const;

@Injectable()
export class ExplorerRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  // ── sessions ──
  private select(db: Executor) {
    return db
      .select({
        id: s.id,
        projectId: s.projectId,
        targetUrl: s.targetUrl,
        goal: s.goal,
        signedIn: s.signedIn,
        maxSteps: s.maxSteps,
        timeBudgetS: s.timeBudgetS,
        blockedWords: s.blockedWords,
        status: s.status,
        stopReason: s.stopReason,
        summary: s.summary,
        error: s.error,
        createdAt: s.createdAt,
        finishedAt: s.finishedAt,
        startedById: s.startedBy,
        startedBy: users.name,
        // "explorer_sessions"."id" is written out: Drizzle drops the table name inside sql`` (see MEMORY.md)
        steps: sql<number>`(select count(*)::int from explorer_steps t where t.session_id = "explorer_sessions"."id")`,
        findings: sql<number>`(select count(*)::int from explorer_findings f where f.session_id = "explorer_sessions"."id" and f.dismissed_at is null)`,
      })
      .from(s)
      .leftJoin(users, eq(users.id, s.startedBy));
  }

  async list(
    projectId: string,
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const [items, total] = await Promise.all([
      this.select(db)
        .where(eq(s.projectId, projectId))
        .orderBy(desc(s.createdAt), desc(s.id))
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db.$count(s, eq(s.projectId, projectId)),
    ]);
    return { items, total };
  }

  async find(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await this.select(db).where(
      and(eq(s.projectId, projectId), eq(s.id, id)),
    );
    return row;
  }

  async activeCount(projectId: string | null, db: Executor = this.db) {
    const [row] = await db
      .select({ n: count() })
      .from(s)
      .where(
        and(
          inArray(s.status, [...ACTIVE]),
          projectId ? eq(s.projectId, projectId) : undefined,
        ),
      );
    return row.n;
  }

  async create(values: typeof s.$inferInsert, db: Executor = this.db) {
    const [row] = await db.insert(s).values(values).returning({ id: s.id });
    return row.id;
  }

  async update(
    id: string,
    values: Partial<typeof s.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(s).set(values).where(eq(s.id, id));
  }

  /** Runs in this process only: whatever is still "running" after a restart will never finish. */
  async failUnfinished(error: string, db: Executor = this.db) {
    await db
      .update(s)
      .set({ status: 'failed', error, finishedAt: new Date().toISOString() })
      .where(inArray(s.status, [...ACTIVE]));
  }

  async delete(id: string, db: Executor = this.db) {
    await db.delete(s).where(eq(s.id, id));
  }

  // ── steps ──
  async addStep(
    values: typeof explorerSteps.$inferInsert,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(explorerSteps)
      .values(values)
      .returning({ id: explorerSteps.id });
    return row.id;
  }

  steps(sessionId: string, db: Executor = this.db) {
    return db
      .select()
      .from(explorerSteps)
      .where(eq(explorerSteps.sessionId, sessionId))
      .orderBy(asc(explorerSteps.seq));
  }

  async step(sessionId: string, stepId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(explorerSteps)
      .where(
        and(
          eq(explorerSteps.sessionId, sessionId),
          eq(explorerSteps.id, stepId),
        ),
      );
    return row;
  }

  // ── findings ──
  async addFinding(
    values: typeof explorerFindings.$inferInsert,
    db: Executor = this.db,
  ) {
    await db.insert(explorerFindings).values(values);
  }

  findings(sessionId: string, db: Executor = this.db) {
    return db
      .select()
      .from(explorerFindings)
      .where(eq(explorerFindings.sessionId, sessionId))
      .orderBy(
        asc(explorerFindings.severity),
        asc(explorerFindings.createdAt),
        asc(explorerFindings.id),
      );
  }

  async finding(sessionId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(explorerFindings)
      .where(
        and(
          eq(explorerFindings.sessionId, sessionId),
          eq(explorerFindings.id, id),
        ),
      );
    return row;
  }

  async updateFinding(
    id: string,
    values: Partial<typeof explorerFindings.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db
      .update(explorerFindings)
      .set(values)
      .where(eq(explorerFindings.id, id));
  }

  // ── proposed test cases ──
  async addCase(
    values: typeof explorerCases.$inferInsert,
    db: Executor = this.db,
  ) {
    await db.insert(explorerCases).values(values);
  }

  cases(sessionId: string, db: Executor = this.db) {
    return db
      .select()
      .from(explorerCases)
      .where(eq(explorerCases.sessionId, sessionId))
      .orderBy(asc(explorerCases.createdAt), asc(explorerCases.id));
  }

  async case(sessionId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(explorerCases)
      .where(
        and(eq(explorerCases.sessionId, sessionId), eq(explorerCases.id, id)),
      );
    return row;
  }

  /** Claims the proposal for one request: false when another one already added it. */
  async linkCase(id: string, testCaseId: string, db: Executor = this.db) {
    const rows = await db
      .update(explorerCases)
      .set({ testCaseId })
      .where(and(eq(explorerCases.id, id), isNull(explorerCases.testCaseId)))
      .returning({ id: explorerCases.id });
    return rows.length > 0;
  }
}
