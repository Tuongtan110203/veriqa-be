import { Injectable } from '@nestjs/common';
import {
  type AnyColumn,
  type SQL,
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  not,
  sql,
} from 'drizzle-orm';
import { isSetup } from '../../../common/setup-results';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  projects,
  suites,
  testCases,
  testResults,
  testRuns,
} from '../../../db/schema';

/** Results counted as executed (the same set as the pass rate). */
const EXECUTED = ['passed', 'failed', 'flaky', 'blocked'] as const;

const countOf = (status: (typeof EXECUTED)[number]) =>
  sql<number>`count(*) filter (where ${testResults.status} = ${status})::int`;

/**
 * The test file from its repository on. Playwright reports absolute paths, so the same test has one path on GitHub
 * and another on a laptop: cut the runner's checkout folder, else everything before the first usual test folder.
 * The `??` comes first on purpose: Postgres takes the whole pattern as shortest-match from it.
 */
const repoPath = sql`regexp_replace(
  regexp_replace(translate(${testResults.filePath}, chr(92), '/'), '^/home/runner/work/[^/]+/[^/]+/', ''),
  '^(?:[A-Za-z]:)??/(?:[^/]+/)*?(tests?|e2e|specs?|__tests__|cypress|playwright|src|apps|packages)/', '\\1/')`;

/** Read-only queries behind one project's Reports & Analytics page. Windows go by the run's start, as the overview. */
@Injectable()
export class ProjectQualityRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  suites(projectId: string, db: Executor = this.db) {
    return db
      .select({ id: suites.id, parentId: suites.parentId, name: suites.name })
      .from(suites)
      .where(eq(suites.projectId, projectId))
      .orderBy(asc(suites.position), asc(suites.name));
  }

  /** Live test cases per suite (null = in no suite). */
  casesBySuite(projectId: string, db: Executor = this.db) {
    return db
      .select({
        suiteId: testCases.suiteId,
        testCases: sql<number>`count(*)::int`,
        automated: sql<number>`count(*) filter (where ${testCases.automated})::int`,
      })
      .from(testCases)
      .where(
        and(eq(testCases.projectId, projectId), isNull(testCases.deletedAt)),
      )
      .groupBy(testCases.suiteId);
  }

  /** Executed results per suite; `linked` is false for results without a live test case, `setup` for steps that are no tests. */
  resultsBySuite(projectId: string, sinceIso: string, db: Executor = this.db) {
    const linked = sql<boolean>`(${testCases.id} is not null)`;
    return db
      .select({
        suiteId: testCases.suiteId,
        linked,
        setup: isSetup,
        passed: countOf('passed'),
        failed: countOf('failed'),
        flaky: countOf('flaky'),
        blocked: countOf('blocked'),
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testRuns.id, testResults.runId))
      .leftJoin(
        testCases,
        and(
          eq(testCases.id, testResults.testCaseId),
          isNull(testCases.deletedAt),
        ),
      )
      .where(this.inWindow(projectId, sinceIso))
      .groupBy(testCases.suiteId, linked, isSetup);
  }

  /** Tests that failed most often. CI tests without a test case are told apart by title and file. */
  topFailing(
    projectId: string,
    sinceIso: string,
    limit: number,
    db: Executor = this.db,
  ) {
    const failures = sql<number>`count(*) filter (where ${testResults.status} = 'failed')::int`;
    const lastFailed = sql<string>`max(${testRuns.createdAt}) filter (where ${testResults.status} = 'failed')`;
    const looseTitle = sql`case when ${testCases.id} is null then ${testResults.title} end`;
    const looseFile = sql<
      string | null
    >`case when ${testCases.id} is null then ${repoPath} end`;
    return db
      .select({
        testCaseId: testCases.id,
        code: sql<
          string | null
        >`case when ${testCases.id} is not null then ${projects.key} || ${testCases.number} end`,
        title: sql<string>`coalesce(${testCases.title}, ${looseTitle})`,
        filePath: looseFile,
        failures,
        executed: sql<number>`count(*)::int`,
        lastFailedAt: lastFailed,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testRuns.id, testResults.runId))
      .innerJoin(projects, eq(projects.id, testResults.projectId))
      .leftJoin(
        testCases,
        and(
          eq(testCases.id, testResults.testCaseId),
          isNull(testCases.deletedAt),
        ),
      )
      .where(and(this.inWindow(projectId, sinceIso), not(isSetup)))
      .groupBy(testCases.id, projects.key, looseTitle, looseFile)
      .having(sql`${failures} > 0`)
      .orderBy(desc(failures), desc(lastFailed))
      .limit(limit);
  }

  /** The tests behind the results that belong to no live test case: setup steps, or all the others. */
  loose(
    projectId: string,
    sinceIso: string,
    setup: boolean,
    limit: number,
    db: Executor = this.db,
  ) {
    const file = sql<string | null>`${repoPath}`;
    const latest = <T>(value: SQL | AnyColumn) =>
      sql<T>`(array_agg(${value} order by ${testRuns.createdAt} desc, ${testResults.id} desc))[1]`;
    const failed = countOf('failed');
    return db
      .select({
        title: testResults.title,
        filePath: file,
        executed: sql<number>`count(*)::int`,
        passed: countOf('passed'),
        failed,
        /** it had a test case, which was deleted */
        caseDeleted: sql<boolean>`bool_or(${testResults.testCaseId} is not null)`,
        lastStatus: latest<(typeof EXECUTED)[number]>(
          sql`${testResults.status}::text`,
        ),
        lastRunId: latest<string>(testRuns.id),
        lastRunNumber: latest<number>(testRuns.number),
        // before the limit
        total: sql<number>`count(*) over ()::int`,
      })
      .from(testResults)
      .innerJoin(testRuns, eq(testRuns.id, testResults.runId))
      .leftJoin(
        testCases,
        and(
          eq(testCases.id, testResults.testCaseId),
          isNull(testCases.deletedAt),
        ),
      )
      .where(
        and(
          this.inWindow(projectId, sinceIso),
          isNull(testCases.id),
          setup ? isSetup : not(isSetup),
        ),
      )
      .groupBy(testResults.title, file)
      .orderBy(desc(failed), desc(sql`count(*)`), asc(testResults.title))
      .limit(limit);
  }

  private inWindow(projectId: string, sinceIso: string) {
    return and(
      eq(testResults.projectId, projectId),
      inArray(testResults.status, [...EXECUTED]),
      // quarantined tests are not in the run counters either
      eq(testResults.quarantined, false),
      gte(testRuns.createdAt, sinceIso),
    );
  }
}
