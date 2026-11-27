import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { users, workspaceInvitations, workspaces } from '../../../db/schema';
import type { AssignableRole } from '../roles';

export type Invitation = typeof workspaceInvitations.$inferSelect;

const inv = workspaceInvitations;
const open = () => and(isNull(inv.acceptedAt), gt(inv.expiresAt, sql`now()`));

/** Data access for `workspace_invitations` (only the HMAC of the invite token is stored). */
@Injectable()
export class InvitationsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Open (not accepted, not expired) invitations of a workspace, newest first. */
  listOpen(workspaceId: string, db: Executor = this.db) {
    return db
      .select({
        id: inv.id,
        email: inv.email,
        role: inv.role,
        invitedBy: { id: users.id, name: users.name },
        expiresAt: inv.expiresAt,
        createdAt: inv.createdAt,
      })
      .from(inv)
      .leftJoin(users, eq(users.id, inv.invitedBy))
      .where(and(eq(inv.workspaceId, workspaceId), open()))
      .orderBy(desc(inv.createdAt));
  }

  /** Re-inviting the same email replaces the previous open invitation (= resend). */
  async createReplacingOpen(
    data: {
      workspaceId: string;
      email: string;
      role: AssignableRole;
      tokenHash: string;
      invitedBy: string;
      expiresAt: Date;
    },
    db: Executor = this.db,
  ): Promise<Invitation> {
    await db
      .delete(inv)
      .where(
        and(
          eq(inv.workspaceId, data.workspaceId),
          eq(inv.email, data.email),
          isNull(inv.acceptedAt),
        ),
      );
    const [row] = await db
      .insert(inv)
      .values({ ...data, expiresAt: data.expiresAt.toISOString() })
      .returning();
    return row;
  }

  /** Open invitation by token hash, with the workspace and inviter names for the accept screen. */
  async findOpenByTokenHash(tokenHash: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        id: inv.id,
        workspaceId: inv.workspaceId,
        workspaceName: workspaces.name,
        email: inv.email,
        role: inv.role,
        invitedByName: users.name,
        expiresAt: inv.expiresAt,
      })
      .from(inv)
      .innerJoin(workspaces, eq(workspaces.id, inv.workspaceId))
      .leftJoin(users, eq(users.id, inv.invitedBy))
      .where(and(eq(inv.tokenHash, tokenHash), open()))
      .limit(1);
    return row;
  }

  /** Deletes an open invitation of this workspace. Returns false if there was none. */
  async revoke(
    workspaceId: string,
    id: string,
    db: Executor = this.db,
  ): Promise<boolean> {
    const rows = await db
      .delete(inv)
      .where(
        and(
          eq(inv.id, id),
          eq(inv.workspaceId, workspaceId),
          isNull(inv.acceptedAt),
        ),
      )
      .returning({ id: inv.id });
    return rows.length > 0;
  }

  async markAccepted(id: string, db: Executor = this.db) {
    await db
      .update(inv)
      .set({ acceptedAt: sql`now()` })
      .where(eq(inv.id, id));
  }
}
