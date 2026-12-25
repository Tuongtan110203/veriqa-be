import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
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

  /** Executed results per suite; `linked` is false for results without a live test case. */
  resultsBySuite(projectId: string, sinceIso: string, db: Executor = this.db) {
    const linked = sql<boolean>`(${testCases.id} is not null)`;
    return db
      .select({
        suiteId: testCases.suiteId,
        linked,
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
      .groupBy(testCases.suiteId, linked);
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
      .where(this.inWindow(projectId, sinceIso))
      .groupBy(testCases.id, projects.key, looseTitle, looseFile)
      .having(sql`${failures} > 0`)
      .orderBy(desc(failures), desc(lastFailed))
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
