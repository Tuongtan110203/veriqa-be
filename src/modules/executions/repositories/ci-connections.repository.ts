import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { projectCiConnections } from '../../../db/schema';

const t = projectCiConnections;

@Injectable()
export class CiConnectionsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  private view() {
    return {
      id: t.id,
      projectId: t.projectId,
      provider: t.provider,
      repoOwner: t.repoOwner,
      repoName: t.repoName,
      workflowId: t.workflowId,
      defaultBranch: t.defaultBranch,
      tokenLast4: t.tokenLast4,
      sourceRepoOwner: t.sourceRepoOwner,
      sourceRepoName: t.sourceRepoName,
      sourceDefaultBranch: t.sourceDefaultBranch,
      sourceTokenLast4: t.sourceTokenLast4,
      connectedBy: t.connectedBy,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  }

  async findView(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select(this.view())
      .from(t)
      .where(eq(t.projectId, projectId))
      .limit(1);
    return row ?? null;
  }

  async findSecret(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select()
      .from(t)
      .where(eq(t.projectId, projectId))
      .limit(1);
    return row ?? null;
  }

  async upsert(
    data: {
      projectId: string;
      repoOwner: string;
      repoName: string;
      workflowId: string;
      defaultBranch: string;
      tokenEncrypted: string | null;
      tokenLast4: string | null;
      /** The repository with the application code; null = the tests repository. */
      sourceRepoOwner: string | null;
      sourceRepoName: string | null;
      sourceDefaultBranch: string;
      sourceTokenEncrypted: string | null;
      sourceTokenLast4: string | null;
      connectedBy: string;
    },
    db: Executor = this.db,
  ) {
    await db
      .insert(t)
      .values(data)
      .onConflictDoUpdate({
        target: t.projectId,
        set: {
          repoOwner: data.repoOwner,
          repoName: data.repoName,
          workflowId: data.workflowId,
          defaultBranch: data.defaultBranch,
          tokenEncrypted: data.tokenEncrypted,
          tokenLast4: data.tokenLast4,
          sourceRepoOwner: data.sourceRepoOwner,
          sourceRepoName: data.sourceRepoName,
          sourceDefaultBranch: data.sourceDefaultBranch,
          sourceTokenEncrypted: data.sourceTokenEncrypted,
          sourceTokenLast4: data.sourceTokenLast4,
          connectedBy: data.connectedBy,
        },
      });
    return this.findView(data.projectId, db);
  }

  async delete(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .delete(t)
      .where(eq(t.projectId, projectId))
      .returning({ id: t.id });
    return row;
  }
}
