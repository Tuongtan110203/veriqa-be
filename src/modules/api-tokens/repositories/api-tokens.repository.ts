import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { apiTokens, projects, users } from '../../../db/schema';

const t = apiTokens;

@Injectable()
export class ApiTokensRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private view() {
    return {
      id: t.id,
      workspaceId: t.workspaceId,
      projectId: t.projectId,
      projectName: projects.name,
      projectKey: projects.key,
      name: t.name,
      prefix: t.prefix,
      scopes: t.scopes,
      createdBy: { id: users.id, name: users.name },
      lastUsedAt: t.lastUsedAt,
      expiresAt: t.expiresAt,
      revokedAt: t.revokedAt,
      createdAt: t.createdAt,
    };
  }

  async list(
    workspaceId: string,
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const where = and(eq(t.workspaceId, workspaceId), isNull(t.revokedAt));
    const [items, [{ total }]] = await Promise.all([
      db
        .select(this.view())
        .from(t)
        .leftJoin(projects, eq(t.projectId, projects.id))
        .leftJoin(users, eq(t.createdBy, users.id))
        .where(where)
        .orderBy(desc(t.createdAt))
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(t)
        .where(where),
    ]);
    return { items, total };
  }

  async findViewById(workspaceId: string, id: string, db: Executor = this.db) {
    const [row] = await db
      .select(this.view())
      .from(t)
      .leftJoin(projects, eq(t.projectId, projects.id))
      .leftJoin(users, eq(t.createdBy, users.id))
      .where(and(eq(t.workspaceId, workspaceId), eq(t.id, id)))
      .limit(1);
    return row;
  }

  async create(
    data: {
      workspaceId: string;
      projectId: string | null;
      name: string;
      prefix: string;
      tokenHash: string;
      scopes: string[];
      createdBy: string;
      expiresAt: string | null;
    },
    db: Executor = this.db,
  ) {
    const [row] = await db.insert(t).values(data).returning({ id: t.id });
    return row;
  }

  async findActiveByHash(tokenHash: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        id: t.id,
        workspaceId: t.workspaceId,
        projectId: t.projectId,
        scopes: t.scopes,
        name: t.name,
        createdBy: t.createdBy,
      })
      .from(t)
      .where(
        and(
          eq(t.tokenHash, tokenHash),
          isNull(t.revokedAt),
          or(isNull(t.expiresAt), gt(t.expiresAt, sql`now()`)),
        ),
      )
      .limit(1);
    return row;
  }

  async touchLastUsed(tokenId: string, db: Executor = this.db) {
    await db
      .update(t)
      .set({ lastUsedAt: sql`now()` })
      .where(eq(t.id, tokenId));
  }

  async replaceSecret(
    tokenId: string,
    values: { prefix: string; tokenHash: string; expiresAt: string },
    db: Executor = this.db,
  ) {
    await db.update(t).set(values).where(eq(t.id, tokenId));
  }

  async revoke(workspaceId: string, tokenId: string, db: Executor = this.db) {
    const [row] = await db
      .update(t)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(t.workspaceId, workspaceId),
          eq(t.id, tokenId),
          isNull(t.revokedAt),
        ),
      )
      .returning({ id: t.id });
    return row;
  }
}
