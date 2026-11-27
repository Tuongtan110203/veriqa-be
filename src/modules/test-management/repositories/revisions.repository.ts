import { Injectable } from '@nestjs/common';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { testCaseRevisions, users } from '../../../db/schema';

const r = testCaseRevisions;

/** Edit history: one full snapshot per saved version of a test case. */
@Injectable()
export class RevisionsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Newest first. */
  list(caseId: string, db: Executor = this.db) {
    return db
      .select({
        version: r.version,
        changedFields: r.changedFields,
        changedBy: { id: users.id, name: users.name, color: users.color },
        createdAt: r.createdAt,
        snapshot: r.snapshot,
      })
      .from(r)
      .leftJoin(users, eq(users.id, r.changedBy))
      .where(eq(r.testCaseId, caseId))
      .orderBy(desc(r.version));
  }

  /**
   * Appends version N+1 for each case. Callers run inside a transaction that already
   * changed the cases, so concurrent saves serialise on the case rows they updated.
   */
  async append(
    entries: { caseId: string; snapshot: unknown; changedFields: string[] }[],
    changedBy: string,
    db: Executor = this.db,
  ) {
    if (!entries.length) return;
    const ids = entries.map((e) => e.caseId);
    const latest = await db
      .select({
        caseId: r.testCaseId,
        max: sql<number>`max(${r.version})::int`,
      })
      .from(r)
      .where(inArray(r.testCaseId, ids))
      .groupBy(r.testCaseId);
    const max = new Map(latest.map((l) => [l.caseId, l.max]));
    await db.insert(r).values(
      entries.map((e) => ({
        testCaseId: e.caseId,
        version: (max.get(e.caseId) ?? 0) + 1,
        snapshot: e.snapshot,
        changedFields: e.changedFields,
        changedBy,
      })),
    );
  }
}
