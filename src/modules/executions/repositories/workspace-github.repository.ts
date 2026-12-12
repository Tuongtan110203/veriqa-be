import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { workspaceGithubConnections } from '../../../db/schema';

export type WorkspaceGithubView = {
  id: string;
  workspaceId: string;
  githubLogin: string;
  avatarUrl: string | null;
  tokenLast4: string;
  connectedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

const VIEW_COLS = {
  id: workspaceGithubConnections.id,
  workspaceId: workspaceGithubConnections.workspaceId,
  githubLogin: workspaceGithubConnections.githubLogin,
  avatarUrl: workspaceGithubConnections.avatarUrl,
  tokenLast4: workspaceGithubConnections.tokenLast4,
  connectedBy: workspaceGithubConnections.connectedBy,
  createdAt: workspaceGithubConnections.createdAt,
  updatedAt: workspaceGithubConnections.updatedAt,
};

@Injectable()
export class WorkspaceGithubRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async findView(
    workspaceId: string,
    db: Executor = this.db,
  ): Promise<WorkspaceGithubView | undefined> {
    const [row] = await db
      .select(VIEW_COLS)
      .from(workspaceGithubConnections)
      .where(eq(workspaceGithubConnections.workspaceId, workspaceId))
      .limit(1);
    return row;
  }

  async findSecret(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(workspaceGithubConnections)
      .where(eq(workspaceGithubConnections.workspaceId, workspaceId))
      .limit(1);
    return row;
  }

  async upsert(
    data: {
      workspaceId: string;
      githubLogin: string;
      avatarUrl: string | null;
      tokenEncrypted: string;
      tokenLast4: string;
      connectedBy: string;
    },
    db: Executor = this.db,
  ): Promise<WorkspaceGithubView> {
    const [row] = await db
      .insert(workspaceGithubConnections)
      .values(data)
      .onConflictDoUpdate({
        target: workspaceGithubConnections.workspaceId,
        set: {
          githubLogin: data.githubLogin,
          avatarUrl: data.avatarUrl,
          tokenEncrypted: data.tokenEncrypted,
          tokenLast4: data.tokenLast4,
          connectedBy: data.connectedBy,
        },
      })
      .returning(VIEW_COLS);
    return row;
  }

  async delete(workspaceId: string, db: Executor = this.db): Promise<boolean> {
    const deleted = await db
      .delete(workspaceGithubConnections)
      .where(eq(workspaceGithubConnections.workspaceId, workspaceId))
      .returning({ id: workspaceGithubConnections.id });
    return deleted.length > 0;
  }
}
