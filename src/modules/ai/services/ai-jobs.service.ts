import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { z } from 'zod';
import { NotificationsService } from '../../notifications/services/notifications.service';
import {
  type RealtimeDomain,
  RealtimeService,
} from '../../realtime/realtime.service';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';
import { AiCatalog } from '../catalog';
import {
  LlmClient,
  LlmError,
  LlmShapeError,
  type LlmRequest,
} from '../llm-client';
import {
  type AiJobKind,
  type AiJobRow,
  AiJobsRepository,
} from '../repositories/ai-jobs.repository';
import { type AiTarget, AiSettingsService } from './ai-settings.service';
import { reportSystemEvent } from '../../../common/system-events';

export type JobRequest = Omit<LlmRequest, 'provider' | 'apiKey' | 'model'>;
/** One model call inside a job: validated reply, usage added to the job. */
export type JobCall = <S extends z.ZodType>(
  request: JobRequest,
  schema: S,
) => Promise<z.infer<S>>;

const BACKGROUND: Partial<
  Record<AiJobKind, { done: string; failed: string; href: string }>
> = {
  test_generation: {
    done: 'Test cases are ready to review',
    failed: 'Test generation failed',
    href: '/test-generator',
  },
  script_generation: {
    done: 'The automation script is ready',
    failed: 'Script generation failed',
    href: '/automation',
  },
  requirement_analysis: {
    done: 'Requirement analysis finished',
    failed: 'Requirement analysis failed',
    href: '/requirements',
  },
};

/**
 * Every AI job is one ai_jobs row: who asked, which model, tokens, cost (the monthly budget sums it).
 * `begin()` checks the model + budget and records the job (fast, inside the HTTP request);
 * `execute()` runs one or more model calls (slow — callers run it in the background) and stores the result
 * through `persist` before marking the job succeeded, so pollers never see "succeeded" without results.
 */
@Injectable()
export class AiJobsService implements OnApplicationBootstrap {
  private readonly log = new Logger(AiJobsService.name);

  constructor(
    private readonly jobs: AiJobsRepository,
    private readonly settings: AiSettingsService,
    private readonly llm: LlmClient,
    private readonly catalog: AiCatalog,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  async onApplicationBootstrap() {
    const stale = await this.jobs.failUnfinished(
      'Interrupted because the server restarted. Run it again.',
    );
    if (stale.length)
      this.log.warn(`Marked ${stale.length} unfinished AI job(s) as failed`);
  }

  async begin(input: {
    workspaceId: string;
    projectId: string | null;
    userId: string;
    kind: AiJobKind;
    tier: 'default' | 'light';
    input: Record<string, unknown>;
  }): Promise<{ job: AiJobRow; target: AiTarget }> {
    await this.planLimits.assertAiTurnAllowed(input.workspaceId, input.kind);
    const target = await this.settings.target(
      input.workspaceId,
      input.tier,
      input.kind,
    );
    const job = await this.jobs.create({
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      kind: input.kind,
      model: target.model.id,
      input: input.input,
      requestedBy: input.userId,
    });
    return { job, target };
  }

  /** Runs `work` (which may make several calls, also in parallel). Throws LlmError with a user-facing message. */
  async execute<T>(
    jobId: string,
    target: AiTarget,
    work: (call: JobCall) => Promise<T>,
    persist?: (result: T) => Promise<unknown>,
  ): Promise<T> {
    await this.jobs.markRunning(jobId);
    const usage = {
      model: target.model.id,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    };
    const call: JobCall = async (request, schema) => {
      const res = await this.llm.generate({
        ...request,
        provider: target.model.provider,
        apiKey: target.apiKey,
        model: target.model.model,
      });
      // Record what really answered (a server-side fallback may switch models).
      usage.model = `${target.model.provider}:${res.model}`;
      usage.inputTokens += res.inputTokens;
      usage.outputTokens += res.outputTokens;
      usage.costUsd += this.catalog.cost(
        target.model.id,
        res.inputTokens,
        res.outputTokens,
      );
      const parsed = schema.safeParse(res.json);
      if (!parsed.success) {
        // name the first field that did not fit, so a failure can be traced
        const issue = parsed.error.issues[0];
        const at = issue?.path.length ? issue.path.join('.') : 'reply';
        this.log.warn(
          `AI job ${jobId}: reply did not fit at ${at}: ${issue?.message ?? ''}`,
        );
        throw new LlmShapeError(
          `The AI reply did not have the expected shape (${at}). Please try again.`,
        );
      }
      return parsed.data;
    };
    try {
      const result = await work(call);
      await persist?.(result);
      await this.jobs.succeed(jobId, { ...usage, output: result });
      await this.announce(jobId, null);
      return result;
    } catch (e) {
      const message =
        e instanceof LlmError
          ? e.message
          : `Something went wrong while talking to the AI (${String(
              e instanceof Error ? e.message : e,
            )
              .split('\n')[0]
              .slice(0, 200)}).`;
      if (!(e instanceof LlmError))
        this.log.error(
          `AI job ${jobId} failed`,
          e instanceof Error ? e.stack : e,
        );
      await this.jobs.fail(jobId, message, usage);
      reportSystemEvent({
        kind: 'job',
        message,
        details: { jobId, model: usage.model },
      });
      await this.announce(jobId, message);
      throw new LlmError(message);
    }
  }

  /** Jobs that go on in the background: their owner may be elsewhere by the time they end. */
  private async announce(jobId: string, error: string | null) {
    const job = await this.jobs.find(jobId).catch(() => undefined);
    const about = job && BACKGROUND[job.kind];
    if (!about) return;
    await this.notifications.send({
      workspaceId: job.workspaceId,
      projectId: job.projectId ?? undefined,
      to: [job.requestedBy],
      kind: error === null ? 'ai' : 'fail',
      event: 'ai_finished',
      title: error === null ? about.done : about.failed,
      body: error ?? '',
      href: about.href,
    });
    const domain: RealtimeDomain | null =
      job.kind === 'test_generation'
        ? 'test_cases'
        : job.kind === 'script_generation'
          ? 'automation'
          : job.kind === 'requirement_analysis'
            ? 'requirements'
            : null;
    if (domain) {
      this.realtime.emitToWorkspace(
        job.workspaceId,
        domain,
        job.projectId ?? undefined,
      );
    }
  }

  find(jobId: string) {
    return this.jobs.find(jobId);
  }
}
