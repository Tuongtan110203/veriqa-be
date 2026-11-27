import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { verificationTokens } from '../../../db/schema';

export type TokenPurpose = (typeof verificationTokens.$inferSelect)['purpose'];
export type VerificationToken = typeof verificationTokens.$inferSelect;

const t = verificationTokens;
const active = () => and(isNull(t.usedAt), gt(t.expiresAt, sql`now()`));
const key = (row: Pick<VerificationToken, 'identifier' | 'tokenHash'>) =>
  and(eq(t.identifier, row.identifier), eq(t.tokenHash, row.tokenHash));

/** Data access for `verification_tokens` (email OTPs, password-reset links, magic links). */
@Injectable()
export class VerificationTokensRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Removes every earlier token of this purpose for the identifier and stores the new one. */
  async replace(
    identifier: string,
    purpose: TokenPurpose,
    tokenHash: string,
    expiresAt: Date,
    db: Executor = this.db,
  ) {
    await db
      .delete(t)
      .where(and(eq(t.identifier, identifier), eq(t.purpose, purpose)));
    await db.insert(t).values({
      identifier,
      purpose,
      tokenHash,
      expiresAt: expiresAt.toISOString(),
    });
  }

  /** Latest unused, unexpired token of this purpose for the identifier. */
  async findActive(
    identifier: string,
    purpose: TokenPurpose,
    db: Executor = this.db,
  ): Promise<VerificationToken | undefined> {
    const [row] = await db
      .select()
      .from(t)
      .where(
        and(eq(t.identifier, identifier), eq(t.purpose, purpose), active()),
      )
      .orderBy(desc(t.createdAt))
      .limit(1);
    return row;
  }

  async findActiveByHash(
    tokenHash: string,
    purpose: TokenPurpose,
    db: Executor = this.db,
  ): Promise<VerificationToken | undefined> {
    const [row] = await db
      .select()
      .from(t)
      .where(and(eq(t.tokenHash, tokenHash), eq(t.purpose, purpose), active()))
      .limit(1);
    return row;
  }

  /** Was a token of this purpose issued in the last `seconds`? (resend cooldown) */
  async issuedWithin(
    identifier: string,
    purpose: TokenPurpose,
    seconds: number,
    db: Executor = this.db,
  ): Promise<boolean> {
    const [row] = await db
      .select({ createdAt: t.createdAt })
      .from(t)
      .where(
        and(
          eq(t.identifier, identifier),
          eq(t.purpose, purpose),
          gt(t.createdAt, sql`now() - make_interval(secs => ${seconds})`),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async incrementAttempts(row: VerificationToken, db: Executor = this.db) {
    await db
      .update(t)
      .set({ attempts: sql`${t.attempts} + 1` })
      .where(key(row));
  }

  async markUsed(row: VerificationToken, db: Executor = this.db) {
    await db
      .update(t)
      .set({ usedAt: sql`now()` })
      .where(key(row));
  }
}
