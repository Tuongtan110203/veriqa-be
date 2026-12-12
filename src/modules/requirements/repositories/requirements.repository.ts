import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  acceptanceCriteria,
  criterionTestCases,
  projects,
  requirements,
  requirementTestCases,
  testCases,
  users,
} from '../../../db/schema';

export type RequirementRow = typeof requirements.$inferSelect;
export type RequirementPatch = Partial<
  Pick<
    RequirementRow,
    | 'title'
    | 'module'
    | 'status'
    | 'progress'
    | 'summary'
    | 'risks'
    | 'error'
    | 'contentText'
    | 'fileSizeBytes'
    | 'notionUrl'
    | 'notionPath'
    | 'lastSyncedAt'
    | 'sourceChangedAt'
  >
>;

const r = requirements;

@Injectable()
export class RequirementsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** List/detail columns (no document text). Coverage = criteria with ≥ 1 linked live case. */
  private view() {
    return {
      id: r.id,
      projectId: r.projectId,
      number: r.number,
      code: sql<string>`'REQ-' || ${r.number}`,
      title: r.title,
      module: r.module,
      source: r.source,
      format: r.format,
      fileName: r.fileName,
      fileSizeBytes: r.fileSizeBytes,
      notionPageId: r.notionPageId,
      notionUrl: r.notionUrl,
      notionPath: r.notionPath,
      lastSyncedAt: r.lastSyncedAt,
      sourceChangedAt: r.sourceChangedAt,
      status: r.status,
      progress: r.progress,
      summary: r.summary,
      risks: r.risks,
      error: r.error,
      uploadedBy: sql<{
        id: string;
        name: string;
        color: string | null;
      } | null>`
        case when ${users.id} is null then null
        else json_build_object('id', ${users.id}, 'name', ${users.name}, 'color', ${users.color}) end`,
      criteriaCount: sql<number>`(select count(*)::int from acceptance_criteria ac where ac.requirement_id = "requirements"."id")`,
      coveredCount: sql<number>`(select count(*)::int from acceptance_criteria ac where ac.requirement_id = "requirements"."id"
        and exists (select 1 from criterion_test_cases ctc join test_cases t on t.id = ctc.test_case_id
                    where ctc.criterion_id = ac.id and t.deleted_at is null))`,
      linkedCaseCount: sql<number>`(select count(*)::int from requirement_test_cases rtc join test_cases t on t.id = rtc.test_case_id
        where rtc.requirement_id = "requirements"."id" and t.deleted_at is null)`,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  list(projectId: string, db: Executor = this.db) {
    return db
      .select(this.view())
      .from(r)
      .leftJoin(users, eq(users.id, r.uploadedBy))
      .where(eq(r.projectId, projectId))
      .orderBy(desc(r.number));
  }

  async find(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select(this.view())
      .from(r)
      .leftJoin(users, eq(users.id, r.uploadedBy))
      .where(and(eq(r.projectId, projectId), eq(r.id, id)))
      .limit(1);
    return row;
  }

  /** Raw row incl. document text — for the analysis job. */
  async findRaw(
    id: string,
    db: Executor = this.db,
  ): Promise<RequirementRow | undefined> {
    const [row] = await db.select().from(r).where(eq(r.id, id)).limit(1);
    return row;
  }

  async create(
    projectId: string,
    v: Pick<
      RequirementRow,
      | 'title'
      | 'format'
      | 'fileName'
      | 'fileSizeBytes'
      | 'contentText'
      | 'uploadedBy'
    > &
      Partial<
        Pick<
          RequirementRow,
          | 'source'
          | 'notionPageId'
          | 'notionUrl'
          | 'notionPath'
          | 'lastSyncedAt'
          | 'sourceChangedAt'
        >
      >,
    db: Executor = this.db,
  ) {
    // Serialise numbering per project (REQ-1, REQ-2 …) for the rest of the transaction.
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtext('requirements:' || ${projectId}))`,
    );
    const [row] = await db
      .insert(r)
      .values({
        projectId,
        ...v,
        number: sql`(select coalesce(max(number), 0) + 1 from requirements where project_id = ${projectId})`,
      })
      .returning({ id: r.id });
    return row;
  }

  async update(id: string, patch: RequirementPatch, db: Executor = this.db) {
    await db.update(r).set(patch).where(eq(r.id, id));
  }

  /** Only when not already analyzing — the caller learns whether it won the race. */
  async startAnalysis(id: string, db: Executor = this.db): Promise<boolean> {
    const rows = await db
      .update(r)
      .set({ status: 'analyzing', progress: 10, error: null })
      .where(and(eq(r.id, id), sql`${r.status} <> 'analyzing'`))
      .returning({ id: r.id });
    return rows.length > 0;
  }

  async findByNotionPageIds(
    projectId: string,
    notionPageIds: string[],
    db: Executor = this.db,
  ) {
    if (!notionPageIds.length) return [];
    return db
      .select({
        id: r.id,
        code: sql<string>`'REQ-' || ${r.number}`,
        notionPageId: r.notionPageId,
        lastSyncedAt: r.lastSyncedAt,
        sourceChangedAt: r.sourceChangedAt,
      })
      .from(r)
      .where(
        and(eq(r.projectId, projectId), inArray(r.notionPageId, notionPageIds)),
      );
  }

  async remove(id: string, db: Executor = this.db) {
    await db.delete(r).where(eq(r.id, id));
  }

  /* ---------- acceptance criteria ---------- */

  async criteria(requirementId: string, db: Executor = this.db) {
    return db
      .select({
        id: acceptanceCriteria.id,
        code: acceptanceCriteria.code,
        text: acceptanceCriteria.text,
        testCaseIds: sql<
          string[]
        >`coalesce((select array_agg(ctc.test_case_id order by ctc.test_case_id)
          from criterion_test_cases ctc join test_cases t on t.id = ctc.test_case_id
          where ctc.criterion_id = "acceptance_criteria"."id" and t.deleted_at is null), '{}')`,
      })
      .from(acceptanceCriteria)
      .where(eq(acceptanceCriteria.requirementId, requirementId))
      .orderBy(asc(acceptanceCriteria.position));
  }

  /**
   * Replaces the criteria with a fresh list (AC1…ACn). Links of criteria whose text is unchanged are kept,
   * so re-analysing a requirement doesn't throw away traceability that still holds.
   */
  async replaceCriteria(
    requirementId: string,
    texts: string[],
    db: Executor = this.db,
  ) {
    const old = await db
      .select({ id: acceptanceCriteria.id, text: acceptanceCriteria.text })
      .from(acceptanceCriteria)
      .where(eq(acceptanceCriteria.requirementId, requirementId));
    const keptLinks = old.length
      ? await db
          .select({
            text: acceptanceCriteria.text,
            testCaseId: criterionTestCases.testCaseId,
          })
          .from(criterionTestCases)
          .innerJoin(
            acceptanceCriteria,
            eq(acceptanceCriteria.id, criterionTestCases.criterionId),
          )
          .where(eq(acceptanceCriteria.requirementId, requirementId))
      : [];

    await db
      .delete(acceptanceCriteria)
      .where(eq(acceptanceCriteria.requirementId, requirementId));
    if (!texts.length) return;
    const created = await db
      .insert(acceptanceCriteria)
      .values(
        texts.map((text, i) => ({
          requirementId,
          code: `AC${i + 1}`,
          position: i + 1,
          text,
        })),
      )
      .returning({ id: acceptanceCriteria.id, text: acceptanceCriteria.text });
    const byText = new Map(created.map((c) => [c.text, c.id]));
    const relink = keptLinks
      .filter((l) => byText.has(l.text))
      .map((l) => ({
        criterionId: byText.get(l.text)!,
        testCaseId: l.testCaseId,
      }));
    if (relink.length)
      await db.insert(criterionTestCases).values(relink).onConflictDoNothing();
  }

  async criteriaByCodes(
    requirementId: string,
    codes: string[],
    db: Executor = this.db,
  ) {
    if (!codes.length) return [];
    return db
      .select({ id: acceptanceCriteria.id, code: acceptanceCriteria.code })
      .from(acceptanceCriteria)
      .where(
        and(
          eq(acceptanceCriteria.requirementId, requirementId),
          inArray(acceptanceCriteria.code, codes),
        ),
      );
  }

  /** Appends new acceptance criteria (AC{max+1}…) while skipping duplicate texts and preserving existing links. */
  async appendCriteria(
    requirementId: string,
    texts: string[],
    db: Executor = this.db,
  ) {
    const cleaned = texts.map((t) => t.trim()).filter(Boolean);
    if (!cleaned.length) return [];

    await db.execute(
      sql`select pg_advisory_xact_lock(hashtext('criteria:' || ${requirementId}))`,
    );
    const existing = await db
      .select({
        code: acceptanceCriteria.code,
        position: acceptanceCriteria.position,
        text: acceptanceCriteria.text,
      })
      .from(acceptanceCriteria)
      .where(eq(acceptanceCriteria.requirementId, requirementId));

    const seen = new Set(existing.map((e) => e.text.trim().toLowerCase()));
    const toInsert: string[] = [];
    for (const text of cleaned) {
      const key = text.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        toInsert.push(text);
      }
    }
    if (!toInsert.length) return [];

    let maxPos = existing.reduce((m, e) => Math.max(m, e.position), 0);
    let maxCodeNum = existing.reduce((m, e) => {
      const hit = /^AC(\d+)$/i.exec(e.code);
      return hit ? Math.max(m, Number(hit[1])) : m;
    }, existing.length);

    return db
      .insert(acceptanceCriteria)
      .values(
        toInsert.map((text) => {
          maxPos += 1;
          maxCodeNum += 1;
          return {
            requirementId,
            code: `AC${maxCodeNum}`,
            position: maxPos,
            text,
          };
        }),
      )
      .returning({
        id: acceptanceCriteria.id,
        code: acceptanceCriteria.code,
        text: acceptanceCriteria.text,
      });
  }

  /* ---------- traceability ---------- */

  /** Live test cases linked to the requirement. */
  linkedCases(requirementId: string, db: Executor = this.db) {
    return db
      .select({
        id: testCases.id,
        code: sql<string>`${projects.key} || '-' || ${testCases.number}`,
        title: testCases.title,
        priority: testCases.priority,
        status: testCases.status,
        lastResult: testCases.lastResult,
        automated: testCases.automated,
      })
      .from(requirementTestCases)
      .innerJoin(testCases, eq(testCases.id, requirementTestCases.testCaseId))
      .innerJoin(projects, eq(projects.id, testCases.projectId))
      .where(
        and(
          eq(requirementTestCases.requirementId, requirementId),
          isNull(testCases.deletedAt),
        ),
      )
      .orderBy(asc(testCases.number));
  }

  /** Links a case to the requirement and to exactly `criterionIds` among its criteria. */
  async link(
    requirementId: string,
    testCaseId: string,
    criterionIds: string[],
    db: Executor = this.db,
  ) {
    await db
      .insert(requirementTestCases)
      .values({ requirementId, testCaseId })
      .onConflictDoNothing();
    await this.unlinkCriteria(requirementId, testCaseId, db);
    if (criterionIds.length)
      await db
        .insert(criterionTestCases)
        .values(
          criterionIds.map((criterionId) => ({ criterionId, testCaseId })),
        )
        .onConflictDoNothing();
  }

  async unlink(
    requirementId: string,
    testCaseId: string,
    db: Executor = this.db,
  ) {
    await this.unlinkCriteria(requirementId, testCaseId, db);
    const rows = await db
      .delete(requirementTestCases)
      .where(
        and(
          eq(requirementTestCases.requirementId, requirementId),
          eq(requirementTestCases.testCaseId, testCaseId),
        ),
      )
      .returning({ id: requirementTestCases.testCaseId });
    return rows.length > 0;
  }

  private async unlinkCriteria(
    requirementId: string,
    testCaseId: string,
    db: Executor,
  ) {
    await db
      .delete(criterionTestCases)
      .where(
        and(
          eq(criterionTestCases.testCaseId, testCaseId),
          inArray(
            criterionTestCases.criterionId,
            db
              .select({ id: acceptanceCriteria.id })
              .from(acceptanceCriteria)
              .where(eq(acceptanceCriteria.requirementId, requirementId)),
          ),
        ),
      );
  }
}
