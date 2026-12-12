import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { workspaceNotionConnections } from '../../../db/schema';

export type WorkspaceNotionView = {
  id: string;
  workspaceId: string;
  notionWorkspaceId: string;
  notionWorkspaceName: string;
  notionWorkspaceIcon: string | null;
  tokenLast4: string;
  createdAt: string;
  updatedAt: string;
};

@Injectable()
export class WorkspaceNotionRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async findView(
    workspaceId: string,
    db: Executor = this.db,
  ): Promise<WorkspaceNotionView | undefined> {
    const [row] = await db
      .select({
        id: workspaceNotionConnections.id,
        workspaceId: workspaceNotionConnections.workspaceId,
        notionWorkspaceId: workspaceNotionConnections.notionWorkspaceId,
        notionWorkspaceName: workspaceNotionConnections.notionWorkspaceName,
        notionWorkspaceIcon: workspaceNotionConnections.notionWorkspaceIcon,
        tokenLast4: workspaceNotionConnections.tokenLast4,
        createdAt: workspaceNotionConnections.createdAt,
        updatedAt: workspaceNotionConnections.updatedAt,
      })
      .from(workspaceNotionConnections)
      .where(eq(workspaceNotionConnections.workspaceId, workspaceId))
      .limit(1);
    return row;
  }

  async findTokenEncrypted(
    workspaceId: string,
    db: Executor = this.db,
  ): Promise<string | undefined> {
    const [row] = await db
      .select({ tokenEncrypted: workspaceNotionConnections.tokenEncrypted })
      .from(workspaceNotionConnections)
      .where(eq(workspaceNotionConnections.workspaceId, workspaceId))
      .limit(1);
    return row?.tokenEncrypted;
  }

  async upsert(
    input: {
      workspaceId: string;
      notionWorkspaceId: string;
      notionWorkspaceName: string;
      notionWorkspaceIcon: string | null;
      botId: string | null;
      tokenEncrypted: string;
      tokenLast4: string;
      connectedBy: string;
    },
    db: Executor = this.db,
  ) {
    await db
      .insert(workspaceNotionConnections)
      .values(input)
      .onConflictDoUpdate({
        target: workspaceNotionConnections.workspaceId,
        set: {
          notionWorkspaceId: input.notionWorkspaceId,
          notionWorkspaceName: input.notionWorkspaceName,
          notionWorkspaceIcon: input.notionWorkspaceIcon,
          botId: input.botId,
          tokenEncrypted: input.tokenEncrypted,
          tokenLast4: input.tokenLast4,
          connectedBy: input.connectedBy,
        },
      });
  }

  async delete(workspaceId: string, db: Executor = this.db): Promise<boolean> {
    const deleted = await db
      .delete(workspaceNotionConnections)
      .where(eq(workspaceNotionConnections.workspaceId, workspaceId))
      .returning({ id: workspaceNotionConnections.id });
    return deleted.length > 0;
  }
}
