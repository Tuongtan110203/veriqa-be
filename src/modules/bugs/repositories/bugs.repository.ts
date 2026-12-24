import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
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
  bugAttachments,
  bugComments,
  bugs,
  failureClusters,
  failureOccurrences,
  projects,
  resultAttachments,
  resultSteps,
  testCases,
  testResults,
  testRuns,
  testSteps,
  users,
} from '../../../db/schema';
import type { BugSeverity, BugStatus } from '../dto/bugs.dto';

const b = bugs;
const assignee = alias(users, 'assignee');
const reporter = alias(users, 'reporter');
const qa = alias(users, 'qa');

export type BugFilters = {
  q?: string;
  status?: BugStatus[];
  severity?: BugSeverity;
  /** null = no developer */
  assigneeId?: string | null;
  /** developer or QA */
  mineId?: string;
  resultId?: string;
  clusterId?: string;
  testCaseId?: string;
  snapshotId?: string;
};

export const BUG_GROUPS = [
  'status',
  'severity',
  'priority',
  'assignee',
] as const;
export type BugGroup = (typeof BUG_GROUPS)[number];

@Injectable()
export class BugsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private columns() {
    return {
      id: b.id,
      projectId: b.projectId,
      number: b.number,
      code: sql<string>`'BUG-' || ${b.number}`,
      title: b.title,
      severity: b.severity,
      priority: b.priority,
      status: b.status,
      resolution: b.resolution,
      foundInVersion: b.foundInVersion,
      fixedInVersion: b.fixedInVersion,
      environment: b.environment,
      assignee: { id: assignee.id, name: assignee.name, color: assignee.color },
      reporter: { id: reporter.id, name: reporter.name, color: reporter.color },
      qaAssignee: { id: qa.id, name: qa.name, color: qa.color },
      testCaseId: b.testCaseId,
      testCaseCode: sql<
        string | null
      >`case when ${testCases.number} is null then null else ${projects.key} || ${testCases.number} end`,
      runId: b.runId,
      runNumber: testRuns.number,
      resultId: b.resultId,
      failureClusterId: b.failureClusterId,
      // the Jira / Linear issue it was pushed to or imported from
      externalProvider: b.externalProvider,
      externalIssueKey: b.externalIssueKey,
      externalIssueUrl: b.externalIssueUrl,
      externalStatus: b.externalStatus,
      resolvedAt: b.resolvedAt,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
    };
  }

  private query<T extends Record<string, unknown>>(columns: T, db: Executor) {
    return db
      .select(columns as never)
      .from(b)
      .innerJoin(projects, eq(projects.id, b.projectId))
      .leftJoin(assignee, eq(assignee.id, b.assigneeId))
      .leftJoin(reporter, eq(reporter.id, b.reporterId))
      .leftJoin(qa, eq(qa.id, b.qaAssigneeId))
      .leftJoin(testCases, eq(testCases.id, b.testCaseId))
      .leftJoin(testRuns, eq(testRuns.id, b.runId));
  }

  async list(
    projectId: string,
    f: BugFilters,
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const where = this.where(projectId, f);
    type Row = Awaited<ReturnType<BugsRepository['find']>>;
    const [items, [{ total }]] = await Promise.all([
      this.query(this.columns(), db)
        .where(where)
        .orderBy(desc(b.number))
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(b)
        .where(where),
    ]);
    return { items: items as NonNullable<Row>[], total };
  }

  /** How many bugs match, split by one field (`assignee` = the developer's email). */
  async countBy(
    projectId: string,
    f: BugFilters,
    by: BugGroup,
    db: Executor = this.db,
  ) {
    const where = this.where(projectId, f);
    const key = {
      status: sql<string | null>`${b.status}::text`,
      severity: sql<string | null>`${b.severity}::text`,
      priority: sql<string | null>`${b.priority}::text`,
      assignee: sql<string | null>`${assignee.email}::text`,
    }[by];
    const n = sql<number>`count(*)::int`;
    const [rows, [{ total }]] = await Promise.all([
      db
        .select({ key, n })
        .from(b)
        .leftJoin(assignee, eq(assignee.id, b.assigneeId))
        .where(where)
        .groupBy(key),
      db
        .select({ total: n })
        .from(b)
        .leftJoin(assignee, eq(assignee.id, b.assigneeId))
        .where(where),
    ]);
    return { total, rows };
  }

  private where(projectId: string, f: BugFilters) {
    const w: (SQL | undefined)[] = [eq(b.projectId, projectId)];
    if (f.status?.length) w.push(inArray(b.status, f.status));
    if (f.severity) w.push(eq(b.severity, f.severity));
    if (f.assigneeId === null) w.push(isNull(b.assigneeId));
    else if (f.assigneeId) w.push(eq(b.assigneeId, f.assigneeId));
    if (f.mineId)
      w.push(or(eq(b.assigneeId, f.mineId), eq(b.qaAssigneeId, f.mineId)));
    if (f.resultId) w.push(eq(b.resultId, f.resultId));
    if (f.clusterId) w.push(eq(b.failureClusterId, f.clusterId));
    if (f.testCaseId) w.push(eq(b.testCaseId, f.testCaseId));
    if (f.snapshotId) w.push(eq(b.visualSnapshotId, f.snapshotId));
    if (f.q) {
      const like = `%${f.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      w.push(
        or(
          ilike(b.title, like),
          sql`'BUG-' || ${b.number}::text ilike ${like}`,
        ),
      );
    }
    return and(...w);
  }

  async find(projectId: string, bugId: string, db: Executor = this.db) {
    const columns = {
      ...this.columns(),
      description: b.description,
      stepsToReproduce: b.stepsToReproduce,
      expectedResult: b.expectedResult,
      actualResult: b.actualResult,
    };
    const rows = await db
      .select(columns)
      .from(b)
      .innerJoin(projects, eq(projects.id, b.projectId))
      .leftJoin(assignee, eq(assignee.id, b.assigneeId))
      .leftJoin(reporter, eq(reporter.id, b.reporterId))
      .leftJoin(qa, eq(qa.id, b.qaAssigneeId))
      .leftJoin(testCases, eq(testCases.id, b.testCaseId))
      .leftJoin(testRuns, eq(testRuns.id, b.runId))
      .where(and(eq(b.projectId, projectId), eq(b.id, bugId)))
      .limit(1);
    return rows[0];
  }

  async create(
    values: Omit<typeof bugs.$inferInsert, 'number'>,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(b)
      .values({
        ...values,
        number: sql`next_project_number(${values.projectId}::uuid, 'bug')`,
      })
      .returning({ id: b.id });
    return row.id;
  }

  async update(
    bugId: string,
    values: Partial<typeof bugs.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(b).set(values).where(eq(b.id, bugId));
  }

  async delete(bugId: string, db: Executor = this.db) {
    await db.delete(b).where(eq(b.id, bugId));
  }

  // ── what a bug can be linked to (always checked against the project) ──

  async findResult(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        id: testResults.id,
        runId: testResults.runId,
        testCaseId: testResults.testCaseId,
        title: testResults.title,
        caseCode: testResults.caseCode,
        errorMessage: testResults.errorMessage,
        stackTrace: testResults.stackTrace,
        actualResult: testResults.actualResult,
        preconditions: testResults.preconditions,
        environment: testRuns.environment,
        runNumber: testRuns.number,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testRuns.id, testResults.runId))
      .where(and(eq(testResults.projectId, projectId), eq(testResults.id, id)))
      .limit(1);
    return row;
  }

  async findCluster(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        id: failureClusters.id,
        number: failureClusters.number,
        title: failureClusters.title,
        errorMessage: failureClusters.errorMessage,
        stackTrace: failureClusters.stackTrace,
      })
      .from(failureClusters)
      .where(
        and(
          eq(failureClusters.projectId, projectId),
          eq(failureClusters.id, id),
        ),
      )
      .limit(1);
    return row;
  }

  async testCaseExists(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select({ id: testCases.id })
      .from(testCases)
      .where(
        and(
          eq(testCases.projectId, projectId),
          eq(testCases.id, id),
          isNull(testCases.deletedAt),
        ),
      )
      .limit(1);
    return !!row;
  }

  resultSteps(resultId: string, db: Executor = this.db) {
    return db
      .select({
        action: resultSteps.action,
        data: resultSteps.data,
        expected: resultSteps.expected,
        status: resultSteps.status,
        actual: resultSteps.actual,
      })
      .from(resultSteps)
      .where(eq(resultSteps.resultId, resultId))
      .orderBy(asc(resultSteps.position));
  }

  caseSteps(testCaseId: string, db: Executor = this.db) {
    return db
      .select({
        action: testSteps.action,
        data: testSteps.data,
        expected: testSteps.expected,
        preconditions: testCases.preconditions,
      })
      .from(testSteps)
      .innerJoin(testCases, eq(testCases.id, testSteps.testCaseId))
      .where(eq(testSteps.testCaseId, testCaseId))
      .orderBy(asc(testSteps.position));
  }

  /** The latest failed test of a cluster. */
  async clusterResultId(clusterId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ id: testResults.id })
      .from(failureOccurrences)
      .innerJoin(testResults, eq(testResults.id, failureOccurrences.resultId))
      .where(eq(failureOccurrences.clusterId, clusterId))
      .orderBy(desc(testResults.createdAt), desc(testResults.id))
      .limit(1);
    return row?.id;
  }

  resultFiles(resultId: string, db: Executor = this.db) {
    return db
      .select({
        kind: resultAttachments.kind,
        name: resultAttachments.name,
        storageKey: resultAttachments.storageKey,
        contentType: resultAttachments.contentType,
        size: sql<number>`${resultAttachments.sizeBytes}::int`,
      })
      .from(resultAttachments)
      .where(eq(resultAttachments.resultId, resultId))
      .orderBy(asc(resultAttachments.createdAt));
  }

  // ── evidence ──

  attachments(bugId: string, db: Executor = this.db) {
    return db
      .select({
        id: bugAttachments.id,
        kind: bugAttachments.kind,
        name: bugAttachments.name,
        contentType: bugAttachments.contentType,
        size: sql<number>`${bugAttachments.sizeBytes}::int`,
        uploadedBy: { id: users.id, name: users.name, color: users.color },
        createdAt: bugAttachments.createdAt,
      })
      .from(bugAttachments)
      .leftJoin(users, eq(users.id, bugAttachments.uploadedBy))
      .where(eq(bugAttachments.bugId, bugId))
      .orderBy(asc(bugAttachments.createdAt), asc(bugAttachments.id));
  }

  async findAttachment(bugId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(bugAttachments)
      .where(and(eq(bugAttachments.bugId, bugId), eq(bugAttachments.id, id)))
      .limit(1);
    return row;
  }

  async addAttachment(
    values: typeof bugAttachments.$inferInsert,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(bugAttachments)
      .values(values)
      .returning({ id: bugAttachments.id });
    return row.id;
  }

  async deleteAttachment(id: string, db: Executor = this.db) {
    await db.delete(bugAttachments).where(eq(bugAttachments.id, id));
  }

  async attachmentKeys(bugId: string, db: Executor = this.db) {
    const rows = await db
      .select({ key: bugAttachments.storageKey })
      .from(bugAttachments)
      .where(eq(bugAttachments.bugId, bugId));
    return rows.map((r) => r.key);
  }

  // ── comments ──

  comments(bugId: string, db: Executor = this.db) {
    return db
      .select({
        id: bugComments.id,
        body: bugComments.body,
        author: { id: users.id, name: users.name, color: users.color },
        /** a comment copied from Jira: the name of whoever wrote it there */
        externalAuthor: bugComments.externalAuthor,
        createdAt: bugComments.createdAt,
      })
      .from(bugComments)
      .leftJoin(users, eq(users.id, bugComments.authorId))
      .where(eq(bugComments.bugId, bugId))
      .orderBy(asc(bugComments.createdAt), asc(bugComments.id));
  }

  async findComment(bugId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select({ id: bugComments.id, authorId: bugComments.authorId })
      .from(bugComments)
      .where(and(eq(bugComments.bugId, bugId), eq(bugComments.id, id)))
      .limit(1);
    return row;
  }

  async addComment(
    bugId: string,
    authorId: string,
    body: string,
    db: Executor = this.db,
  ) {
    await db.insert(bugComments).values({ bugId, authorId, body });
  }

  async deleteComment(id: string, db: Executor = this.db) {
    await db.delete(bugComments).where(eq(bugComments.id, id));
  }
}
