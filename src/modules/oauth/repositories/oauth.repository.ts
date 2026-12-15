import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  apiTokens,
  oauthClients,
  oauthCodes,
  oauthGrants,
  workspaceMembers,
  workspaces,
} from '../../../db/schema';

/** Data access for `oauth_clients`, `oauth_codes` and `oauth_grants`. */
@Injectable()
export class OAuthRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async createClient(
    name: string,
    redirectUris: string[],
    db: Executor = this.db,
  ) {
    const [row] = await db
      .insert(oauthClients)
      .values({ name, redirectUris })
      .returning();
    return row;
  }

  async findClient(id: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(oauthClients)
      .where(eq(oauthClients.id, id));
    return row;
  }

  /** Anyone may register, so registrations nobody ever approved are thrown away after a day. */
  async dropUnusedClients(db: Executor = this.db) {
    await db.delete(oauthClients).where(
      sql`${oauthClients.createdAt} < now() - interval '1 day'
        and not exists (select 1 from oauth_grants g where g.client_id = "oauth_clients"."id")
        and not exists (select 1 from oauth_codes c where c.client_id = "oauth_clients"."id" and c.expires_at > now())`,
    );
  }

  /** Workspaces where this person may connect an application: admin or owner. */
  adminWorkspaces(userId: string, db: Executor = this.db) {
    return db
      .select({ id: workspaces.id, name: workspaces.name })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(
        and(
          eq(workspaceMembers.userId, userId),
          inArray(workspaceMembers.role, ['owner', 'admin']),
        ),
      )
      .orderBy(asc(workspaces.name));
  }

  async saveCode(
    values: typeof oauthCodes.$inferInsert,
    db: Executor = this.db,
  ) {
    await db.insert(oauthCodes).values(values);
  }

  /** Marks the code used and returns it; nothing when it is unknown, expired or already used. */
  async useCode(codeHash: string, db: Executor = this.db) {
    const [row] = await db
      .update(oauthCodes)
      .set({ usedAt: sql`now()` })
      .where(
        and(
          eq(oauthCodes.codeHash, codeHash),
          isNull(oauthCodes.usedAt),
          gt(oauthCodes.expiresAt, sql`now()`),
        ),
      )
      .returning();
    return row;
  }

  async createGrant(
    values: typeof oauthGrants.$inferInsert,
    db: Executor = this.db,
  ) {
    await db.insert(oauthGrants).values(values);
  }

  /** A live refresh token whose access token was not revoked; locks the row against a second use. */
  async lockGrant(refreshHash: string, db: Executor) {
    const [row] = await db
      .select({
        id: oauthGrants.id,
        clientId: oauthGrants.clientId,
        apiTokenId: oauthGrants.apiTokenId,
        workspaceId: apiTokens.workspaceId,
        userId: apiTokens.createdBy,
        scopes: apiTokens.scopes,
      })
      .from(oauthGrants)
      .innerJoin(apiTokens, eq(apiTokens.id, oauthGrants.apiTokenId))
      .where(
        and(
          eq(oauthGrants.refreshHash, refreshHash),
          gt(oauthGrants.expiresAt, sql`now()`),
          isNull(apiTokens.revokedAt),
        ),
      )
      .for('update');
    return row;
  }

  async rotateGrant(
    id: string,
    refreshHash: string,
    expiresAt: string,
    db: Executor = this.db,
  ) {
    await db
      .update(oauthGrants)
      .set({ refreshHash, expiresAt })
      .where(eq(oauthGrants.id, id));
  }
}
