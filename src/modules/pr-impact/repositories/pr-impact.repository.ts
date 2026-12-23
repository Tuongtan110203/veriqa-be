import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  prChangedFiles,
  prImpactAnalyses,
  prImpactedTests,
  prProposedTests,
  projects,
  pullRequests,
  scripts,
  scriptTestCases,
  suites,
  testCases,
  testResults,
} from '../../../db/schema';
import type { CaseInfo, ScriptInfo } from '../impact';

const p = pullRequests;
const a = prImpactAnalyses;

@Injectable()
export class PrImpactRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  // ── pull requests ──

  async list(
    projectId: string,
    repos: string[],
    openOnly: boolean,
    db: Executor = this.db,
  ) {
    const rows = await db
      .select()
      .from(p)
      .where(
        and(
          eq(p.projectId, projectId),
          inArray(p.repo, repos),
          openOnly ? eq(p.state, 'open') : undefined,
        ),
      )
      .orderBy(desc(p.updatedAt))
      .limit(50);
    if (!rows.length) return [];
    // the newest analysis of each
    const latest = await db
      .selectDistinctOn([a.pullRequestId], {
        id: a.id,
        pullRequestId: a.pullRequestId,
        headSha: a.headSha,
        riskScore: a.riskScore,
        riskLevel: a.riskLevel,
        selectedTests: a.selectedTests,
        totalTests: a.totalTests,
        services: a.services,
        createdAt: a.createdAt,
      })
      .from(a)
      .where(
        inArray(
          a.pullRequestId,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(a.pullRequestId, desc(a.createdAt));
    return rows.map((r) => ({
      ...r,
      analysis: latest.find((l) => l.pullRequestId === r.id) ?? null,
    }));
  }

  async find(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(p)
      .where(and(eq(p.projectId, projectId), eq(p.id, id)))
      .limit(1);
    return row;
  }

  async upsertPull(
    values: typeof pullRequests.$inferInsert,
    db: Executor = this.db,
  ) {
    const { openedByVeriqa, ...update } = values;
    void openedByVeriqa; // a pull request Veriqa opened stays one
    const [row] = await db
      .insert(p)
      .values(values)
      .onConflictDoUpdate({
        target: [p.projectId, p.repo, p.number],
        set: update,
      })
      .returning({ id: p.id });
    return row.id;
  }

  async updatePull(
    id: string,
    values: Partial<typeof pullRequests.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(p).set(values).where(eq(p.id, id));
  }

  /** Pull requests we hold as open that GitHub no longer lists as open. */
  async openNumbers(projectId: string, repo: string, db: Executor = this.db) {
    const rows = await db
      .select({ id: p.id, number: p.number })
      .from(p)
      .where(
        and(eq(p.projectId, projectId), eq(p.repo, repo), eq(p.state, 'open')),
      );
    return rows;
  }

  // ── analyses ──

  async latestAnalysis(pullRequestId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(a)
      .where(eq(a.pullRequestId, pullRequestId))
      .orderBy(desc(a.createdAt))
      .limit(1);
    return row;
  }

  files(analysisId: string, db: Executor = this.db) {
    return db
      .select({
        path: prChangedFiles.path,
        additions: prChangedFiles.additions,
        deletions: prChangedFiles.deletions,
        areas: prChangedFiles.areas,
        covered: prChangedFiles.covered,
      })
      .from(prChangedFiles)
      .where(eq(prChangedFiles.analysisId, analysisId))
      .orderBy(asc(prChangedFiles.path));
  }

  impacted(analysisId: string, db: Executor = this.db) {
    const t = prImpactedTests;
    return (
      db
        .select({
          testCaseId: t.testCaseId,
          code: sql<string>`${projects.key} || ${testCases.number}`,
          title: testCases.title,
          automated: testCases.automated,
          hasScript: sql<boolean>`exists (select 1 from script_test_cases j where j.test_case_id = ${testCases.id})`,
          lastResult: testCases.lastResult,
          area: t.area,
          kind: t.kind,
          reason: t.reason,
        })
        .from(t)
        .innerJoin(testCases, eq(testCases.id, t.testCaseId))
        .innerJoin(projects, eq(projects.id, testCases.projectId))
        // a deleted test case is no test to run
        .where(and(eq(t.analysisId, analysisId), isNull(testCases.deletedAt)))
        .orderBy(asc(t.kind), asc(testCases.number))
    );
  }

  /** Tests to run of each analysis, counted now: a test case deleted since the analysis no longer counts. */
  async directCounts(analysisIds: string[], db: Executor = this.db) {
    if (!analysisIds.length) return new Map<string, number>();
    const t = prImpactedTests;
    const rows = await db
      .select({ analysisId: t.analysisId, n: sql<number>`count(*)::int` })
      .from(t)
      .innerJoin(testCases, eq(testCases.id, t.testCaseId))
      .where(
        and(
          inArray(t.analysisId, analysisIds),
          eq(t.kind, 'direct'),
          isNull(testCases.deletedAt),
        ),
      )
      .groupBy(t.analysisId);
    return new Map(rows.map((r) => [r.analysisId, r.n]));
  }

  /** One analysis per pull request and commit: analyzing again replaces it. */
  async saveAnalysis(
    values: typeof prImpactAnalyses.$inferInsert,
    files: Omit<typeof prChangedFiles.$inferInsert, 'analysisId'>[],
    impacted: Omit<typeof prImpactedTests.$inferInsert, 'analysisId'>[],
    proposed: Omit<typeof prProposedTests.$inferInsert, 'analysisId'>[] = [],
    db: Executor = this.db,
  ) {
    const { pullRequestId, headSha, ...rest } = values;
    const [row] = await db
      .insert(a)
      .values(values)
      .onConflictDoUpdate({
        target: [a.pullRequestId, a.headSha],
        set: { ...rest, createdAt: sql`now()` },
      })
      .returning({ id: a.id });
    void pullRequestId;
    void headSha;
    await db
      .delete(prChangedFiles)
      .where(eq(prChangedFiles.analysisId, row.id));
    await db
      .delete(prImpactedTests)
      .where(eq(prImpactedTests.analysisId, row.id));
    if (files.length)
      await db
        .insert(prChangedFiles)
        .values(files.map((f) => ({ ...f, analysisId: row.id })));
    if (impacted.length)
      await db
        .insert(prImpactedTests)
        .values(impacted.map((i) => ({ ...i, analysisId: row.id })));
    // proposals not yet decided are replaced; the ones already turned into test cases stay
    await db
      .delete(prProposedTests)
      .where(
        and(
          eq(prProposedTests.analysisId, row.id),
          sql`${prProposedTests.status} <> 'accepted'`,
        ),
      );
    if (proposed.length)
      await db
        .insert(prProposedTests)
        .values(proposed.map((p) => ({ ...p, analysisId: row.id })));
    return row.id;
  }

  proposed(analysisId: string, db: Executor = this.db) {
    return db
      .select()
      .from(prProposedTests)
      .where(
        and(
          eq(prProposedTests.analysisId, analysisId),
          sql`${prProposedTests.status} <> 'rejected'`,
        ),
      )
      .orderBy(asc(prProposedTests.changeId), asc(prProposedTests.createdAt));
  }

  /** A proposal of this pull request (not of another project's). */
  async findProposed(
    pullRequestId: string,
    id: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ p: prProposedTests })
      .from(prProposedTests)
      .innerJoin(
        prImpactAnalyses,
        eq(prImpactAnalyses.id, prProposedTests.analysisId),
      )
      .where(
        and(
          eq(prImpactAnalyses.pullRequestId, pullRequestId),
          eq(prProposedTests.id, id),
        ),
      )
      .limit(1);
    return row?.p;
  }

  async updateProposed(
    id: string,
    values: Partial<typeof prProposedTests.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db
      .update(prProposedTests)
      .set(values)
      .where(eq(prProposedTests.id, id));
  }

  async updateAnalysis(
    id: string,
    values: Partial<typeof prImpactAnalyses.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(a).set(values).where(eq(a.id, id));
  }

  /** Adds a test to an analysis, or makes an existing one likely affected with a new reason. */
  async upsertImpacted(
    values: typeof prImpactedTests.$inferInsert,
    db: Executor = this.db,
  ) {
    await db
      .insert(prImpactedTests)
      .values(values)
      .onConflictDoUpdate({
        target: [prImpactedTests.analysisId, prImpactedTests.testCaseId],
        set: { kind: values.kind, reason: values.reason, area: values.area },
      });
  }

  async setCovered(
    analysisId: string,
    paths: string[],
    db: Executor = this.db,
  ) {
    if (!paths.length) return;
    await db
      .update(prChangedFiles)
      .set({ covered: true })
      .where(
        and(
          eq(prChangedFiles.analysisId, analysisId),
          inArray(prChangedFiles.path, paths),
        ),
      );
  }

  async removeImpacted(
    analysisId: string,
    caseIds: string[],
    db: Executor = this.db,
  ) {
    if (!caseIds.length) return;
    await db
      .delete(prImpactedTests)
      .where(
        and(
          eq(prImpactedTests.analysisId, analysisId),
          inArray(prImpactedTests.testCaseId, caseIds),
        ),
      );
  }

  /** Tests the AI confirmed move from "same module" to "likely". */
  async promote(analysisId: string, caseIds: string[], db: Executor = this.db) {
    if (!caseIds.length) return;
    await db
      .update(prImpactedTests)
      .set({ kind: 'direct' })
      .where(
        and(
          eq(prImpactedTests.analysisId, analysisId),
          inArray(prImpactedTests.testCaseId, caseIds),
        ),
      );
  }

  async setReason(
    analysisId: string,
    caseId: string,
    reason: string,
    db: Executor = this.db,
  ) {
    await db
      .update(prImpactedTests)
      .set({ reason })
      .where(
        and(
          eq(prImpactedTests.analysisId, analysisId),
          eq(prImpactedTests.testCaseId, caseId),
        ),
      );
  }

  // ── what the analysis reasons about ──

  async cases(
    projectId: string,
    db: Executor = this.db,
  ): Promise<(CaseInfo & { key: string })[]> {
    const rows = await db
      .select({
        id: testCases.id,
        number: testCases.number,
        title: testCases.title,
        module: testCases.module,
        suite: suites.name,
        automated: testCases.automated,
        lastResult: testCases.lastResult,
        quarantinedAt: testCases.quarantinedAt,
        tags: sql<
          string[]
        >`coalesce((select json_agg(t.name) from test_case_tags j join tags t on t.id = j.tag_id where j.test_case_id = ${testCases.id}), '[]'::json)`,
        key: projects.key,
      })
      .from(testCases)
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .leftJoin(suites, eq(suites.id, testCases.suiteId))
      .where(
        and(eq(testCases.projectId, projectId), isNull(testCases.deletedAt)),
      );
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      code: `${r.key}${r.number}`,
      title: r.title,
      module: r.module,
      suite: r.suite,
      tags: r.tags ?? [],
      automated: r.automated,
      lastResult: r.lastResult,
      quarantined: r.quarantinedAt !== null,
    }));
  }

  async scripts(
    projectId: string,
    db: Executor = this.db,
  ): Promise<ScriptInfo[]> {
    const rows = await db
      .select({ path: scripts.path, caseId: scriptTestCases.testCaseId })
      .from(scripts)
      .innerJoin(scriptTestCases, eq(scriptTestCases.scriptId, scripts.id))
      .where(eq(scripts.projectId, projectId));
    const byPath = new Map<string, string[]>();
    for (const r of rows)
      byPath.set(r.path, [...(byPath.get(r.path) ?? []), r.caseId]);
    return [...byPath].map(([path, caseIds]) => ({ path, caseIds }));
  }

  /** Average time of each case's runs, to say how long a smart run takes against a full one. */
  async durations(projectId: string, db: Executor = this.db) {
    const rows = await db
      .select({
        caseId: testResults.testCaseId,
        ms: sql<number>`avg(${testResults.durationMs})::int`,
      })
      .from(testResults)
      .where(
        and(
          eq(testResults.projectId, projectId),
          sql`${testResults.durationMs} > 0`,
        ),
      )
      .groupBy(testResults.testCaseId);
    return new Map(rows.filter((r) => r.caseId).map((r) => [r.caseId!, r.ms]));
  }

  /** Scripts that were written for these cases. */
  async scriptPathsOf(
    projectId: string,
    caseIds: string[],
    db: Executor = this.db,
  ) {
    if (!caseIds.length) return [];
    const rows = await db
      .selectDistinct({
        path: scripts.path,
        caseId: scriptTestCases.testCaseId,
      })
      .from(scripts)
      .innerJoin(scriptTestCases, eq(scriptTestCases.scriptId, scripts.id))
      .where(
        and(
          eq(scripts.projectId, projectId),
          inArray(scriptTestCases.testCaseId, caseIds),
        ),
      );
    return rows;
  }

  /** `repo` as owner/name, any case. */
  async idByNumber(projectId: string, repo: string, number: number) {
    const [row] = await this.db
      .select({ id: pullRequests.id })
      .from(pullRequests)
      .where(
        and(
          eq(pullRequests.projectId, projectId),
          sql`lower(${pullRequests.repo}) = ${repo.toLowerCase()}`,
          eq(pullRequests.number, number),
        ),
      );
    return row?.id;
  }
}
