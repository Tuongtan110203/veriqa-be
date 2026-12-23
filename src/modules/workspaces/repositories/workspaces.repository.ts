import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { workspaceMembers, workspaces } from '../../../db/schema';

export type Workspace = typeof workspaces.$inferSelect;

/**
 * API shape of a workspace: the storage key stays private; `logoUrl` is the API path of the logo
 * (versioned by the file name, so browsers may cache it) or null.
 */
export function presentWorkspace<
  T extends { id: string; logoKey: string | null },
>(w: T): Omit<T, 'logoKey'> & { logoUrl: string | null } {
  const { logoKey, ...rest } = w;
  return {
    ...rest,
    logoUrl: logoKey
      ? `/workspaces/${w.id}/logo?v=${encodeURIComponent(logoKey.split('/').pop() ?? '')}`
      : null,
  };
}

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

  /** Sets (or clears) the logo; returns the previous storage key so the old file can be removed. */
  async setLogo(id: string, logoKey: string | null, db: Executor = this.db) {
    const before = await this.findById(id, db);
    if (!before) return undefined;
    const [row] = await db
      .update(workspaces)
      .set({ logoKey })
      .where(eq(workspaces.id, id))
      .returning();
    return { row, previousKey: before.logoKey };
  }

  /** Cascades to members, invitations, projects (and everything under them). */
  async delete(id: string, db: Executor = this.db) {
    await db.delete(workspaces).where(eq(workspaces.id, id));
  }

  /** Workspaces a user belongs to, with their role, oldest membership first. */
  async listForUser(userId: string, db: Executor = this.db) {
    const rows = await db
      .select({
        id: workspaces.id,
        slug: workspaces.slug,
        name: workspaces.name,
        plan: workspaces.plan,
        color: workspaces.color,
        logoKey: workspaces.logoKey,
        role: workspaceMembers.role,
        /** suspended by a Veriqa admin: the app shows why instead of the workspace */
        suspendedAt: workspaces.suspendedAt,
        suspendedReason: workspaces.suspendedReason,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(workspaceMembers.joinedAt);
    return rows.map(presentWorkspace);
  }
}
