import { Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  bugs,
  projects,
  scripts,
  scriptTestCases,
  testCases,
  testResults,
  testRuns,
  users,
  workspaceMembers,
} from '../../../db/schema';
import {
  computeFlakyScore,
  type FlakyAnalysis,
  HISTORY_RUNS,
  type RunOutcome,
} from '../flaky';

const owner = alias(users, 'flaky_owner');
const quarantiner = alias(users, 'quarantiner');
/** Statuses that say something about a test's stability. */
const EXECUTED = ['passed', 'failed', 'flaky', 'blocked'] as const;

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
      .where(this.live(projectId, eq(testCases.id, caseId)))
      .limit(1);
    return Boolean(row);
  }

  /**
   * The last HISTORY_RUNS runs of each test case, newest first. One entry per run: a test that ran on three browsers
   * in one run passed only when it passed on all of them, so a test that always fails on one browser is broken there,
   * not flaky.
   */
  async outcomes(
    where: { projectId: string; caseIds?: string[] } | { caseIds: string[] },
    db: Executor = this.db,
  ): Promise<Map<string, RunOutcome[]>> {
    const byCase = new Map<string, RunOutcome[]>();
    if (where.caseIds && !where.caseIds.length) return byCase;
    const perRun = db.$with('per_run').as(
      db
        .select({
          caseId: sql<string>`${testResults.testCaseId}`.as('case_id'),
          status: sql<
            RunOutcome['status']
          >`case when bool_or(${testResults.status} in ('failed', 'blocked')) then 'failed' when bool_or(${testResults.status} = 'flaky') then 'flaky' else 'passed' end`.as(
            'outcome',
          ),
          retries: sql<number>`max(${testResults.retries})::int`.as('tries'),
          rn: sql<number>`(row_number() over (partition by ${testResults.testCaseId} order by ${testRuns.createdAt} desc, ${testRuns.id} desc))::int`.as(
            'rn',
          ),
        })
        .from(testResults)
        .innerJoin(testRuns, eq(testResults.runId, testRuns.id))
        .where(
          and(
            'projectId' in where
              ? eq(testResults.projectId, where.projectId)
              : undefined,
            where.caseIds
              ? inArray(testResults.testCaseId, where.caseIds)
              : isNotNull(testResults.testCaseId),
            inArray(testResults.status, [...EXECUTED]),
          ),
        )
        .groupBy(testResults.testCaseId, testRuns.id, testRuns.createdAt),
    );
    const rows = await db
      .with(perRun)
      .select()
      .from(perRun)
      .where(sql`${perRun.rn} <= ${HISTORY_RUNS}`)
      .orderBy(perRun.caseId, perRun.rn);
    for (const r of rows) {
      const list = byCase.get(r.caseId);
      const entry = { status: r.status, retries: r.retries };
      if (list) list.push(entry);
      else byCase.set(r.caseId, [entry]);
    }
    return byCase;
  }

  /**
   * Recomputes `flaky_score` (0..1) of every live test case of the project from its last runs. Only scores that
   * changed are written. A test that is not flaky any more also loses its owner and the AI's old explanation, unless
   * it is still quarantined.
   */
  async recomputeForProject(projectId: string, db: Executor = this.db) {
    const [cases, history] = await Promise.all([
      db
        .select({ id: testCases.id, score: testCases.flakyScore })
        .from(testCases)
        .where(this.live(projectId)),
      this.outcomes({ projectId }, db),
    ]);
    const changed = new Map<number, string[]>();
    for (const c of cases) {
      const score = computeFlakyScore(history.get(c.id) ?? []);
      // never computed is the same as 0; stored as a 4-byte float, so compare loosely
      if (Math.abs((c.score ?? 0) - score) < 0.001) continue;
      changed.set(score, [...(changed.get(score) ?? []), c.id]);
    }
    for (const [score, ids] of changed)
      for (let i = 0; i < ids.length; i += 1000)
        await db
          .update(testCases)
          .set({ flakyScore: score })
          .where(inArray(testCases.id, ids.slice(i, i + 1000)));
    await db
      .update(testCases)
      .set({
        flakyAssigneeId: null,
        flakyAnalysis: null,
        flakyAnalyzedAt: null,
      })
      .where(
        this.live(
          projectId,
          eq(testCases.flakyScore, 0),
          isNull(testCases.quarantinedAt),
          or(
            isNotNull(testCases.flakyAssigneeId),
            isNotNull(testCases.flakyAnalysis),
          ),
        ),
      );
    return { updated: cases.length };
  }

  /** Flaky or quarantined tests, the most flaky first (or one test, whatever its score). */
  listFlaky(
    projectId: string,
    filters: { minScore?: number; quarantinedOnly?: boolean; caseId?: string },
    db: Executor = this.db,
  ) {
    let which: SQL | undefined;
    if (filters.caseId) which = eq(testCases.id, filters.caseId);
    else if (filters.quarantinedOnly)
      which = isNotNull(testCases.quarantinedAt);
    else if (filters.minScore !== undefined)
      which = gte(testCases.flakyScore, filters.minScore);
    else
      which = or(
        sql`${testCases.flakyScore} > 0`,
        isNotNull(testCases.quarantinedAt),
      );
    return db
      .select({
        id: testCases.id,
        number: testCases.number,
        code: sql<string>`${projects.key} || ${testCases.number}`,
        title: testCases.title,
        priority: testCases.priority,
        lastResult: testCases.lastResult,
        flakyScore: testCases.flakyScore,
        quarantinedAt: testCases.quarantinedAt,
        quarantinedBy: testCases.quarantinedBy,
        quarantinedByName: quarantiner.name,
        lastRunAt: testCases.lastRunAt,
        assignee: { id: owner.id, name: owner.name, color: owner.color },
        /** the AI already explained it */
        analyzed: sql<boolean>`(${testCases.flakyAnalysis} is not null)`,
        openBugs: sql<number>`(select count(*)::int from ${bugs} b where b.test_case_id = ${testCases.id} and b.status in ('open', 'in_progress'))`,
      })
      .from(testCases)
      .innerJoin(projects, eq(testCases.projectId, projects.id))
      .leftJoin(owner, eq(owner.id, testCases.flakyAssigneeId))
      .leftJoin(quarantiner, eq(quarantiner.id, testCases.quarantinedBy))
      .where(this.live(projectId, which))
      .orderBy(
        desc(sql`coalesce(${testCases.flakyScore}, 0)`),
        desc(testCases.number),
      );
  }

  /** Every result of one test, newest first: one line per browser of each run. */
  history(projectId: string, caseId: string, db: Executor = this.db) {
    return db
      .select({
        resultId: testResults.id,
        runId: testRuns.id,
        runNumber: testRuns.number,
        runName: testRuns.name,
        kind: testRuns.kind,
        branch: testRuns.branch,
        commitSha: testRuns.commitSha,
        environment: testRuns.environment,
        browser: testResults.browser,
        status: testResults.status,
        retries: testResults.retries,
        durationMs: testResults.durationMs,
        quarantined: testResults.quarantined,
        error: sql<
          string | null
        >`nullif(left(coalesce(${testResults.errorMessage}, ''), 600), '')`,
        filePath: testResults.filePath,
        line: testResults.line,
        at: testRuns.createdAt,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testResults.runId, testRuns.id))
      .where(
        and(
          eq(testResults.projectId, projectId),
          eq(testResults.testCaseId, caseId),
          inArray(testResults.status, [...EXECUTED]),
        ),
      )
      .orderBy(desc(testRuns.createdAt), desc(testResults.position))
      .limit(40);
  }

  bugsOf(projectId: string, caseId: string, db: Executor = this.db) {
    return db
      .select({
        id: bugs.id,
        code: sql<string>`'BUG-' || ${bugs.number}`,
        title: bugs.title,
        status: bugs.status,
      })
      .from(bugs)
      .where(and(eq(bugs.projectId, projectId), eq(bugs.testCaseId, caseId)))
      .orderBy(desc(bugs.createdAt))
      .limit(10);
  }

  async analysisOf(
    projectId: string,
    caseId: string,
    db: Executor = this.db,
  ): Promise<(FlakyAnalysis & { at: string | null }) | null> {
    const [row] = await db
      .select({
        analysis: testCases.flakyAnalysis,
        at: testCases.flakyAnalyzedAt,
      })
      .from(testCases)
      .where(this.live(projectId, eq(testCases.id, caseId)));
    return row?.analysis
      ? { ...(row.analysis as FlakyAnalysis), at: row.at }
      : null;
  }

  async saveAnalysis(
    projectId: string,
    caseId: string,
    analysis: FlakyAnalysis,
    db: Executor = this.db,
  ) {
    await db
      .update(testCases)
      .set({ flakyAnalysis: analysis, flakyAnalyzedAt: sql`now()` })
      .where(this.live(projectId, eq(testCases.id, caseId)));
  }

  /** What one result says in full, for the AI. */
  async resultText(resultId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        errorMessage: testResults.errorMessage,
        stackTrace: testResults.stackTrace,
        stdout: testResults.stdout,
      })
      .from(testResults)
      .where(eq(testResults.id, resultId));
    return row;
  }

  /** The test's code, when Veriqa wrote it (Automation Scripts). */
  async scriptOf(caseId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ path: scripts.path, content: scripts.content })
      .from(scriptTestCases)
      .innerJoin(scripts, eq(scripts.id, scriptTestCases.scriptId))
      .where(eq(scriptTestCases.testCaseId, caseId))
      .orderBy(desc(scripts.updatedAt))
      .limit(1);
    return row;
  }

  async setAssignee(
    projectId: string,
    caseId: string,
    userId: string | null,
    db: Executor = this.db,
  ) {
    await db
      .update(testCases)
      .set({ flakyAssigneeId: userId })
      .where(this.live(projectId, eq(testCases.id, caseId)));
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
      .where(this.live(projectId, eq(testCases.id, caseId)))
      .returning({
        id: testCases.id,
        flakyScore: testCases.flakyScore,
        quarantinedAt: testCases.quarantinedAt,
        quarantinedBy: testCases.quarantinedBy,
      });
    return updated;
  }

  /**
   * Every quarantined test of live projects, with who takes care of it: its owner, else whoever quarantined it —
   * null when neither is in the workspace any more.
   */
  quarantinedEverywhere(db: Executor = this.db) {
    const member = (column: SQL) =>
      sql`(select m.user_id from ${workspaceMembers} m where m.workspace_id = ${projects.workspaceId} and m.user_id = ${column})`;
    return db
      .select({
        id: testCases.id,
        code: sql<string>`${projects.key} || ${testCases.number}`,
        title: testCases.title,
        projectId: testCases.projectId,
        workspaceId: projects.workspaceId,
        quarantinedAt: sql<string>`${testCases.quarantinedAt}`,
        inCharge: sql<
          string | null
        >`coalesce(${member(sql`${testCases.flakyAssigneeId}`)}, ${member(sql`${testCases.quarantinedBy}`)})`,
      })
      .from(testCases)
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .where(
        and(
          isNotNull(testCases.quarantinedAt),
          isNull(testCases.deletedAt),
          isNull(projects.archivedAt),
        ),
      );
  }

  private live(projectId: string, ...more: (SQL | undefined)[]) {
    return and(
      eq(testCases.projectId, projectId),
      isNull(testCases.deletedAt),
      ...more,
    );
  }
}
