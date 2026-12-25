import { Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  ilike,
  inArray,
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
import {
  bugs,
  projects,
  failureClusters,
  resultAttachments,
  resultSteps,
  failureOccurrences,
  testResults,
  testRuns,
  users,
  workspaceMembers,
} from '../../../db/schema';
import { FAILURE_CLASSES } from '../dto/failure-analysis.dto';
import { effectiveRole } from '../../projects/effective-role';
import type {
  ClassFilter,
  FailureClass,
  FailureSort,
  FailureStatus,
  StatusFilter,
} from '../dto/failure-analysis.dto';

export type ClusterFilters = {
  q?: string;
  classification?: ClassFilter;
  status?: StatusFilter;
  runId?: string;
  /** only the clusters assigned to this person */
  assigneeId?: string;
};

/** Runs after a cluster last failed in which one of its tests passed. */
const PASSED_SINCE = sql<number>`(select count(distinct p.run_id)::int from test_results p where p.project_id = "failure_clusters"."project_id" and p.status in ('passed', 'flaky') and p.created_at > "failure_clusters"."last_seen_at" and exists (select 1 from failure_occurrences fo join test_results tr on tr.id = fo.result_id where fo.cluster_id = "failure_clusters"."id" and (tr.test_case_id = p.test_case_id or (tr.test_case_id is null and p.test_case_id is null and tr.title = p.title))))`;

/** Distinct tests a cluster hit (by test case, or by title for results without one). */
const TESTS_HIT = sql<number>`(select count(distinct coalesce(tr.test_case_id::text, tr.title))::int from failure_occurrences fo join test_results tr on tr.id = fo.result_id where fo.cluster_id = "failure_clusters"."id")`;

export interface EvidenceItem {
  label: string;
  detail: string;
  source: string;
}

export interface HypothesisItem {
  title: string;
  detail: string;
  confidence: number;
}

export interface FixItem {
  title: string;
  detail: string;
  code?: string;
  target: string;
}

@Injectable()
export class FailureClustersRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async runExists(
    projectId: string,
    runId: string,
    db: Executor = this.db,
  ): Promise<boolean> {
    const [row] = await db
      .select({ id: testRuns.id })
      .from(testRuns)
      .where(and(eq(testRuns.id, runId), eq(testRuns.projectId, projectId)))
      .limit(1);
    return Boolean(row);
  }

  async isWorkspaceMember(
    workspaceId: string,
    userId: string,
    db: Executor = this.db,
  ): Promise<boolean> {
    const [row] = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async listFailedResultsForRun(
    projectId: string,
    runId: string,
    db: Executor = this.db,
  ) {
    return db
      .select({
        id: testResults.id,
        testCaseId: testResults.testCaseId,
        title: testResults.title,
        caseCode: testResults.caseCode,
        errorMessage: testResults.errorMessage,
        stackTrace: testResults.stackTrace,
        stdout: testResults.stdout,
        status: testResults.status,
      })
      .from(testResults)
      .where(
        and(
          eq(testResults.projectId, projectId),
          eq(testResults.runId, runId),
          inArray(testResults.status, ['failed', 'blocked']),
          // a quarantined test makes no failure group
          eq(testResults.quarantined, false),
          // CI sends every attempt of a retried test: only its last attempt counts, so a test that
          // passed on retry (flaky) is not a failure here and one that kept failing counts once
          sql`not exists (select 1 from test_results later where later.run_id = "test_results"."run_id" and later.title = "test_results"."title" and coalesce(later.file_path, '') = coalesce("test_results"."file_path", '') and coalesce(later.browser, '') = coalesce("test_results"."browser", '') and later.retries > "test_results"."retries")`,
        ),
      );
  }

  async findIdByNumber(
    projectId: string,
    number: number,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ id: failureClusters.id })
      .from(failureClusters)
      .where(
        and(
          eq(failureClusters.projectId, projectId),
          eq(failureClusters.number, number),
        ),
      )
      .limit(1);
    return row?.id;
  }

  async findByFingerprint(
    projectId: string,
    fingerprint: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select()
      .from(failureClusters)
      .where(
        and(
          eq(failureClusters.projectId, projectId),
          eq(failureClusters.fingerprint, fingerprint),
        ),
      )
      .limit(1);
    return row;
  }

  // ── automatic analysis setting ──
  async autoSettings(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        autoAi: projects.failureAutoAi,
        by: projects.failureAutoAiBy,
        limit: projects.failureAutoLimit,
      })
      .from(projects)
      .where(eq(projects.id, projectId));
    return {
      autoAnalyzeWithAi: row?.autoAi ?? false,
      enabledBy: row?.by ?? null,
      maxGroupsPerRun: row?.limit ?? 10,
    };
  }

  /** Only what is given changes; the limit alone does not change whose AI turns are spent. */
  async setAuto(
    projectId: string,
    change: { on?: boolean; limit?: number },
    userId: string,
    db: Executor = this.db,
  ) {
    const { on, limit } = change;
    if (on === undefined && limit === undefined) return;
    await db
      .update(projects)
      .set({
        ...(on !== undefined && {
          failureAutoAi: on,
          failureAutoAiBy: on ? userId : null,
        }),
        ...(limit !== undefined && { failureAutoLimit: limit }),
      })
      .where(eq(projects.id, projectId));
  }

  /** Who the automatic AI analysis acts for (the person who switched it on, with their role today), and its limit. */
  async autoOwner(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        workspaceId: workspaceMembers.workspaceId,
        userId: workspaceMembers.userId,
        role: effectiveRole,
        limit: projects.failureAutoLimit,
      })
      .from(projects)
      .innerJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, projects.workspaceId),
          eq(workspaceMembers.userId, projects.failureAutoAiBy),
        ),
      )
      .where(and(eq(projects.id, projectId), eq(projects.failureAutoAi, true)));
    return row;
  }

  /** Recent clusters of the project, to match a failure worded a little differently to its root cause. */
  signatures(projectId: string, db: Executor = this.db) {
    return db
      .select({
        id: failureClusters.id,
        fingerprint: failureClusters.fingerprint,
        errorMessage: failureClusters.errorMessage,
        stackTrace: failureClusters.stackTrace,
      })
      .from(failureClusters)
      .where(eq(failureClusters.projectId, projectId))
      .orderBy(desc(failureClusters.lastSeenAt))
      .limit(300);
  }

  /**
   * Adds the failures to their cluster (the one with this fingerprint, or `clusterId` when a close match was
   * found), creating it if needed. A resolved cluster that gets new failures is reopened as a regression;
   * an ignored one stays ignored.
   */
  async upsertCluster(
    input: {
      projectId: string;
      fingerprint: string;
      clusterId?: string;
      title: string;
      errorMessage: string;
      stackTrace: string | null;
      resultIds: string[];
    },
    db: Executor = this.db,
  ) {
    let cluster = input.clusterId
      ? (
          await db
            .select()
            .from(failureClusters)
            .where(
              and(
                eq(failureClusters.projectId, input.projectId),
                eq(failureClusters.id, input.clusterId),
              ),
            )
            .limit(1)
        )[0]
      : await this.findByFingerprint(input.projectId, input.fingerprint, db);
    if (!cluster) {
      const [created] = await db
        .insert(failureClusters)
        .values({
          projectId: input.projectId,
          number: sql`next_project_number(${input.projectId}::uuid, 'failure_cluster')`,
          fingerprint: input.fingerprint,
          title: input.title,
          errorMessage: input.errorMessage,
          stackTrace: input.stackTrace,
          occurrences: 0,
        })
        // another grouping of the same failure may have created it meanwhile
        .onConflictDoNothing({
          target: [failureClusters.projectId, failureClusters.fingerprint],
        })
        .returning();
      cluster =
        created ??
        (await this.findByFingerprint(input.projectId, input.fingerprint, db));
    }

    if (input.resultIds.length > 0) {
      const inserted = await db
        .insert(failureOccurrences)
        .values(
          input.resultIds.map((resultId) => ({
            clusterId: cluster.id,
            resultId,
          })),
        )
        .onConflictDoNothing()
        .returning({ resultId: failureOccurrences.resultId });

      if (inserted.length > 0) {
        const regressed = cluster.status === 'resolved';
        const previousResolvedBy = cluster.resolvedBy;
        const [updated] = await db
          .update(failureClusters)
          .set({
            occurrences: sql`${failureClusters.occurrences} + ${inserted.length}`,
            lastSeenAt: sql`now()`,
            ...(regressed
              ? {
                  status: 'new' as const,
                  regressedAt: sql`now()`,
                  regressions: sql`${failureClusters.regressions} + 1`,
                  resolvedAt: null,
                  resolvedBy: null,
                }
              : {}),
          })
          .where(eq(failureClusters.id, cluster.id))
          .returning();
        return { ...updated, regressed, previousResolvedBy };
      }
    }

    return { ...cluster, regressed: false, previousResolvedBy: null };
  }

  /** The conditions of a list; `skip` leaves one filter out (for its own counts). */
  private conditions(
    projectId: string,
    filters: ClusterFilters,
    skip?: 'status' | 'classification',
  ) {
    const conds: (SQL | undefined)[] = [
      eq(failureClusters.projectId, projectId),
    ];
    const cls = skip === 'classification' ? undefined : filters.classification;
    if (cls === 'unclassified')
      conds.push(isNull(failureClusters.classification));
    else if (cls) conds.push(eq(failureClusters.classification, cls));
    const status = skip === 'status' ? undefined : filters.status;
    if (status === 'open')
      conds.push(inArray(failureClusters.status, ['new', 'investigating']));
    else if (status) conds.push(eq(failureClusters.status, status));
    if (filters.assigneeId)
      conds.push(eq(failureClusters.assigneeId, filters.assigneeId));
    if (filters.runId)
      conds.push(
        sql`exists (select 1 from ${failureOccurrences} fo join ${testResults} tr on tr.id = fo.result_id where fo.cluster_id = "failure_clusters"."id" and tr.run_id = ${filters.runId})`,
      );
    if (filters.q) {
      const like = `%${filters.q}%`;
      conds.push(
        or(
          ilike(failureClusters.title, like),
          ilike(failureClusters.errorMessage, like),
          sql`'FA-' || ${failureClusters.number}::text ilike ${like}`,
        ),
      );
    }
    return and(...conds);
  }

  /**
   * Counts for the filter tabs: per status (with the other filters), per class (with the other filters), and the
   * runs that have clusters, newest first.
   */
  async facets(
    projectId: string,
    filters: ClusterFilters,
    db: Executor = this.db,
  ) {
    const [byStatus, byClass, runs] = await Promise.all([
      db
        .select({ key: failureClusters.status, n: sql<number>`count(*)::int` })
        .from(failureClusters)
        .where(this.conditions(projectId, filters, 'status'))
        .groupBy(failureClusters.status),
      db
        .select({
          key: failureClusters.classification,
          n: sql<number>`count(*)::int`,
        })
        .from(failureClusters)
        .where(this.conditions(projectId, filters, 'classification'))
        .groupBy(failureClusters.classification),
      db
        .select({
          id: testRuns.id,
          number: testRuns.number,
          name: testRuns.name,
          createdAt: testRuns.createdAt,
          clusters: sql<number>`count(distinct ${failureOccurrences.clusterId})::int`,
        })
        .from(failureOccurrences)
        .innerJoin(testResults, eq(failureOccurrences.resultId, testResults.id))
        .innerJoin(testRuns, eq(testResults.runId, testRuns.id))
        .where(eq(testRuns.projectId, projectId))
        .groupBy(testRuns.id)
        .orderBy(desc(testRuns.createdAt))
        .limit(50),
    ]);
    const status = {
      open: 0,
      new: 0,
      investigating: 0,
      resolved: 0,
      ignored: 0,
      all: 0,
    };
    for (const r of byStatus) {
      status[r.key] = r.n;
      status.all += r.n;
    }
    status.open = status.new + status.investigating;
    const classification: Record<string, number> = {
      all: 0,
      unclassified: 0,
      ...Object.fromEntries(FAILURE_CLASSES.map((c) => [c, 0])),
    };
    for (const r of byClass) {
      classification[r.key ?? 'unclassified'] = r.n;
      classification.all += r.n;
    }
    return { status, classification, runs };
  }

  async list(
    projectId: string,
    filters: ClusterFilters & { sort?: FailureSort },
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const where = this.conditions(projectId, filters);
    const order =
      filters.sort === 'occurrences'
        ? [desc(failureClusters.occurrences), desc(failureClusters.lastSeenAt)]
        : filters.sort === 'tests'
          ? [desc(TESTS_HIT), desc(failureClusters.lastSeenAt)]
          : [desc(failureClusters.lastSeenAt), desc(failureClusters.number)];

    const [rows, [{ total }]] = await Promise.all([
      db
        .select({
          id: failureClusters.id,
          projectId: failureClusters.projectId,
          number: failureClusters.number,
          title: failureClusters.title,
          errorMessage: failureClusters.errorMessage,
          stackTrace: failureClusters.stackTrace,
          classification: failureClusters.classification,
          classifiedBy: failureClusters.classifiedBy,
          confidence: failureClusters.confidence,
          status: failureClusters.status,
          evidence: failureClusters.evidence,
          hypotheses: failureClusters.hypotheses,
          investigationSteps: failureClusters.investigationSteps,
          fixes: failureClusters.fixes,
          aiJobId: failureClusters.aiJobId,
          occurrences: failureClusters.occurrences,
          firstSeenAt: failureClusters.firstSeenAt,
          lastSeenAt: failureClusters.lastSeenAt,
          assigneeId: failureClusters.assigneeId,
          assigneeName: users.name,
          assigneeEmail: users.email,
          resolvedBy: failureClusters.resolvedBy,
          resolvedAt: failureClusters.resolvedAt,
          updatedAt: failureClusters.updatedAt,
          regressedAt: failureClusters.regressedAt,
          regressions: failureClusters.regressions,
          passedSince: PASSED_SINCE,
        })
        .from(failureClusters)
        .leftJoin(users, eq(failureClusters.assigneeId, users.id))
        .where(where)
        .orderBy(...order)
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(failureClusters)
        .where(where),
    ]);

    const clusterIds = rows.map((r) => r.id);
    const [metaByCluster, bugsByCluster] = await Promise.all([
      this.occurrenceSummary(clusterIds, db),
      this.openBugs(clusterIds, db),
    ]);

    const items = rows.map((r) => {
      const meta = metaByCluster.get(r.id);
      return {
        ...this.formatCluster(r),
        affectedTests: meta?.affectedTests ?? 0,
        testCaseId: meta?.testCaseId ?? null,
        caseCode: meta?.caseCode ?? null,
        testTitle: meta?.testTitle ?? null,
        /** the runs it was seen in, newest first (at most 5) */
        runs: meta?.runs ?? [],
        runCount: meta?.runCount ?? 0,
        /** bugs reported for it and not closed: a known issue */
        bugs: bugsByCluster.get(r.id) ?? [],
        /** runs since it last failed in which its tests passed (3+ while open = likely fixed) */
        passedSince: r.passedSince,
      };
    });

    return { items, total };
  }

  async findById(projectId: string, clusterId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        id: failureClusters.id,
        projectId: failureClusters.projectId,
        number: failureClusters.number,
        title: failureClusters.title,
        errorMessage: failureClusters.errorMessage,
        stackTrace: failureClusters.stackTrace,
        classification: failureClusters.classification,
        classifiedBy: failureClusters.classifiedBy,
        confidence: failureClusters.confidence,
        status: failureClusters.status,
        evidence: failureClusters.evidence,
        hypotheses: failureClusters.hypotheses,
        investigationSteps: failureClusters.investigationSteps,
        investigationDone: failureClusters.investigationDone,
        fixes: failureClusters.fixes,
        aiJobId: failureClusters.aiJobId,
        occurrences: failureClusters.occurrences,
        firstSeenAt: failureClusters.firstSeenAt,
        lastSeenAt: failureClusters.lastSeenAt,
        assigneeId: failureClusters.assigneeId,
        assigneeName: users.name,
        assigneeEmail: users.email,
        resolvedBy: failureClusters.resolvedBy,
        resolvedAt: failureClusters.resolvedAt,
        updatedAt: failureClusters.updatedAt,
        regressedAt: failureClusters.regressedAt,
        regressions: failureClusters.regressions,
      })
      .from(failureClusters)
      .leftJoin(users, eq(failureClusters.assigneeId, users.id))
      .where(
        and(
          eq(failureClusters.projectId, projectId),
          eq(failureClusters.id, clusterId),
        ),
      )
      .limit(1);

    if (!row) return undefined;

    const meta = (await this.occurrenceSummary([row.id], db)).get(row.id);
    const relatedRuns = await this.relatedRunsForCluster(
      projectId,
      row.id,
      meta?.testCaseId ?? null,
      db,
    );

    return {
      ...this.formatCluster(row),
      affectedTests: meta?.affectedTests ?? 0,
      testCaseId: meta?.testCaseId ?? null,
      caseCode: meta?.caseCode ?? null,
      testTitle: meta?.testTitle ?? null,
      relatedRuns,
    };
  }

  async updateAnalysis(
    projectId: string,
    clusterId: string,
    patch: {
      title?: string;
      classification: FailureClass;
      confidence: number;
      evidence: EvidenceItem[];
      hypotheses: HypothesisItem[];
      investigationSteps: string[];
      fixes: FixItem[];
      aiJobId: string;
      /** a person chose the class: the AI explains it but does not change it */
      keepClassification?: boolean;
    },
    db: Executor = this.db,
  ) {
    await db
      .update(failureClusters)
      .set({
        ...(patch.title ? { title: patch.title } : {}),
        ...(patch.keepClassification
          ? {}
          : {
              classification: patch.classification,
              classifiedBy: 'ai' as const,
            }),
        confidence: patch.confidence,
        evidence: patch.evidence,
        hypotheses: patch.hypotheses,
        investigationSteps: patch.investigationSteps,
        // new steps: nothing of them has been checked yet
        investigationDone: [],
        fixes: patch.fixes,
        aiJobId: patch.aiJobId,
      })
      .where(
        and(
          eq(failureClusters.projectId, projectId),
          eq(failureClusters.id, clusterId),
        ),
      );
  }

  async updateCluster(
    projectId: string,
    clusterId: string,
    userId: string,
    patch: {
      status?: FailureStatus;
      classification?: FailureClass;
      investigationDone?: number[];
      assigneeId?: string | null;
    },
    db: Executor = this.db,
  ) {
    const updates: Record<string, unknown> = {};
    if (patch.status !== undefined) {
      updates.status = patch.status;
      if (patch.status === 'resolved') {
        updates.resolvedBy = userId;
        updates.resolvedAt = sql`now()`;
      } else {
        updates.resolvedBy = null;
        updates.resolvedAt = null;
      }
    }
    if (patch.investigationDone !== undefined)
      updates.investigationDone = patch.investigationDone;
    if (patch.classification !== undefined) {
      updates.classification = patch.classification;
      updates.classifiedBy = 'user';
    }
    if (patch.assigneeId !== undefined) {
      updates.assigneeId = patch.assigneeId;
    }

    if (Object.keys(updates).length > 0) {
      await db
        .update(failureClusters)
        .set(updates)
        .where(
          and(
            eq(failureClusters.projectId, projectId),
            eq(failureClusters.id, clusterId),
          ),
        );
    }
    return this.findById(projectId, clusterId, db);
  }

  async contextForAi(
    projectId: string,
    clusterId: string,
    db: Executor = this.db,
  ) {
    const occRows = await db
      .select({
        resultId: testResults.id,
        title: testResults.title,
        caseCode: testResults.caseCode,
        errorMessage: testResults.errorMessage,
        stackTrace: testResults.stackTrace,
        stdout: testResults.stdout,
        testCaseId: testResults.testCaseId,
        filePath: testResults.filePath,
        line: testResults.line,
        browser: testResults.browser,
        retries: testResults.retries,
        runId: testRuns.id,
        runNumber: testRuns.number,
        environment: testRuns.environment,
        branch: testRuns.branch,
        commitSha: testRuns.commitSha,
      })
      .from(failureOccurrences)
      .innerJoin(testResults, eq(failureOccurrences.resultId, testResults.id))
      .innerJoin(testRuns, eq(testResults.runId, testRuns.id))
      .where(
        and(
          eq(failureOccurrences.clusterId, clusterId),
          eq(testResults.projectId, projectId),
        ),
      )
      .orderBy(desc(testRuns.createdAt))
      .limit(5);
    return occRows;
  }

  /** The last results of one test (by test case, else by title), newest first: did it pass before? */
  testHistory(
    projectId: string,
    test: { testCaseId: string | null; title: string },
    db: Executor = this.db,
  ) {
    return db
      .select({
        status: testResults.status,
        runNumber: testRuns.number,
        branch: testRuns.branch,
        commitSha: testRuns.commitSha,
        at: testResults.createdAt,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testResults.runId, testRuns.id))
      .where(
        and(
          eq(testResults.projectId, projectId),
          test.testCaseId
            ? eq(testResults.testCaseId, test.testCaseId)
            : and(
                isNull(testResults.testCaseId),
                eq(testResults.title, test.title),
              ),
          inArray(testResults.status, [
            'passed',
            'failed',
            'flaky',
            'blocked',
            'skipped',
          ]),
        ),
      )
      .orderBy(desc(testResults.createdAt))
      .limit(12);
  }

  /** The steps Playwright reported for a result (what was done before it broke). */
  stepsOf(resultId: string, db: Executor = this.db) {
    return db
      .select({
        action: resultSteps.action,
        status: resultSteps.status,
        actual: resultSteps.actual,
      })
      .from(resultSteps)
      .where(eq(resultSteps.resultId, resultId))
      .orderBy(resultSteps.position)
      .limit(40);
  }

  /** The failure screenshot and the page snapshot (error-context.md) of a result, if it has them. */
  async evidenceFiles(resultId: string, db: Executor = this.db) {
    const rows = await db
      .select({
        name: resultAttachments.name,
        kind: resultAttachments.kind,
        key: resultAttachments.storageKey,
        contentType: resultAttachments.contentType,
        size: resultAttachments.sizeBytes,
      })
      .from(resultAttachments)
      .where(eq(resultAttachments.resultId, resultId))
      .orderBy(desc(resultAttachments.createdAt));
    return {
      screenshot: rows.find(
        (r) => r.contentType === 'image/png' && r.kind === 'screenshot',
      ),
      snapshot: rows.find(
        (r) => r.name === 'error-context.md' || r.kind === 'dom_snapshot',
      ),
    };
  }

  private async openBugs(clusterIds: string[], db: Executor) {
    const map = new Map<
      string,
      { id: string; code: string; status: string }[]
    >();
    if (!clusterIds.length) return map;
    const rows = await db
      .select({
        clusterId: bugs.failureClusterId,
        id: bugs.id,
        number: bugs.number,
        status: bugs.status,
      })
      .from(bugs)
      .where(
        and(
          inArray(bugs.failureClusterId, clusterIds),
          inArray(bugs.status, ['open', 'in_progress', 'resolved']),
        ),
      )
      .orderBy(desc(bugs.number));
    for (const r of rows) {
      const list = map.get(r.clusterId!) ?? [];
      list.push({ id: r.id, code: `BUG-${r.number}`, status: r.status });
      map.set(r.clusterId!, list);
    }
    return map;
  }

  private async occurrenceSummary(clusterIds: string[], db: Executor) {
    const map = new Map<
      string,
      {
        affectedTests: number;
        testCaseId: string | null;
        caseCode: string | null;
        testTitle: string | null;
        runs: { id: string; number: number; name: string }[];
        runCount: number;
      }
    >();
    if (clusterIds.length === 0) return map;

    const rows = await db
      .select({
        clusterId: failureOccurrences.clusterId,
        testCaseId: testResults.testCaseId,
        caseCode: testResults.caseCode,
        title: testResults.title,
        runId: testRuns.id,
        runNumber: testRuns.number,
        runName: testRuns.name,
        runAt: testRuns.createdAt,
      })
      .from(failureOccurrences)
      .innerJoin(testResults, eq(failureOccurrences.resultId, testResults.id))
      .innerJoin(testRuns, eq(testResults.runId, testRuns.id))
      .where(inArray(failureOccurrences.clusterId, clusterIds))
      .orderBy(desc(testRuns.createdAt));

    const sets = new Map<string, Set<string>>();
    type RunRef = { id: string; number: number; name: string };
    const runsOf = new Map<string, Map<string, RunRef>>();
    for (const r of rows) {
      let runs = runsOf.get(r.clusterId);
      if (!runs) runsOf.set(r.clusterId, (runs = new Map<string, RunRef>()));
      if (!runs.has(r.runId))
        runs.set(r.runId, {
          id: r.runId,
          number: r.runNumber,
          name: r.runName,
        });
      let s = sets.get(r.clusterId);
      if (!s) {
        s = new Set<string>();
        sets.set(r.clusterId, s);
      }
      s.add(r.testCaseId ?? r.title);
      if (!map.has(r.clusterId)) {
        map.set(r.clusterId, {
          affectedTests: 1,
          testCaseId: r.testCaseId,
          caseCode: r.caseCode,
          testTitle: r.title,
          runs: [],
          runCount: 0,
        });
      }
    }
    for (const [cid, runs] of runsOf) {
      const entry = map.get(cid);
      if (!entry) continue;
      entry.runs = [...runs.values()].slice(0, 5);
      entry.runCount = runs.size;
    }
    for (const [cid, s] of sets) {
      const entry = map.get(cid);
      if (entry) entry.affectedTests = s.size;
    }
    return map;
  }

  private async relatedRunsForCluster(
    projectId: string,
    clusterId: string,
    primaryCaseId: string | null,
    db: Executor,
  ) {
    // Runs where this cluster occurred + recent runs of the primary test case (to show pass→fail boundary).
    const occRuns = await db
      .select({
        runId: testRuns.id,
        number: testRuns.number,
        name: testRuns.name,
        status: testResults.status,
        environment: testRuns.environment,
        branch: testRuns.branch,
        createdAt: testRuns.createdAt,
      })
      .from(failureOccurrences)
      .innerJoin(testResults, eq(failureOccurrences.resultId, testResults.id))
      .innerJoin(testRuns, eq(testResults.runId, testRuns.id))
      .where(eq(failureOccurrences.clusterId, clusterId))
      .orderBy(desc(testRuns.createdAt))
      .limit(10);

    const byRun = new Map(occRuns.map((r) => [r.runId, r]));

    if (primaryCaseId) {
      const caseRuns = await db
        .select({
          runId: testRuns.id,
          number: testRuns.number,
          name: testRuns.name,
          status: testResults.status,
          environment: testRuns.environment,
          branch: testRuns.branch,
          createdAt: testRuns.createdAt,
        })
        .from(testResults)
        .innerJoin(testRuns, eq(testResults.runId, testRuns.id))
        .where(
          and(
            eq(testResults.projectId, projectId),
            eq(testResults.testCaseId, primaryCaseId),
          ),
        )
        .orderBy(desc(testRuns.createdAt))
        .limit(10);

      for (const r of caseRuns) {
        if (!byRun.has(r.runId)) byRun.set(r.runId, r);
      }
    }

    return [...byRun.values()]
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, 10)
      .map((r) => ({
        ...r,
        code: `RUN-${r.number}`,
      }));
  }

  private formatCluster(row: {
    id: string;
    projectId: string;
    number: number;
    title: string;
    errorMessage: string;
    stackTrace: string | null;
    classification: FailureClass | null;
    classifiedBy: 'ai' | 'user' | null;
    confidence: number | null;
    status: FailureStatus;
    evidence: unknown;
    hypotheses: unknown;
    investigationSteps: unknown;
    investigationDone?: number[];
    fixes: unknown;
    aiJobId: string | null;
    occurrences: number;
    firstSeenAt: string;
    lastSeenAt: string;
    assigneeId: string | null;
    assigneeName: string | null;
    assigneeEmail: string | null;
    resolvedBy: string | null;
    resolvedAt: string | null;
    updatedAt: string;
    regressedAt?: string | null;
    regressions?: number;
  }) {
    return {
      id: row.id,
      projectId: row.projectId,
      number: row.number,
      code: `FA-${row.number}`,
      title: row.title,
      errorMessage: row.errorMessage,
      stackTrace: row.stackTrace ?? '',
      classification: row.classification,
      classifiedBy: row.classifiedBy,
      confidence:
        row.confidence !== null ? Math.round(row.confidence * 100) : null,
      status: row.status,
      evidence: (row.evidence ?? []) as EvidenceItem[],
      hypotheses: (row.hypotheses ?? []) as HypothesisItem[],
      investigationSteps: (row.investigationSteps ?? []) as string[],
      investigationDone: row.investigationDone ?? [],
      fixes: (row.fixes ?? []) as FixItem[],
      aiJobId: row.aiJobId,
      occurrences: row.occurrences,
      firstSeenAt: row.firstSeenAt,
      lastSeenAt: row.lastSeenAt,
      assignee: row.assigneeId
        ? {
            id: row.assigneeId,
            name: row.assigneeName ?? '',
            email: row.assigneeEmail ?? '',
          }
        : null,
      resolvedBy: row.resolvedBy,
      resolvedAt: row.resolvedAt,
      updatedAt: row.updatedAt,
      /** last time a resolved cluster failed again (null = never), and how many times */
      regressedAt: row.regressedAt ?? null,
      regressions: row.regressions ?? 0,
    };
  }
}
