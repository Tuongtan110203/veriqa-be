import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, like, lt, or, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { caseSourceFiles, testCases } from '../../../db/schema';

const s = caseSourceFiles;
/** A file the test stopped running through is forgotten after this long. */
const KEPT_DAYS = 30;

/** Data access for `case_source_files`. */
@Injectable()
export class CaseCoverageRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** `repo` is what the coverage file named ('' = not said). */
  async save(
    testCaseId: string,
    repo: string,
    paths: string[],
    db: Executor = this.db,
  ) {
    await db
      .insert(s)
      .values(paths.map((path) => ({ testCaseId, repo, path })))
      .onConflictDoUpdate({
        target: [s.testCaseId, s.repo, s.path],
        set: { seenAt: sql`now()` },
      });
  }

  async forget(testCaseId: string, db: Executor = this.db) {
    await db
      .delete(s)
      .where(
        and(
          eq(s.testCaseId, testCaseId),
          lt(s.seenAt, sql`now() - make_interval(days => ${KEPT_DAYS})`),
        ),
      );
  }

  /**
   * Rows of the project whose path is, or ends with, one of the given repository paths, and whose repo is one
   * of `repos` or was not said.
   */
  find(
    projectId: string,
    paths: string[],
    repos: string[],
    db: Executor = this.db,
  ) {
    const escaped = (p: string) => p.replace(/[%_\\]/g, (c) => `\\${c}`);
    return db
      .select({ testCaseId: s.testCaseId, path: s.path })
      .from(s)
      .innerJoin(testCases, eq(testCases.id, s.testCaseId))
      .where(
        and(
          eq(testCases.projectId, projectId),
          isNull(testCases.deletedAt),
          inArray(s.repo, ['', ...repos]),
          or(
            ...paths.flatMap((p) => [
              eq(s.path, p),
              like(s.path, `%/${escaped(p)}`),
            ]),
          ),
        ),
      );
  }
}
