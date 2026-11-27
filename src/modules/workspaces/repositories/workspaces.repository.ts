import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { workspaceMembers, workspaces } from '../../../db/schema';

export type Workspace = typeof workspaces.$inferSelect;

/** Data access for `workspaces`. */
@Injectable()
export class WorkspacesRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async findById(
    id: string,
    db: Executor = this.db,
  ): Promise<Workspace | undefined> {
    const [row] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, id))
      .limit(1);
    return row;
  }

  async slugExists(slug: string, db: Executor = this.db): Promise<boolean> {
    const [row] = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.slug, slug))
      .limit(1);
    return Boolean(row);
  }

  async create(
    data: {
      slug: string;
      name: string;
      color?: string | null;
      createdBy: string;
    },
    db: Executor = this.db,
  ): Promise<Workspace> {
    const [row] = await db.insert(workspaces).values(data).returning();
    return row;
  }

  async update(
    id: string,
    patch: Partial<Pick<Workspace, 'name' | 'color'>>,
    db: Executor = this.db,
  ): Promise<Workspace | undefined> {
    const [row] = await db
      .update(workspaces)
      .set(patch)
      .where(eq(workspaces.id, id))
      .returning();
    return row;
  }

  /** Cascades to members, invitations, projects (and everything under them). */
  async delete(id: string, db: Executor = this.db) {
    await db.delete(workspaces).where(eq(workspaces.id, id));
  }

  /** Workspaces a user belongs to, with their role, oldest membership first. */
  listForUser(userId: string, db: Executor = this.db) {
    return db
      .select({
        id: workspaces.id,
        slug: workspaces.slug,
        name: workspaces.name,
        plan: workspaces.plan,
        color: workspaces.color,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(workspaceMembers.joinedAt);
  }
}
