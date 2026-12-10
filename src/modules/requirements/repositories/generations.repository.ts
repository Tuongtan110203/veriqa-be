import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  type Database,
  type Executor,
  InjectDb,
} from '../../../db/database.module';
import { aiJobs, generatedCases, generatedScenarios } from '../../../db/schema';
import type { GenerationResult } from '../prompts';

export type GeneratedCaseRow = typeof generatedCases.$inferSelect;
export type GeneratedStep = {
  action: string;
  data: string | null;
  expected: string;
};

@Injectable()
export class GenerationsRepository {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Generation = an ai_jobs row of kind test_generation in this project. */
  private jobView() {
    return {
      id: aiJobs.id,
      requirementId: sql<string | null>`${aiJobs.input} ->> 'requirementId'`,
      status: aiJobs.status,
      model: aiJobs.model,
      options: aiJobs.input,
      error: aiJobs.error,
      inputTokens: aiJobs.inputTokens,
      outputTokens: aiJobs.outputTokens,
      costUsd: sql<number>`${aiJobs.costUsd}::float8`,
      createdAt: aiJobs.createdAt,
      finishedAt: aiJobs.finishedAt,
    };
  }

  async findJob(projectId: string, jobId: string, db: Executor = this.db) {
    const [row] = await db
      .select(this.jobView())
      .from(aiJobs)
      .where(
        and(
          eq(aiJobs.id, jobId),
          eq(aiJobs.projectId, projectId),
          eq(aiJobs.kind, 'test_generation'),
        ),
      )
      .limit(1);
    return row;
  }

  listForRequirement(
    projectId: string,
    requirementId: string,
    db: Executor = this.db,
  ) {
    return db
      .select(this.jobView())
      .from(aiJobs)
      .where(
        and(
          eq(aiJobs.projectId, projectId),
          eq(aiJobs.kind, 'test_generation'),
          sql`${aiJobs.input} ->> 'requirementId' = ${requirementId}`,
        ),
      )
      .orderBy(desc(aiJobs.createdAt))
      .limit(20);
  }

  /** Stores the model's scenarios (SC-1…) and their candidate cases. */
  async save(
    jobId: string,
    requirementId: string,
    result: GenerationResult,
    db: Executor = this.db,
  ) {
    for (const [i, s] of result.scenarios.entries()) {
      const [scenario] = await db
        .insert(generatedScenarios)
        .values({
          aiJobId: jobId,
          requirementId,
          code: `SC-${i + 1}`,
          title: s.title,
          description: s.description,
          kind: s.kind,
          criteriaCodes: s.criteriaCodes,
        })
        .returning({ id: generatedScenarios.id });
      if (s.cases.length)
        await db.insert(generatedCases).values(
          s.cases.map((c) => ({
            scenarioId: scenario.id,
            title: c.title,
            priority: c.priority,
            type: c.type,
            confidence: c.confidence,
            criteriaCodes: c.criteriaCodes,
            preconditions: c.preconditions,
            steps: c.steps,
            testData: c.testData,
          })),
        );
    }
  }

  scenarios(jobId: string, db: Executor = this.db) {
    return db
      .select({
        id: generatedScenarios.id,
        code: generatedScenarios.code,
        title: generatedScenarios.title,
        description: generatedScenarios.description,
        kind: generatedScenarios.kind,
        criteriaCodes: generatedScenarios.criteriaCodes,
      })
      .from(generatedScenarios)
      .where(eq(generatedScenarios.aiJobId, jobId))
      .orderBy(asc(generatedScenarios.code));
  }

  cases(jobId: string, db: Executor = this.db) {
    return db
      .select({
        id: generatedCases.id,
        scenarioId: generatedCases.scenarioId,
        title: generatedCases.title,
        priority: generatedCases.priority,
        type: generatedCases.type,
        status: generatedCases.status,
        confidence: generatedCases.confidence,
        criteriaCodes: generatedCases.criteriaCodes,
        preconditions: generatedCases.preconditions,
        steps: sql<GeneratedStep[]>`${generatedCases.steps}`,
        testData: generatedCases.testData,
        acceptedTestCaseId: generatedCases.acceptedTestCaseId,
        reviewedAt: generatedCases.reviewedAt,
      })
      .from(generatedCases)
      .innerJoin(
        generatedScenarios,
        eq(generatedScenarios.id, generatedCases.scenarioId),
      )
      .where(eq(generatedScenarios.aiJobId, jobId))
      .orderBy(asc(generatedScenarios.code), asc(generatedCases.id));
  }

  /** Cases of this job among `ids` (ids from other jobs are ignored). */
  casesIn(jobId: string, ids: string[], db: Executor = this.db) {
    if (!ids.length) return Promise.resolve([] as GeneratedCaseRow[]);
    return db
      .select({ c: generatedCases })
      .from(generatedCases)
      .innerJoin(
        generatedScenarios,
        eq(generatedScenarios.id, generatedCases.scenarioId),
      )
      .where(
        and(
          eq(generatedScenarios.aiJobId, jobId),
          inArray(generatedCases.id, ids),
        ),
      )
      .then((rows) => rows.map((x) => x.c));
  }

  async review(
    ids: string[],
    v: {
      status: 'accepted' | 'rejected' | 'new';
      userId: string;
      testCaseId?: string;
    },
    db: Executor = this.db,
  ) {
    if (!ids.length) return;
    await db
      .update(generatedCases)
      .set({
        status: v.status,
        reviewedBy: v.status === 'new' ? null : v.userId,
        reviewedAt: v.status === 'new' ? null : sql`now()`,
        ...(v.testCaseId ? { acceptedTestCaseId: v.testCaseId } : {}),
      })
      .where(inArray(generatedCases.id, ids));
  }
}
