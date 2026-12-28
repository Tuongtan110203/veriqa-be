import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  projects,
  suites,
  testCaseRevisions,
  testCases,
} from '../../../db/schema';

const c = testCases;
const TESTOMAT = 'testomatio';
const fromTestomat = sql<boolean>`(${c.externalSource} is not distinct from ${TESTOMAT} or ${c.testomatSuiteId} is not null)`;
/** The title an import gave the case: its first version keeps it when somebody renames the case. */
const importedTitle = sql<string>`coalesce(${testCaseRevisions.snapshot} ->> 'title', ${c.title})`;

/** What test cases are called in the code of the tests. */
@Injectable()
export class CiSelectionRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  casesByIds(projectId: string, ids: string[], db: Executor = this.db) {
    return db
      .select({
        id: c.id,
        code: sql<string>`${projects.key} || ${c.number}`,
        automated: c.automated,
        testomatId: sql<
          string | null
        >`case when ${c.externalSource} = ${TESTOMAT} then ${c.externalKey} end`,
        testomatTitle: sql<
          string | null
        >`case when ${fromTestomat} then ${importedTitle} end`,
      })
      .from(c)
      .innerJoin(projects, eq(projects.id, c.projectId))
      .leftJoin(
        testCaseRevisions,
        and(
          eq(testCaseRevisions.testCaseId, c.id),
          eq(testCaseRevisions.version, 1),
        ),
      )
      .where(and(eq(c.projectId, projectId), inArray(c.id, ids)))
      .orderBy(c.number);
  }

  /** Live cases that came from Testomat.io, by test id or, automated ones, by the title they were imported with. */
  testomatCases(
    projectId: string,
    ids: string[],
    titles: string[],
    db: Executor = this.db,
  ) {
    return db
      .select({
        id: c.id,
        code: sql<string>`${projects.key} || ${c.number}`,
        priority: c.priority,
        quarantined: sql<boolean>`(${c.quarantinedAt} is not null)`,
        testomatId: sql<string | null>`lower(${c.externalKey})`,
        title: importedTitle,
      })
      .from(c)
      .innerJoin(projects, eq(projects.id, c.projectId))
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
          isNull(c.deletedAt),
          fromTestomat,
          or(
            ids.length
              ? inArray(
                  sql`lower(${c.externalKey})`,
                  ids.flatMap((id) => [id, `t${id}`]),
                )
              : undefined,
            // a manual case may be called the same
            titles.length
              ? and(c.automated, inArray(importedTitle, titles))
              : undefined,
          ),
        ),
      );
  }

  async suiteNames(projectId: string, ids: string[], db: Executor = this.db) {
    const rows = await db
      .select({ name: suites.name })
      .from(suites)
      .where(and(eq(suites.projectId, projectId), inArray(suites.id, ids)))
      .orderBy(suites.position, suites.name);
    return rows.map((r) => r.name);
  }
}
