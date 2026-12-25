import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { LlmError, LlmShapeError } from '../../ai/llm-client';
import type { AiTarget } from '../../ai/services/ai-settings.service';
import {
  AiJobsService,
  type JobCall,
  type JobRequest,
} from '../../ai/services/ai-jobs.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { FileStorage } from '../../storage/file-storage';
import { shortError } from '../../visual/browser';
import { CaptureError } from '../../visual/page-capturer';
import {
  type BrowserAction,
  type BrowserSignal,
  ExplorerBrowser,
  type ExplorerElement,
  type ExplorerOpen,
  type ExplorerPage,
  type Observation,
  type Shot,
} from '../explorer-browser';
import { blockedWord, safeUrl, sameOrigin } from '../guardrails';
import { type LiveScreen, LiveScreens } from '../live-screens';
import { ExplorerRepository } from '../repositories/explorer.repository';
import {
  type AiAction,
  Decision,
  MAX_ACTIONS_PER_TURN,
  prompt,
  SCHEMA,
  SYSTEM,
  WRONG_SHAPE,
} from './explorer-agent';

/** A reply in the wrong shape is usually a one-off: the same screen is asked again. */
const MAX_ASKS = 3;
const MAX_FINDINGS = 50;
const MAX_CASES = 10;
/** Steps that only show a problem; they are not something a person has to repeat. */
export const NOTICE = 'Noticed a problem';

export type ExplorationPlan = {
  sessionId: string;
  projectId: string;
  jobId: string;
  startedBy: string;
  target: AiTarget;
  open: ExplorerOpen;
  goal: string;
  maxSteps: number;
  timeBudgetS: number;
  blockedWords: string[];
  stopRequested: () => boolean;
};

type StopReason = 'done' | 'max_steps' | 'time' | 'stopped';
type Outcome = { summary: string; stopReason: StopReason | null };

const describe = (a: AiAction, element?: ExplorerElement) => {
  const label = element
    ? `"${element.name || element.role}"`
    : `element ${a.element}`;
  if (a.type === 'click') return `Clicked ${label}`;
  if (a.type === 'fill')
    return `Typed "${element?.role === 'password' ? '••••' : a.value.slice(0, 80)}" into ${label}`;
  if (a.type === 'select') return `Chose "${a.value.slice(0, 80)}" in ${label}`;
  if (a.type === 'goto') return `Opened ${safeUrl(a.url)}`;
  return 'Went back';
};

/** The action the browser may carry out, or why it may not. */
export function permitted(
  a: AiAction,
  element: ExplorerElement | undefined,
  currentUrl: string,
  blockedWords: string[],
): BrowserAction | { refusal: string } {
  const banned = (text: string) => {
    const word = blockedWord(text, blockedWords);
    return word
      ? { refusal: `Blocked: the explorer never uses "${word}".` }
      : null;
  };
  if (a.type === 'back') return { type: 'back' };
  if (a.type === 'goto') {
    let url: URL;
    try {
      url = new URL(a.url, currentUrl);
    } catch {
      return { refusal: 'That is not an address.' };
    }
    if (!sameOrigin(url.href, currentUrl))
      return { refusal: 'Blocked: that address is outside this website.' };
    return (
      banned(`${url.pathname} ${url.search}`) ?? {
        type: 'goto',
        url: url.href,
      }
    );
  }
  if (!element)
    return { refusal: `There is no element ${a.element} on this screen.` };
  if (a.type === 'fill')
    return { type: 'fill', element: element.id, value: a.value };
  if (a.type === 'select')
    return (
      banned(a.value) ?? {
        type: 'select',
        element: element.id,
        value: a.value,
      }
    );
  // an unnamed control could be anything, a bin icon included
  if (!element.name)
    return {
      refusal: 'Blocked: this control has no name, so it cannot be checked.',
    };
  return (
    banned(element.name) ??
    (element.href
      ? banned(new URL(element.href, currentUrl).pathname)
      : null) ?? {
      type: 'click',
      element: element.id,
    }
  );
}

async function ask(call: JobCall, request: JobRequest) {
  for (let tries = 1; ; tries++) {
    try {
      return await call(
        tries === 1
          ? request
          : { ...request, user: request.user + WRONG_SHAPE },
        Decision,
      );
    } catch (e) {
      if (!(e instanceof LlmShapeError) || tries >= MAX_ASKS) throw e;
    }
  }
}

/** Drives one exploration from start to end. Everything is saved as it happens. */
@Injectable()
export class ExplorerRunService {
  private readonly log = new Logger(ExplorerRunService.name);

  constructor(
    private readonly repo: ExplorerRepository,
    private readonly browser: ExplorerBrowser,
    private readonly storage: FileStorage,
    private readonly aiJobs: AiJobsService,
    private readonly notifications: NotificationsService,
    private readonly screens: LiveScreens,
  ) {}

  async run(plan: ExplorationPlan) {
    const screen = this.screens.open(plan.sessionId);
    try {
      await this.carryOut(plan, screen);
    } finally {
      // last: once there is nothing to watch, the outcome is saved
      await this.screens.close(plan.sessionId);
    }
  }

