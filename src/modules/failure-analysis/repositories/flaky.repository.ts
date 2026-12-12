import { Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { projects, testCases, testResults, testRuns } from '../../../db/schema';

@Injectable()
export class FlakyRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async caseExists(
    projectId: string,
    caseId: string,
    db: Executor = this.db,
  ): Promise<boolean> {
    const [row] = await db
      .select({ id: testCases.id })
      .from(testCases)
      .where(
        and(
          eq(testCases.id, caseId),
          eq(testCases.projectId, projectId),
          isNull(testCases.deletedAt),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /**
   * Recomputes `flaky_score` (0..1) for every non-deleted test case in the project
   * from its last 20 finished results (transitions between pass and fail/flaky/blocked + retries).
   */
  async recomputeForProject(projectId: string, db: Executor = this.db) {
    const cases = await db
      .select({ id: testCases.id })
      .from(testCases)
      .where(
        and(eq(testCases.projectId, projectId), isNull(testCases.deletedAt)),
      );

    if (cases.length === 0) return { updated: 0 };

    const history = await db
      .select({
        testCaseId: testResults.testCaseId,
        status: testResults.status,
        retries: testResults.retries,
        createdAt: testRuns.createdAt,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testResults.runId, testRuns.id))
      .where(
        and(
          eq(testResults.projectId, projectId),
          isNotNull(testResults.testCaseId),
          sql`${testResults.status} IN ('passed', 'failed', 'flaky', 'blocked')`,
        ),
      )
      .orderBy(desc(testRuns.createdAt));

    const byCase = new Map<
      string,
      Array<{ status: string; retries: number }>
    >();
    for (const row of history) {
      if (!row.testCaseId) continue;
      let arr = byCase.get(row.testCaseId);
      if (!arr) {
        arr = [];
        byCase.set(row.testCaseId, arr);
      }
      if (arr.length < 20) {
        arr.push({ status: row.status, retries: row.retries });
      }
    }

    let updated = 0;
    for (const c of cases) {
      const runs = byCase.get(c.id) ?? [];
      const score = computeFlakyScore(runs);
      await db
        .update(testCases)
        .set({ flakyScore: score })
        .where(eq(testCases.id, c.id));
      updated++;
    }

    return { updated };
  }

  async listFlaky(
    projectId: string,
    filters: { minScore?: number; quarantinedOnly?: boolean },
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const conds: (SQL | undefined)[] = [
      eq(testCases.projectId, projectId),
      isNull(testCases.deletedAt),
    ];

    if (filters.quarantinedOnly) {
      conds.push(isNotNull(testCases.quarantinedAt));
    } else if (filters.minScore !== undefined) {
      conds.push(gte(testCases.flakyScore, filters.minScore));
    } else {
      conds.push(
        or(
          sql`${testCases.flakyScore} > 0`,
          isNotNull(testCases.quarantinedAt),
        ),
      );
    }

    const where = and(...conds);

    const [items, [{ total }]] = await Promise.all([
      db
        .select({
          id: testCases.id,
          number: testCases.number,
          code: sql<string>`${projects.key} || '-' || ${testCases.number}`,
          title: testCases.title,
          priority: testCases.priority,
          lastResult: testCases.lastResult,
          flakyScore: testCases.flakyScore,
          quarantinedAt: testCases.quarantinedAt,
          quarantinedBy: testCases.quarantinedBy,
          lastRunAt: testCases.lastRunAt,
        })
        .from(testCases)
        .innerJoin(projects, eq(testCases.projectId, projects.id))
        .where(where)
        .orderBy(
          desc(sql`COALESCE(${testCases.flakyScore}, 0)`),
          desc(testCases.number),
        )
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(testCases)
        .where(where),
    ]);

    return { items, total };
  }

  async setQuarantine(
    projectId: string,
    caseId: string,
    userId: string | null,
    db: Executor = this.db,
  ) {
    const [updated] = await db
      .update(testCases)
      .set(
        userId
          ? { quarantinedAt: sql`now()`, quarantinedBy: userId }
          : { quarantinedAt: null, quarantinedBy: null },
      )
      .where(and(eq(testCases.id, caseId), eq(testCases.projectId, projectId)))
      .returning({
        id: testCases.id,
        flakyScore: testCases.flakyScore,
        quarantinedAt: testCases.quarantinedAt,
        quarantinedBy: testCases.quarantinedBy,
      });
    return updated;
  }
}

export function computeFlakyScore(
  runs: Array<{ status: string; retries: number }>,
): number {
  if (runs.length < 2) {
    if (runs.length === 1 && runs[0].status === 'flaky') return 0.5;
    if (runs.length === 1 && runs[0].retries > 0 && runs[0].status === 'passed')
      return 0.3;
    return 0;
  }

  let transitions = 0;
  let retriedPasses = 0;
  let flakyCount = 0;

  for (let i = 0; i < runs.length; i++) {
    const cur = runs[i];
    if (cur.status === 'flaky') flakyCount++;
    if (cur.status === 'passed' && cur.retries > 0) retriedPasses++;
    if (i > 0) {
      const prevPass = runs[i - 1].status === 'passed';
      const curPass = cur.status === 'passed';
      if (prevPass !== curPass) transitions++;
    }
  }

  const transitionRatio = transitions / (runs.length - 1);
  const retryRatio = (retriedPasses + flakyCount) / runs.length;
  const raw = transitionRatio * 0.7 + retryRatio * 0.3;
  return Math.min(1, Math.round(raw * 100) / 100);
}
