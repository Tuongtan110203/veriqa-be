import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { users, workspaceMembers } from '../../../db/schema';
import type { Membership, MemberRole } from '../roles';

const m = workspaceMembers;
const key = (workspaceId: string, userId: string) =>
  and(eq(m.workspaceId, workspaceId), eq(m.userId, userId));

/** Data access for `workspace_members`. */
@Injectable()
export class MembersRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async find(
    workspaceId: string,
    userId: string,
    db: Executor = this.db,
  ): Promise<Membership | undefined> {
    const [row] = await db
      .select({ workspaceId: m.workspaceId, userId: m.userId, role: m.role })
      .from(m)
      .where(key(workspaceId, userId))
      .limit(1);
    return row;
  }

  async add(
    workspaceId: string,
    userId: string,
    role: MemberRole,
    db: Executor = this.db,
  ) {
    await db.insert(m).values({ workspaceId, userId, role });
  }

  /** Members with their profile, owner first then by join date. */
  list(workspaceId: string, db: Executor = this.db) {
    return db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        avatarUrl: users.avatarUrl,
        color: users.color,
        role: m.role,
        title: m.title,
        joinedAt: m.joinedAt,
      })
      .from(m)
      .innerJoin(users, eq(users.id, m.userId))
      .where(eq(m.workspaceId, workspaceId))
      .orderBy(asc(m.joinedAt));
  }

  async updateRole(
    workspaceId: string,
    userId: string,
    role: MemberRole,
    db: Executor = this.db,
  ) {
    await db.update(m).set({ role }).where(key(workspaceId, userId));
  }

  async remove(workspaceId: string, userId: string, db: Executor = this.db) {
    await db.delete(m).where(key(workspaceId, userId));
  }
}
