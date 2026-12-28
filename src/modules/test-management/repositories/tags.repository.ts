import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { tags, testCases, testCaseTags } from '../../../db/schema';

/** Data access for `tags` and the `test_case_tags` join. Tag names are case-insensitive (citext). */
@Injectable()
export class TagsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Tags of a project with how many live cases use each. */
  list(projectId: string, db: Executor = this.db) {
    return db
      .select({
        id: tags.id,
        name: tags.name,
        color: tags.color,
        enabled: tags.enabled,
        caseCount: sql<number>`(select count(*)::int from ${testCaseTags} j join ${testCases} c on c.id = j.test_case_id where j.tag_id = "tags"."id" and c.deleted_at is null)`,
        automatedCount: sql<number>`(select count(*)::int from ${testCaseTags} j join ${testCases} c on c.id = j.test_case_id where j.tag_id = "tags"."id" and c.deleted_at is null and c.automated)`,
      })
      .from(tags)
      .where(eq(tags.projectId, projectId))
      .orderBy(asc(tags.name));
  }

  /** Ids for the names, creating missing tags. */
  async ensure(
    projectId: string,
    names: string[],
    db: Executor = this.db,
  ): Promise<string[]> {
    if (!names.length) return [];
    await db
      .insert(tags)
      .values(names.map((name) => ({ projectId, name })))
      .onConflictDoNothing();
    const rows = await db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.projectId, projectId), inArray(tags.name, names)));
    return rows.map((r) => r.id);
  }

  /** Replace the tag set of each case. */
  async setForCases(
    caseIds: string[],
    tagIds: string[],
    db: Executor = this.db,
  ) {
    if (!caseIds.length) return;
    await db
      .delete(testCaseTags)
      .where(inArray(testCaseTags.testCaseId, caseIds));
    await this.addToCases(caseIds, tagIds, db);
  }

  async addToCases(
    caseIds: string[],
    tagIds: string[],
    db: Executor = this.db,
  ) {
    if (!caseIds.length || !tagIds.length) return;
    await db
      .insert(testCaseTags)
      .values(
        caseIds.flatMap((testCaseId) =>
          tagIds.map((tagId) => ({ testCaseId, tagId })),
        ),
      )
      .onConflictDoNothing();
  }

  async removeFromCases(
    caseIds: string[],
    tagIds: string[],
    db: Executor = this.db,
  ) {
    if (!caseIds.length || !tagIds.length) return;
    await db
      .delete(testCaseTags)
      .where(
        and(
          inArray(testCaseTags.testCaseId, caseIds),
          inArray(testCaseTags.tagId, tagIds),
        ),
      );
  }

  /** Existing tag ids for names (no creation) — for removals and filters. */
  async idsFor(projectId: string, names: string[], db: Executor = this.db) {
    if (!names.length) return [];
    const rows = await db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.projectId, projectId), inArray(tags.name, names)));
    return rows.map((r) => r.id);
  }

  async findViewById(projectId: string, tagId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        id: tags.id,
        name: tags.name,
        color: tags.color,
        enabled: tags.enabled,
        caseCount: sql<number>`(select count(*)::int from ${testCaseTags} j join ${testCases} c on c.id = j.test_case_id where j.tag_id = "tags"."id" and c.deleted_at is null)`,
        automatedCount: sql<number>`(select count(*)::int from ${testCaseTags} j join ${testCases} c on c.id = j.test_case_id where j.tag_id = "tags"."id" and c.deleted_at is null and c.automated)`,
      })
      .from(tags)
      .where(and(eq(tags.projectId, projectId), eq(tags.id, tagId)));
    return row ?? null;
  }

  async create(
    projectId: string,
    input: { name: string; color?: string | null; enabled?: boolean },
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(tags)
      .values({
        projectId,
        name: input.name,
        color: input.color ?? null,
        enabled: input.enabled ?? true,
      })
      .onConflictDoNothing()
      .returning({ id: tags.id });
    if (!row) return null;
    return this.findViewById(projectId, row.id, db);
  }

  async update(
    projectId: string,
    tagId: string,
    patch: { name?: string; color?: string | null; enabled?: boolean },
    db: Executor = this.db,
  ) {
    const [row] = await db
      .update(tags)
      .set(patch)
      .where(and(eq(tags.projectId, projectId), eq(tags.id, tagId)))
      .returning({ id: tags.id });
    if (!row) return null;
    return this.findViewById(projectId, row.id, db);
  }

  async remove(projectId: string, tagId: string, db: Executor = this.db) {
    const [row] = await db
      .delete(tags)
      .where(and(eq(tags.projectId, projectId), eq(tags.id, tagId)))
      .returning({ id: tags.id });
    return Boolean(row);
  }
}
