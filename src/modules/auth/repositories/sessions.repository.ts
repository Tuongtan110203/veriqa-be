import { Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { sessions, users } from '../../../db/schema';
import type { UserIdentity } from '../../users/repositories/users.repository';

/** app = the product (one per account); admin = the admin site; impersonation = an admin acting as the user. */
export type SessionKind = 'app' | 'admin' | 'impersonation';

/** Data access for `sessions` (rows are keyed by the HMAC of the cookie token). */
@Injectable()
export class SessionsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async create(
    tokenHash: string,
    userId: string,
    expires: Date,
    kind: SessionKind = 'app',
    impersonatedBy: string | null = null,
    db: Executor = this.db,
  ) {
    await db.insert(sessions).values({
      sessionToken: tokenHash,
      userId,
      expires: expires.toISOString(),
      kind,
      impersonatedBy,
    });
  }

  /** The user behind a non-expired session, if any. */
  /** Of these kinds only; a locked account has no working session. */
  async findActiveUser(
    tokenHash: string,
    kinds: SessionKind[] = ['app', 'impersonation'],
    db: Executor = this.db,
  ): Promise<
    | (UserIdentity & {
        kind: SessionKind;
        impersonatedBy: string | null;
        lastUsedAt: string | null;
      })
    | undefined
  > {
    const [row] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        kind: sessions.kind,
        impersonatedBy: sessions.impersonatedBy,
        lastUsedAt: sessions.lastUsedAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.sessionToken, tokenHash),
          gt(sessions.expires, sql`now()`),
          inArray(sessions.kind, kinds),
          isNull(users.lockedAt),
        ),
      )
      .limit(1);
    return row && { ...row, kind: row.kind as SessionKind };
  }

  /** An admin session was used just now (idle sign-out counts from here). */
  async touchSession(tokenHash: string, db: Executor = this.db) {
    await db
      .update(sessions)
      .set({ lastUsedAt: sql`now()` })
      .where(eq(sessions.sessionToken, tokenHash));
  }

  /** The person used the product just now (the guard calls it at most once a minute per person). */
  async touchSeen(userId: string, db: Executor = this.db) {
    await db
      .update(users)
      .set({ lastSeenAt: sql`now()` })
      .where(eq(users.id, userId));
  }

  /** A real sign-in to the product (not an admin viewing as the user). */
  async touchSignIn(userId: string, db: Executor = this.db) {
    await db
      .update(users)
      .set({ lastSignInAt: sql`now()`, lastSeenAt: sql`now()` })
      .where(eq(users.id, userId));
  }

  async delete(tokenHash: string, db: Executor = this.db) {
    await db.delete(sessions).where(eq(sessions.sessionToken, tokenHash));
  }

  /** Every session of the user, or only those of one kind. */
  async deleteAllForUser(
    userId: string,
    db: Executor = this.db,
    kind?: SessionKind,
  ) {
    await db
      .delete(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          kind ? eq(sessions.kind, kind) : undefined,
        ),
      );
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
