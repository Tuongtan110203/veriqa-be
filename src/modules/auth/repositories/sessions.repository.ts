import { Injectable } from '@nestjs/common';
import { and, eq, gt, ne, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { sessions, users } from '../../../db/schema';
import type { UserIdentity } from '../../users/repositories/users.repository';

/** Data access for `sessions` (rows are keyed by the HMAC of the cookie token). */
@Injectable()
export class SessionsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async create(
    tokenHash: string,
    userId: string,
    expires: Date,
    db: Executor = this.db,
  ) {
    await db.insert(sessions).values({
      sessionToken: tokenHash,
      userId,
      expires: expires.toISOString(),
    });
  }

  /** The user behind a non-expired session, if any. */
  async findActiveUser(
    tokenHash: string,
    db: Executor = this.db,
  ): Promise<UserIdentity | undefined> {
    const [row] = await db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.sessionToken, tokenHash),
          gt(sessions.expires, sql`now()`),
        ),
      )
      .limit(1);
    return row;
  }

  async delete(tokenHash: string, db: Executor = this.db) {
    await db.delete(sessions).where(eq(sessions.sessionToken, tokenHash));
  }

  async deleteAllForUser(userId: string, db: Executor = this.db) {
    await db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async deleteAllForUserExcept(
    userId: string,
    keepTokenHash: string,
    db: Executor = this.db,
  ) {
    await db
      .delete(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          ne(sessions.sessionToken, keepTokenHash),
        ),
      );
  }
}
