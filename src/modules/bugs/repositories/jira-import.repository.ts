import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import {
  bugAttachments,
  bugComments,
  bugs,
  issueIntegrations,
  users,
  workspaceMembers,
} from '../../../db/schema';

/** What importing from Jira reads and writes besides the bug itself. */
@Injectable()
export class JiraImportRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async integration(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(issueIntegrations)
      .where(
        and(
          eq(issueIntegrations.projectId, projectId),
          eq(issueIntegrations.provider, 'jira'),
        ),
      )
      .limit(1);
    return row;
  }

  /** The Veriqa bugs already linked to these Jira issues. */
  async bugsOfKeys(projectId: string, keys: string[], db: Executor = this.db) {
    if (!keys.length) return [];
    return await db
      .select({
        id: bugs.id,
        number: bugs.number,
        key: bugs.externalIssueKey,
      })
      .from(bugs)
      .where(
        and(
          eq(bugs.projectId, projectId),
          eq(bugs.externalProvider, 'jira'),
          inArray(bugs.externalIssueKey, keys),
        ),
      );
  }

  /** A current member of the workspace with this email, if any. */
  async memberByEmail(
    workspaceId: string,
    email: string,
    db: Executor = this.db,
  ) {
    const [row] = await db
      .select({ id: users.id })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          sql`lower(${users.email}) = ${email.toLowerCase()}`,
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }

  async commentIds(bugId: string, db: Executor = this.db) {
    const rows = await db
      .select({ id: bugComments.externalId })
      .from(bugComments)
      .where(
        and(eq(bugComments.bugId, bugId), isNotNull(bugComments.externalId)),
      );
    return new Set(rows.map((r) => r.id!));
  }

  async addComments(
    rows: (typeof bugComments.$inferInsert)[],
    db: Executor = this.db,
  ) {
    if (!rows.length) return 0;
    const added = await db
      .insert(bugComments)
      .values(rows)
      .onConflictDoNothing()
      .returning({ id: bugComments.id });
    return added.length;
  }

  async attachmentState(bugId: string, db: Executor = this.db) {
    const rows = await db
      .select({ id: bugAttachments.externalId })
      .from(bugAttachments)
      .where(eq(bugAttachments.bugId, bugId));
    return {
      count: rows.length,
      ids: new Set(rows.map((r) => r.id).filter((x): x is string => !!x)),
    };
  }
}