  private async carryOut(plan: ExplorationPlan, screen: LiveScreen) {
    const outcome: Outcome = { summary: '', stopReason: null };
    let failure: string | null = null;
    try {
      await this.aiJobs.execute(plan.jobId, plan.target, async (call) => {
        try {
          await this.explore(plan, call, outcome, screen);
        } catch (e) {
          if (e instanceof LlmError) throw e;
          if (!(e instanceof CaptureError))
            this.log.error(`Exploration ${plan.sessionId} failed`, e);
          failure =
            e instanceof CaptureError
              ? e.message
              : `The browser stopped: ${shortError(e)}`;
        }
        return outcome;
      });
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }
    await this.notifications.send({
      projectId: plan.projectId,
      to: [plan.startedBy],
      kind: failure ? 'fail' : 'ai',
      event: 'ai_finished',
      title: failure ? 'AI Explorer stopped early' : 'AI Explorer finished',
      body: failure ?? outcome.summary,
      href: `/ai-explorer?project=${plan.projectId}`,
    });
    await this.repo.update(plan.sessionId, {
      status: failure
        ? 'failed'
        : outcome.stopReason === 'stopped'
          ? 'cancelled'
          : 'succeeded',
      error: failure,
      summary: outcome.summary || null,
      stopReason: outcome.stopReason,
      finishedAt: new Date().toISOString(),
    });
  }

  private async explore(
    plan: ExplorationPlan,
    call: JobCall,
    out: Outcome,
    screen: LiveScreen,
  ) {
    const deadline = Date.now() + plan.timeBudgetS * 1000;
    const page = await this.browser.open(plan.open);
    try {
      // from here on: the sign-in is not shown
      screen.attach((onFrame) => page.cast(onFrame));
      const history: string[] = [];
      const seenFindings = new Set<string>();
      const seenCases = new Set<string>();
      let seq = 0;
      let used = 0;
      let lastStep: string | null = null;

      const step = async (
        url: string,
        action: string,
        shot: Shot,
        problem: string | null = null,
      ) => {
        const key = `projects/${plan.projectId}/explorer/${plan.sessionId}/${randomUUID()}.png`;
        await this.storage.put(key, shot.png, 'image/png');
        lastStep = await this.repo.addStep({
          sessionId: plan.sessionId,
          seq: ++seq,
          url,
          action: action.slice(0, 500),
          outcome: problem,
          x: shot.point?.x ?? null,
          y: shot.point?.y ?? null,
          screenshotKey: key,
        });
      };

      const keep = async (
        findings: (Omit<BrowserSignal, 'kind' | 'severity'> & {
          kind:
            'bug' | 'console_error' | 'ux' | 'accessibility' | 'performance';
          severity: 'critical' | 'high' | 'medium' | 'low';
        })[],
        fromAi: boolean,
        observation: Observation,
      ) => {
        const fresh = findings.filter((f) => {
          const id = f.title.toLowerCase();
          if (!f.title || seenFindings.size >= MAX_FINDINGS) return false;
          return !seenFindings.has(id) && !!seenFindings.add(id);
        });
        if (!fresh.length) return;
        // the screen the problem was seen on is its picture
        await step(
          observation.url,
          `${NOTICE}: ${fresh[0].title}`,
          await page.shot(),
        );
        for (const f of fresh)
          await this.repo.addFinding({
            sessionId: plan.sessionId,
            stepId: lastStep,
            severity: f.severity,
            kind: f.kind,
            fromAi,
            title: f.title,
            page: f.page,
            evidence: f.evidence,
          });
      };

      await step(
        safeUrl(plan.open.url),
        `Opened ${safeUrl(plan.open.url)}`,
        await page.shot(),
      );

      for (;;) {
        screen.say('thinking');
        const seen = await page.observe();
        screen.at(seen.url);
        await keep(seen.signals, false, seen);
        if (plan.stopRequested()) out.stopReason = 'stopped';
        else if (used >= plan.maxSteps) out.stopReason = 'max_steps';
        else if (Date.now() >= deadline) out.stopReason = 'time';
        if (out.stopReason) return;

        const current = await page.shot();
        const request: JobRequest = {
          system: SYSTEM,
          user: prompt({
            goal: plan.goal,
            history,
            reported: [...seenFindings.values()],
            observation: seen,
            stepsLeft: plan.maxSteps - used,
          }),
          images: [
            { label: 'Current screen', data: current.png.toString('base64') },
          ],
          schema: SCHEMA,
          effort: 'low',
          maxTokens: 4_000,
        };
        const decision = await ask(call, request);
        out.summary = decision.summary || out.summary;
        await keep(
          decision.findings.map((f) => ({ ...f, page: seen.url })),
          true,
          seen,
        );
        for (const c of decision.testCases) {
          const id = c.title.toLowerCase();
          const steps = c.steps.filter((s) => s.action);
          if (c.title.length < 3 || !steps.length) continue;
          if (seenCases.has(id) || seenCases.size >= MAX_CASES) continue;
          seenCases.add(id);
          await this.repo.addCase({
            sessionId: plan.sessionId,
            title: c.title,
            preconditions: c.preconditions,
            priority: c.priority,
            steps,
          });
        }
        if (decision.done || !decision.actions.length) {
          out.stopReason = 'done';
          return;
        }

        for (const a of decision.actions.slice(0, MAX_ACTIONS_PER_TURN)) {
          if (plan.stopRequested() || used >= plan.maxSteps) break;
          if (Date.now() >= deadline) break;
          used++;
          const element = seen.elements.find((e) => e.id === a.element);
          const allowed = permitted(a, element, seen.url, plan.blockedWords);
          const label = describe(a, element);
          const before = await page.shot(
            'refusal' in allowed ? undefined : element?.id,
          );
          screen.say('acting', label, before.point);
          const problem =
            'refusal' in allowed
              ? allowed.refusal
              : (await page.act(allowed)).problem;
          await step(seen.url, label, before, problem);
          history.push(`${used}. ${label} → ${problem ?? 'ok'}`);
          // after these the screen may be another one: look again before going on
          if (problem || !['fill', 'select'].includes(a.type)) break;
        }
      }
    } finally {
      await this.close(page);
    }
  }

  private close(page: ExplorerPage) {
    return page.close().catch(() => undefined);
  }
}
