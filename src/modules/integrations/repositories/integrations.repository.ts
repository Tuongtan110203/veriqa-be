import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { integrations, projects, users } from '../../../db/schema';

const i = integrations;
const slack = (workspaceId: string) =>
  and(eq(i.workspaceId, workspaceId), eq(i.provider, 'slack'));

@Injectable()
export class IntegrationsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async findSlack(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        secret: i.credentialsEncrypted,
        channel: i.externalAccount,
        status: i.status,
        lastError: i.lastError,
        notifyAll: sql<boolean>`coalesce((${i.config} ->> 'notifyAll')::boolean, false)`,
        notifyStarted: sql<boolean>`coalesce((${i.config} ->> 'notifyStarted')::boolean, true)`,
        connectedAt: i.connectedAt,
        connectedBy: users.name,
      })
      .from(i)
      .leftJoin(users, eq(users.id, i.connectedBy))
      .where(slack(workspaceId))
      .limit(1);
    return row;
  }

  async saveSlack(
    workspaceId: string,
    values: { secret: string; channel: string; userId: string },
    db: Executor = this.db,
  ) {
    const set = {
      credentialsEncrypted: values.secret,
      externalAccount: values.channel,
      connectedBy: values.userId,
      connectedAt: sql`now()`,
      status: 'connected' as const,
      lastError: null,
    };
    await db
      .insert(i)
      .values({ workspaceId, provider: 'slack', ...set })
      .onConflictDoUpdate({ target: [i.workspaceId, i.provider], set });
  }

  async markSlack(
    workspaceId: string,
    error: string | null,
    db: Executor = this.db,
  ) {
    await db
      .update(i)
      .set({ status: error ? 'error' : 'connected', lastError: error })
      .where(slack(workspaceId));
  }

  async setSlackChoices(
    workspaceId: string,
    choices: { notifyAll?: boolean; notifyStarted?: boolean },
    db: Executor = this.db,
  ) {
    const rows = await db
      .update(i)
      .set({
        config: sql`${i.config} || ${JSON.stringify(choices)}::jsonb`,
      })
      .where(slack(workspaceId))
      .returning({ id: i.id });
    return rows.length > 0;
  }

  async deleteSlack(workspaceId: string, db: Executor = this.db) {
    const rows = await db
      .delete(i)
      .where(slack(workspaceId))
      .returning({ id: i.id });
    return rows.length > 0;
  }

  async findProject(projectId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        workspaceId: projects.workspaceId,
        key: projects.key,
        name: projects.name,
      })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    return row;
  }
}
