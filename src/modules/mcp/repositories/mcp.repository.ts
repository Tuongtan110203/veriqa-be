import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  apiTokens,
  auditLog,
  mcpServerSettings,
  testCases,
  users,
  workspaceMembers,
} from '../../../db/schema';
import type { McpPermission } from '../mcp.catalog';

const s = mcpServerSettings;
const a = auditLog;

export type McpActivityMetadata = {
  ok: boolean;
  detail: string;
  client: string;
  tokenName: string;
};

/** Data access for `mcp_server_settings` and the MCP entries of `audit_log`. */
@Injectable()
export class McpRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async findSettings(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        enabled: s.enabled,
        permission: s.permission,
        disabledTools: s.disabledTools,
        updatedAt: s.updatedAt,
      })
      .from(s)
      .where(eq(s.workspaceId, workspaceId))
      .limit(1);
    return row;
  }

  async saveSettings(
    workspaceId: string,
    values: {
      enabled: boolean;
      permission: McpPermission;
      disabledTools: string[];
      updatedBy: string;
    },
    db: Executor = this.db,
  ) {
    await db
      .insert(s)
      .values({ workspaceId, ...values })
      .onConflictDoUpdate({ target: s.workspaceId, set: values });
  }

  async logCall(
    entry: {
      workspaceId: string;
      userId: string;
      apiTokenId: string;
      action: string;
      metadata: McpActivityMetadata;
    },
    db: Executor = this.db,
  ) {
    await db.insert(a).values({
      workspaceId: entry.workspaceId,
      actorType: 'mcp',
      actorUserId: entry.userId,
      apiTokenId: entry.apiTokenId,
      action: entry.action,
      metadata: entry.metadata,
    });
  }

  /** Workspace members, for resolving people by email and for `projects info`. */
  members(workspaceId: string, db: Executor = this.db) {
    return db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, workspaceId))
      .orderBy(asc(users.name));
  }

  /** Test case ids by their number (KEY-12 → 12); deleted ones only when asked. */
  async caseIdsByNumber(
    projectId: string,
    numbers: number[],
    includeDeleted: boolean,
    db: Executor = this.db,
  ): Promise<{ id: string; number: number }[]> {
    if (!numbers.length) return [];
    return db
      .select({ id: testCases.id, number: testCases.number })
      .from(testCases)
      .where(
        and(
          eq(testCases.projectId, projectId),
          inArray(testCases.number, numbers),
          includeDeleted ? undefined : isNull(testCases.deletedAt),
        ),
      );
  }

  async listActivity(
    workspaceId: string,
    page: { page: number; pageSize: number },
    db: Executor = this.db,
  ) {
    const where = and(eq(a.workspaceId, workspaceId), eq(a.actorType, 'mcp'));
    const [items, [{ total }]] = await Promise.all([
      db
        .select({
          id: a.id,
          action: a.action,
          metadata: a.metadata,
          user: { id: users.id, name: users.name },
          tokenPrefix: apiTokens.prefix,
          createdAt: a.createdAt,
        })
        .from(a)
        .leftJoin(users, eq(users.id, a.actorUserId))
        .leftJoin(apiTokens, eq(apiTokens.id, a.apiTokenId))
        .where(where)
        .orderBy(desc(a.createdAt), desc(a.id))
        .limit(page.pageSize)
        .offset((page.page - 1) * page.pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(a)
        .where(where),
    ]);
    return { items, total };
  }
}
