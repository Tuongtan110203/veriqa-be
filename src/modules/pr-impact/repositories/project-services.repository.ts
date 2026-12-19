import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { projectServices, serviceDependencies } from '../../../db/schema';

const s = projectServices;
const d = serviceDependencies;

/** Data access for `project_services` and `service_dependencies`. */
@Injectable()
export class ProjectServicesRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Everything but the token. */
  private view() {
    return {
      id: s.id,
      name: s.name,
      description: s.description,
      repoOwner: s.repoOwner,
      repoName: s.repoName,
      defaultBranch: s.defaultBranch,
      pathPrefix: s.pathPrefix,
      contractPaths: s.contractPaths,
      tokenLast4: s.tokenLast4,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    };
  }

  list(projectId: string, db: Executor = this.db) {
    return db
      .select(this.view())
      .from(s)
      .where(eq(s.projectId, projectId))
      .orderBy(asc(s.name));
  }

  /** With the encrypted tokens, for reading the repositories. */
  listSecret(projectId: string, db: Executor = this.db) {
    return db
      .select()
      .from(s)
      .where(eq(s.projectId, projectId))
      .orderBy(asc(s.name));
  }

  async find(projectId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(s)
      .where(and(eq(s.projectId, projectId), eq(s.id, id)))
      .limit(1);
    return row;
  }

  async insert(values: typeof s.$inferInsert, db: Executor = this.db) {
    const [row] = await db.insert(s).values(values).returning({ id: s.id });
    return row.id;
  }

  async update(
    id: string,
    values: Partial<typeof s.$inferInsert>,
    db: Executor = this.db,
  ) {
    await db
      .update(s)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(s.id, id));
  }

  async delete(projectId: string, id: string, db: Executor = this.db) {
    const rows = await db
      .delete(s)
      .where(and(eq(s.projectId, projectId), eq(s.id, id)))
      .returning({ id: s.id });
    return rows.length > 0;
  }

  // ── dependencies ──

  dependencies(projectId: string, db: Executor = this.db) {
    return db
      .select({
        id: d.id,
        fromServiceId: d.fromServiceId,
        toServiceId: d.toServiceId,
        kind: d.kind,
        note: d.note,
        createdAt: d.createdAt,
      })
      .from(d)
      .where(eq(d.projectId, projectId))
      .orderBy(asc(d.createdAt));
  }

  async insertDependency(
    values: typeof d.$inferInsert,
    db: Executor = this.db,
  ) {
    const [row] = await db.insert(d).values(values).returning({ id: d.id });
    return row.id;
  }

  async deleteDependency(
    projectId: string,
    id: string,
    db: Executor = this.db,
  ) {
    const rows = await db
      .delete(d)
      .where(and(eq(d.projectId, projectId), eq(d.id, id)))
      .returning({ id: d.id });
    return rows.length > 0;
  }
}
