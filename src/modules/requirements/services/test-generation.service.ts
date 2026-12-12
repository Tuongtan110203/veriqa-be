import { Injectable, Logger } from '@nestjs/common';
import { UnitOfWork } from '../../../db/database.module';
import { LlmError } from '../../ai/llm-client';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import { AiSettingsService } from '../../ai/services/ai-settings.service';
import { TestCasesService } from '../../test-management/services/test-cases.service';
import type { Membership } from '../../workspaces/roles';
import type {
  GenerateTestsDto,
  ReviewGeneratedDto,
} from '../dto/requirements.dto';
import {
  CASES_SCHEMA,
  CASES_SYSTEM,
  CasesResult,
  casesPrompt,
  caseBatches,
  fitPlan,
  type GenerationResult,
  PLAN_SCHEMA,
  PLAN_SYSTEM,
  PlanResult,
  planPrompt,
  SCENARIO_KINDS,
} from '../prompts';
import { GenerationsRepository } from '../repositories/generations.repository';
import { RequirementsRepository } from '../repositories/requirements.repository';
import { RequirementErrors } from '../requirements.errors';
import { RequirementsService } from './requirements.service';

/** Runs `fn` over `items` with at most `limit` calls in flight; results keep the input order. */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

/** AI Test Generator: requirement + criteria → scenarios → candidate cases → reviewed into real test cases. */
@Injectable()
export class TestGenerationService {
  private readonly log = new Logger(TestGenerationService.name);

  constructor(
    private readonly generations: GenerationsRepository,
    private readonly requirements: RequirementsRepository,
    private readonly requirementsService: RequirementsService,
    private readonly ai: AiJobsService,
    private readonly aiSettings: AiSettingsService,
    private readonly cases: TestCasesService,
    private readonly uow: UnitOfWork,
  ) {}

  async generate(
    m: Membership,
    projectId: string,
    requirementId: string,
    dto: GenerateTestsDto,
  ) {
    const req = await this.requirementsService.require(
      projectId,
      requirementId,
    );
    const criteria = await this.requirements.criteria(requirementId);
    if (req.status !== 'analyzed' || !criteria.length)
      throw RequirementErrors.notAnalyzed();

    const options = {
      requirementId,
      kinds:
        dto.kinds ??
        ([
          'positive',
          'negative',
          'boundary',
          'security',
        ] as (typeof SCENARIO_KINDS)[number][]),
      depth: dto.depth ?? ('standard' as const),
      maxCases: dto.maxCases ?? null,
      instructions: dto.instructions || null,
    };
    const { job, target } = await this.ai.begin({
      workspaceId: m.workspaceId,
      projectId,
      userId: m.userId,
      kind: 'test_generation',
      tier: 'default',
      input: options,
    });
    const existing = await this.requirements.linkedCases(requirementId);
    const context = {
      title: req.title,
      module: req.module,
      summary: req.summary,
      criteria,
      instructions: options.instructions,
      existingTitles: existing.map((c) => c.title),
    };

    void this.ai
      .execute(
        job.id,
        target,
        async (call): Promise<GenerationResult> => {
          // 1. plan: scenarios + one title per case (short reply)
          const plan = await call(
            {
              system: PLAN_SYSTEM,
              user: planPrompt({
                ...context,
                kinds: options.kinds,
                depth: options.depth,
                maxCases: options.maxCases,
              }),
              schema: PLAN_SCHEMA,
              effort: 'medium',
              // ~30 tokens per title plus scenario text; uncapped runs get full 16K budget
              maxTokens:
                options.maxCases !== null
                  ? Math.min(16_000, 3_000 + options.maxCases * 60)
                  : 16_000,
            },
            PlanResult,
          );
          const scenarios = fitPlan(plan, options.maxCases);
          // 2. cases: batches of a few titles, written in parallel (short replies → fast)
          const batches = caseBatches(scenarios, this.aiSettings.casesPerCall);
          const written = await mapLimit(batches, 6, (b) =>
            call(
              {
                system: CASES_SYSTEM,
                user: casesPrompt({
                  ...context,
                  scenario: scenarios[b.scenario],
                  titles: b.titles,
                }),
                schema: CASES_SCHEMA,
                effort: 'high',
                maxTokens: Math.min(32_000, 2_000 + b.titles.length * 1_500),
              },
              CasesResult,
            ),
          );
          return {
            scenarios: scenarios.map((s, i) => ({
              title: s.title,
              description: s.description,
              kind: s.kind,
              criteriaCodes: s.criteriaCodes,
              cases: batches.flatMap((b, j) =>
                b.scenario === i
                  ? written[j].cases.slice(0, b.titles.length)
                  : [],
              ),
            })),
          };
        },
        (result) =>
          this.uow.run(async (tx) =>
            // Requirement deleted meanwhile: nothing to attach the cases to.
            !(await this.requirements.findRaw(requirementId, tx))
              ? undefined
              : this.generations.save(
                  job.id,
                  requirementId,
                  this.trim(result, options.maxCases),
                  tx,
                ),
          ),
      )
      .catch((e: unknown) => {
        if (!(e instanceof LlmError))
          this.log.error(`Test generation ${job.id} failed`, e);
      });

    return this.get(projectId, job.id);
  }

