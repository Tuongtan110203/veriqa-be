import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  projects,
  pullRequests,
  scripts,
  scriptTestCases,
  testCases,
  testRuns,
  testSteps,
  users,
} from '../../../db/schema';

const s = scripts;
const caseCode = sql<string>`${projects.key} || '-' || ${testCases.number}`;

@Injectable()
export class ScriptsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private columns() {
    return {
      id: s.id,
      projectId: s.projectId,
      path: s.path,
      status: s.status,
      lineCount: sql<number>`coalesce(${s.lineCount}, 0)`,
      lastResult: s.lastResult,
      author: { id: users.id, name: users.name, color: users.color },
      approvedAt: s.approvedAt,
      pullRequest: {
        id: pullRequests.id,
        repo: pullRequests.repo,
        number: pullRequests.number,
        url: pullRequests.url,
        state: pullRequests.state,
        branch: pullRequests.branch,
      },
      lastRun: {
        id: testRuns.id,
        number: testRuns.number,
        status: testRuns.status,
        passed: testRuns.passed,
        failed: testRuns.failed,
        ciUrl: testRuns.ciUrl,
      },
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }

  list(projectId: string, db: Executor = this.db) {
    return db
      .select(this.columns())
      .from(s)
      .leftJoin(users, eq(users.id, s.authorId))
      .leftJoin(pullRequests, eq(pullRequests.id, s.pullRequestId))
      .leftJoin(testRuns, eq(testRuns.id, s.lastRunId))
      .where(eq(s.projectId, projectId))
      .orderBy(asc(s.path));
  }

  async find(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        ...this.columns(),
        content: s.content,
        notes: s.notes,
        contextFiles: s.contextFiles,
        supportFiles: s.supportFiles,
        baseHash: s.baseHash,
        sentHash: s.sentHash,
      })
      .from(s)
      .leftJoin(users, eq(users.id, s.authorId))
      .leftJoin(pullRequests, eq(pullRequests.id, s.pullRequestId))
      .leftJoin(testRuns, eq(testRuns.id, s.lastRunId))
      .where(and(eq(s.projectId, projectId), eq(s.id, id)))
      .limit(1);
    return row;
  }

  /** The cases each of these scripts automates. */
  casesOf(scriptIds: string[], db: Executor = this.db) {
    return db
      .select({
        scriptId: scriptTestCases.scriptId,
        id: testCases.id,
        code: caseCode,
        title: testCases.title,
      })
      .from(scriptTestCases)
      .innerJoin(testCases, eq(testCases.id, scriptTestCases.testCaseId))
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .where(inArray(scriptTestCases.scriptId, scriptIds))
      .orderBy(asc(testCases.number));
  }

  async pathTaken(
    projectId: string,
    path: string,
    db: Executor = this.db,
  ): Promise<boolean> {
    const [row] = await db
      .select({ id: s.id })
      .from(s)
      .where(and(eq(s.projectId, projectId), eq(s.path, path)))
      .limit(1);
    return !!row;
  }

  /** Live cases of the project with what a script needs from them. */
  async casesForScript(
    projectId: string,
    ids: string[],
    db: Executor = this.db,
  ) {
    const cases = await db
      .select({
        id: testCases.id,
        code: caseCode,
        title: testCases.title,
        preconditions: testCases.preconditions,
        body: testCases.body,
      })
      .from(testCases)
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .where(
        and(
          eq(testCases.projectId, projectId),
          inArray(testCases.id, ids),
          isNull(testCases.deletedAt),
        ),
      )
      .orderBy(asc(testCases.number));
    if (!cases.length) return [];
    const steps = await db
      .select()
      .from(testSteps)
      .where(inArray(testSteps.testCaseId, ids))
      .orderBy(asc(testSteps.position));
    return cases.map((c) => ({
      ...c,
      steps: steps.filter((x) => x.testCaseId === c.id),
    }));
  }

  /** Merged into the repository: the cases it covers are automated now. */
  async markAutomated(scriptId: string, db: Executor = this.db) {
    await db
      .update(testCases)
      .set({ automated: true })
      .where(
        inArray(
          testCases.id,
          db
            .select({ id: scriptTestCases.testCaseId })
            .from(scriptTestCases)
            .where(eq(scriptTestCases.scriptId, scriptId)),
        ),
      );
  }

  async create(
    values: typeof scripts.$inferInsert,
    caseIds: string[],
    db: Executor = this.db,
  ) {
    const [row] = await db.insert(s).values(values).returning({ id: s.id });
    await db
      .insert(scriptTestCases)
      .values(caseIds.map((testCaseId) => ({ scriptId: row.id, testCaseId })));
    return row.id;
  }

  async update(
    id: string,
    values: Partial<typeof scripts.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(s).set(values).where(eq(s.id, id));
  }

  async delete(id: string, db: Executor = this.db) {
    await db.delete(s).where(eq(s.id, id));
  }

  async addPull(
    values: typeof pullRequests.$inferInsert,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(pullRequests)
      .values(values)
      .returning({ id: pullRequests.id });
    return row.id;
  }

  async updatePull(
    id: string,
    values: Partial<typeof pullRequests.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db.update(pullRequests).set(values).where(eq(pullRequests.id, id));
  }

  /** The script a generation job produced. */
  async idOfJob(jobId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ id: s.id })
      .from(s)
      .where(eq(s.aiJobId, jobId))
      .limit(1);
    return row?.id;
  }
}
