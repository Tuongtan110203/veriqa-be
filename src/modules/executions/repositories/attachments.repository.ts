import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { resultAttachments, testResults, users } from '../../../db/schema';

export type AttachmentRow = typeof resultAttachments.$inferSelect;
export type AttachmentInsert = Pick<
  typeof resultAttachments.$inferInsert,
  | 'resultId'
  | 'stepId'
  | 'kind'
  | 'name'
  | 'storageKey'
  | 'contentType'
  | 'sizeBytes'
  | 'uploadedBy'
>;

const a = resultAttachments;

/** Data access for `result_attachments` (metadata only — the bytes live in FileStorage). */
@Injectable()
export class AttachmentsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  list(resultId: string, db: Executor = this.db) {
    return db
      .select({
        id: a.id,
        stepId: a.stepId,
        kind: a.kind,
        name: a.name,
        contentType: a.contentType,
        size: sql<number>`${a.sizeBytes}::int`,
        uploadedBy: { id: users.id, name: users.name, color: users.color },
        createdAt: a.createdAt,
      })
      .from(a)
      .leftJoin(users, eq(users.id, a.uploadedBy))
      .where(eq(a.resultId, resultId))
      .orderBy(asc(a.createdAt));
  }

  async count(resultId: string, db: Executor = this.db) {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(a)
      .where(eq(a.resultId, resultId));
    return row.n;
  }

  async find(resultId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(a)
      .where(and(eq(a.resultId, resultId), eq(a.id, id)))
      .limit(1);
    return row as AttachmentRow | undefined;
  }

  async insert(values: AttachmentInsert, db: Executor = this.db) {
    const [row] = await db.insert(a).values(values).returning({ id: a.id });
    return row.id;
  }

  async delete(id: string, db: Executor = this.db) {
    await db.delete(a).where(eq(a.id, id));
  }

  /** Storage keys of every file in a run — removed from storage when the run is deleted. */
  async keysOfRun(runId: string, db: Executor = this.db) {
    const rows = await db
      .select({ key: a.storageKey })
      .from(a)
      .innerJoin(testResults, eq(testResults.id, a.resultId))
      .where(eq(testResults.runId, runId));
    return rows.map((x) => x.key);
  }
}
