import { Injectable } from '@nestjs/common';
import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  or,
  sql,
} from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { suites, testCaseRevisions, testCases } from '../../../db/schema';

const SOURCE = 'testomatio';
const s = suites;
const c = testCases;

/** What the suites and test cases of a project have to do with Testomat.io. */
@Injectable()
export class TestomatLinksRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** One import (or linking) at a time per project; released with the transaction. */
  async lock(projectId: string, tx: Executor) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`testomat:${projectId}`}, 0))`,
    );
  }

  /** Testomat.io suite id → Veriqa suite id. */
  async linkedSuites(projectId: string, db: Executor = this.db) {
    const rows = await db
      .select({ id: s.id, testomatId: s.testomatId })
      .from(s)
      .where(and(eq(s.projectId, projectId), isNotNull(s.testomatId)));
    return new Map(rows.map((r) => [r.testomatId!, r.id]));
  }

  /** Suites an import made before links were kept, oldest first. */
  unlinkedImports(projectId: string, db: Executor = this.db) {
    return db
      .select({
        id: s.id,
        parentId: s.parentId,
        name: s.name,
        description: s.description,
      })
      .from(s)
      .where(
        and(
          eq(s.projectId, projectId),
          isNull(s.testomatId),
          like(s.description, 'Imported from Testomat.io%'),
        ),
      )
      .orderBy(s.createdAt, s.id);
  }

  async linkSuite(id: string, testomatId: string, db: Executor = this.db) {
    await db.update(s).set({ testomatId }).where(eq(s.id, id));
  }

  /**
   * The cases an old import put into these suites. It made both in one transaction, so they carry the same creation
   * time; cases somebody added later do not.
   */
  async linkCasesOf(suiteIds: string[], db: Executor = this.db) {
    if (!suiteIds.length) return;
    await db
      .update(c)
      .set({
        testomatSuiteId: sql`(select x.testomat_id from suites x where x.id = "test_cases"."suite_id")`,
      })
      .where(
        and(
          inArray(c.suiteId, suiteIds),
          isNull(c.testomatSuiteId),
          isNull(c.externalSource),
          sql`"test_cases"."created_at" = (select x.created_at from suites x where x.id = "test_cases"."suite_id")`,
        ),
      );
  }

  /** Live cases per Testomat.io suite. */
  async importedCounts(projectId: string, db: Executor = this.db) {
    const rows = await db
      .select({ suiteId: c.testomatSuiteId, n: sql<number>`count(*)::int` })
      .from(c)
      .where(
        and(
          eq(c.projectId, projectId),
          isNotNull(c.testomatSuiteId),
          isNull(c.deletedAt),
        ),
      )
      .groupBy(c.testomatSuiteId);
    return new Map(rows.map((r) => [r.suiteId!, r.n]));
  }

  /** Testomat.io ids of the tests that have a live case. */
  async importedTestIds(projectId: string, db: Executor = this.db) {
    const rows = await db
      .select({ key: c.externalKey })
      .from(c)
      .where(
        and(
          eq(c.projectId, projectId),
          eq(c.externalSource, SOURCE),
          isNull(c.deletedAt),
        ),
      );
    return new Set(rows.map((r) => r.key!));
  }

  /** Cases known to come from a suite but not from which test, with the title they had when imported. */
  casesWithoutTest(projectId: string, db: Executor = this.db) {
    return db
      .select({
        id: c.id,
        testomatSuiteId: sql<string>`${c.testomatSuiteId}`,
        title: c.title,
        importedTitle: sql<
          string | null
        >`${testCaseRevisions.snapshot} ->> 'title'`,
      })
      .from(c)
      .leftJoin(
        testCaseRevisions,
        and(
          eq(testCaseRevisions.testCaseId, c.id),
          eq(testCaseRevisions.version, 1),
        ),
      )
      .where(
        and(
          eq(c.projectId, projectId),
          isNotNull(c.testomatSuiteId),
          isNull(c.externalSource),
          isNull(c.deletedAt),
        ),
      )
      .orderBy(c.createdAt, c.id);
  }

  /** Which of these cases an import made without keeping their test. */
  async unidentified(
    projectId: string,
    caseIds: string[],
    db: Executor = this.db,
  ) {
    const rows = await db
      .select({ id: c.id, testomatSuiteId: c.testomatSuiteId })
      .from(c)
      .leftJoin(s, eq(s.id, c.suiteId))
      .where(
        and(
          eq(c.projectId, projectId),
          inArray(c.id, caseIds),
          isNull(c.externalSource),
          or(
            isNotNull(c.testomatSuiteId),
            // its suite was not matched yet either
            and(
              isNull(s.testomatId),
              like(s.description, 'Imported from Testomat.io%'),
              eq(c.createdAt, s.createdAt),
            ),
          ),
        ),
      );
    return rows;
  }

  /** Binds a case to its test. A deleted case lets go of the test first: it was imported again on purpose. */
  async linkCase(
    projectId: string,
    caseId: string,
    test: { id: string; suiteId: string },
    db: Executor = this.db,
  ) {
    await db
      .update(c)
      .set({ externalSource: null, externalKey: null })
      .where(
        and(
          eq(c.projectId, projectId),
          eq(c.externalSource, SOURCE),
          eq(c.externalKey, test.id),
          isNotNull(c.deletedAt),
        ),
      );
    await db
      .update(c)
      .set({
        externalSource: SOURCE,
        externalKey: test.id,
        testomatSuiteId: test.suiteId,
      })
      .where(eq(c.id, caseId));
  }
}