  async get(projectId: string, generationId: string) {
    const job = await this.generations.findJob(projectId, generationId);
    if (!job) throw RequirementErrors.generationNotFound();
    const [scenarios, cases] = await Promise.all([
      this.generations.scenarios(job.id),
      this.generations.cases(job.id),
    ]);
    return { ...job, scenarios, cases };
  }

  list(projectId: string, requirementId: string) {
    return this.requirementsService
      .require(projectId, requirementId)
      .then(() =>
        this.generations.listForRequirement(projectId, requirementId),
      );
  }

  /**
   * Accept → real test cases (with traceability to the requirement and its criteria), reject, or restore
   * rejected ones to "new". All or nothing.
   */
  async review(
    m: Membership,
    projectId: string,
    generationId: string,
    dto: ReviewGeneratedDto,
  ) {
    const gen = await this.get(projectId, generationId);
    if (gen.status !== 'succeeded')
      throw RequirementErrors.generationNotReady();

    const accept = dto.accept ?? [];
    const reject = dto.reject ?? [];
    const restore = dto.restore ?? [];
    const all = [...accept, ...reject, ...restore];
    const byId = new Map(gen.cases.map((c) => [c.id, c]));
    if (all.some((id) => !byId.has(id)))
      throw RequirementErrors.generatedCaseNotFound();
    if (all.some((id) => byId.get(id)!.status === 'accepted'))
      throw RequirementErrors.alreadyAccepted();

    const requirementId = gen.requirementId;
    const req = requirementId
      ? await this.requirements.find(projectId, requirementId)
      : undefined;

    const created = await this.uow.run(async (tx) => {
      const out: { generatedCaseId: string; testCaseId: string }[] = [];
      for (const id of accept) {
        const c = byId.get(id)!;
        const testCaseId = await this.cases.createInTransaction(
          m,
          projectId,
          {
            title: c.title,
            suiteId: dto.suiteId ?? null,
            module: req?.module ?? null,
            priority: c.priority,
            type: c.type,
            status: dto.status ?? 'active',
            format: 'steps',
            preconditions: [
              c.preconditions,
              c.testData ? `Test data: ${c.testData}` : '',
            ]
              .filter(Boolean)
              .join('\n\n')
              .slice(0, 5000),
            steps: c.steps.map((s) => ({
              action: s.action,
              data: s.data,
              expected: s.expected,
            })),
            tags: ['ai-generated'],
            automated: false,
          },
          tx,
        );
        if (req) {
          const criteria = await this.requirements.criteriaByCodes(
            req.id,
            c.criteriaCodes,
            tx,
          );
          await this.requirements.link(
            req.id,
            testCaseId,
            criteria.map((x) => x.id),
            tx,
          );
        }
        await this.generations.review(
          [id],
          { status: 'accepted', userId: m.userId, testCaseId },
          tx,
        );
        out.push({ generatedCaseId: id, testCaseId });
      }
      await this.generations.review(
        reject,
        { status: 'rejected', userId: m.userId },
        tx,
      );
      await this.generations.review(
        restore,
        { status: 'new', userId: m.userId },
        tx,
      );
      return out;
    });

    return {
      accepted: created,
      rejected: reject.length,
      restored: restore.length,
      generation: await this.get(projectId, generationId),
    };
  }

  /** Keep all generated cases when uncapped; otherwise enforce explicit maxCases. */
  private trim(
    result: GenerationResult,
    maxCases: number | null,
  ): GenerationResult {
    if (maxCases === null) {
      return {
        scenarios: result.scenarios.filter((s) => s.cases.length > 0),
      };
    }
    let left = maxCases;
    return {
      scenarios: result.scenarios
        .map((s) => {
          const cases = s.cases.slice(0, Math.max(0, left));
          left -= cases.length;
          return { ...s, cases };
        })
        .filter((s) => s.cases.length > 0),
    };
  }
}
