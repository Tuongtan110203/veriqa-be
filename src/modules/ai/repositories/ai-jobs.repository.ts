import { Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { aiJobs } from '../../../db/schema';

export type AiJobRow = typeof aiJobs.$inferSelect;
export type AiJobKind = AiJobRow['kind'];

@Injectable()
export class AiJobsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  async create(
    job: {
      workspaceId: string;
      projectId: string | null;
      kind: AiJobKind;
      model: string;
      input: Record<string, unknown>;
      requestedBy: string;
    },
    db: Executor = this.db,
  ) {
    const [row] = await db.insert(aiJobs).values(job).returning();
    return row;
  }

  async find(
    id: string,
    db: Executor = this.db,
  ): Promise<AiJobRow | undefined> {
    const [row] = await db
      .select()
      .from(aiJobs)
      .where(eq(aiJobs.id, id))
      .limit(1);
    return row;
  }

  async markRunning(id: string, db: Executor = this.db) {
    await db
      .update(aiJobs)
      .set({ status: 'running', startedAt: sql`now()` })
      .where(eq(aiJobs.id, id));
  }

  async succeed(
    id: string,
    r: {
      model: string;
      output: unknown;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
    },
    db: Executor = this.db,
  ) {
    await db
      .update(aiJobs)
      .set({
        status: 'succeeded',
        model: r.model,
        output: r.output,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        costUsd: r.costUsd.toFixed(4),
        finishedAt: sql`now()`,
      })
      .where(eq(aiJobs.id, id));
  }

  /** Tokens are kept when the call itself succeeded but its reply was unusable (it was still billed). */
  async fail(
    id: string,
    error: string,
    usage: {
      model?: string;
      inputTokens?: number;
      outputTokens?: number;
      costUsd?: number;
    } = {},
    db: Executor = this.db,
  ) {
    await db
      .update(aiJobs)
      .set({
        status: 'failed',
        error,
        ...(usage.model ? { model: usage.model } : {}),
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        costUsd: (usage.costUsd ?? 0).toFixed(4),
        finishedAt: sql`now()`,
      })
      .where(eq(aiJobs.id, id));
  }

  /** Spend and volume of the current calendar month (UTC). */
  async monthUsage(workspaceId: string, db: Executor = this.db) {
    const [row] = await db
      .select({
        costUsd: sql<string>`coalesce(sum(${aiJobs.costUsd}), 0)`,
        inputTokens: sql<string>`coalesce(sum(${aiJobs.inputTokens}), 0)`,
        outputTokens: sql<string>`coalesce(sum(${aiJobs.outputTokens}), 0)`,
        jobs: sql<string>`count(*)`,
      })
      .from(aiJobs)
      .where(
        and(
          eq(aiJobs.workspaceId, workspaceId),
          gte(aiJobs.createdAt, sql`date_trunc('month', now())`),
        ),
      );
    return {
      costUsd: Number(row.costUsd),
      inputTokens: Number(row.inputTokens),
      outputTokens: Number(row.outputTokens),
      jobs: Number(row.jobs),
    };
  }

  /** Jobs that were in flight when the server stopped will never finish. */
  async failUnfinished(error: string, db: Executor = this.db) {
    return db
      .update(aiJobs)
      .set({ status: 'failed', error, finishedAt: sql`now()` })
      .where(inArray(aiJobs.status, ['queued', 'running']))
      .returning({ id: aiJobs.id });
  }
}
