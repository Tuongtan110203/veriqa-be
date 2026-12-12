import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  isNotNull,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { projects, projectStars, testCases, users } from '../../../db/schema';

export type Project = typeof projects.$inferSelect;
export type ProjectInsert = typeof projects.$inferInsert;
export type ProjectFields = Pick<
  ProjectInsert,
  | 'key'
  | 'name'
  | 'description'
  | 'defaultEnvironment'
  | 'appUrl'
  | 'stack'
  | 'color'
  | 'ownerId'
>;

const p = projects;

/** Data access for `projects` and `project_stars`. */
@Injectable()
export class ProjectsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Columns returned to clients: the project, its owner, and whether *this user* starred it. */
  private view(userId: string) {
    return {
      id: p.id,
      workspaceId: p.workspaceId,
      key: p.key,
      name: p.name,
      description: p.description,
      defaultEnvironment: p.defaultEnvironment,
      appUrl: p.appUrl,
      stack: p.stack,
      color: p.color,
      avatarUrl: sql<
        string | null
      >`case when ${p.avatarKey} is not null then '/projects/' || ${p.id} || '/avatar?v=' || extract(epoch from ${p.updatedAt})::bigint::text else null end`,
      owner: { id: users.id, name: users.name, color: users.color },
      starred: sql<boolean>`exists (select 1 from ${projectStars} s where s.project_id = ${p.id} and s.user_id = ${userId})`,
      testCaseCount: sql<number>`(select count(*)::int from ${testCases} c where c.project_id = ${p.id} and c.deleted_at is null)`,
      automatedCount: sql<number>`(select count(*)::int from ${testCases} c where c.project_id = ${p.id} and c.deleted_at is null and c.automated)`,
      archivedAt: p.archivedAt,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }

  /** Starred first, then by name. `archived` switches between active and archived lists. */
  list(
    workspaceId: string,
    userId: string,
    opts: { q?: string; archived?: boolean },
    db: Executor = this.db,
  ) {
    const filters: SQL[] = [
      eq(p.workspaceId, workspaceId),
      opts.archived ? isNotNull(p.archivedAt) : isNull(p.archivedAt),
    ];
    if (opts.q) {
      const like = `%${opts.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      filters.push(
        or(
          ilike(p.name, like),
          ilike(p.key, like),
          ilike(p.description, like),
        )!,
      );
    }
    const view = this.view(userId);
    return db
      .select(view)
      .from(p)
      .leftJoin(users, eq(users.id, p.ownerId))
      .where(and(...filters))
      .orderBy(desc(view.starred), asc(p.name));
  }

  async findView(id: string, userId: string, db: Executor = this.db) {
    const [row] = await db
      .select(this.view(userId))
      .from(p)
      .leftJoin(users, eq(users.id, p.ownerId))
      .where(eq(p.id, id))
      .limit(1);
    return row;
  }

  async findById(
    id: string,
    db: Executor = this.db,
  ): Promise<Project | undefined> {
    const [row] = await db.select().from(p).where(eq(p.id, id)).limit(1);
    return row;
  }

  async keyExists(
    workspaceId: string,
    key: string,
    exceptId?: string,
    db: Executor = this.db,
  ): Promise<boolean> {
    const [row] = await db
      .select({ id: p.id })
      .from(p)
      .where(
        and(
          eq(p.workspaceId, workspaceId),
          eq(p.key, key),
          exceptId ? ne(p.id, exceptId) : undefined,
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async create(
    workspaceId: string,
    data: ProjectFields,
    db: Executor = this.db,
  ): Promise<Project> {
    const [row] = await db
      .insert(p)
      .values({ ...data, workspaceId })
      .returning();
    return row;
  }

  async update(
    id: string,
    patch: Partial<ProjectFields>,
    db: Executor = this.db,
  ) {
    await db.update(p).set(patch).where(eq(p.id, id));
  }

  async setArchived(id: string, archived: boolean, db: Executor = this.db) {
    await db
      .update(p)
      .set({ archivedAt: archived ? sql`now()` : null })
      .where(eq(p.id, id));
  }

  async delete(id: string, db: Executor = this.db) {
    await db.delete(p).where(eq(p.id, id));
  }

  async star(projectId: string, userId: string, db: Executor = this.db) {
    await db
      .insert(projectStars)
      .values({ projectId, userId })
      .onConflictDoNothing();
  }

  async unstar(projectId: string, userId: string, db: Executor = this.db) {
    await db
      .delete(projectStars)
      .where(
        and(
          eq(projectStars.projectId, projectId),
          eq(projectStars.userId, userId),
        ),
      );
  }

  async findAvatar(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        avatarKey: p.avatarKey,
        avatarType: p.avatarType,
      })
      .from(p)
      .where(eq(p.id, projectId));
    return row ?? null;
  }

  async setAvatar(
    projectId: string,
    avatarKey: string | null,
    avatarType: string | null,
    db: Executor = this.db,
  ) {
    await db
      .update(p)
      .set({
        avatarKey,
        avatarType,
        updatedAt: sql`now()`,
      })
      .where(eq(p.id, projectId));
  }
}
