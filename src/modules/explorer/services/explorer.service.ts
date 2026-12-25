import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { buffer } from 'node:stream/consumers';
import { visualConfig } from '../../../config/visual.config';
import { UnitOfWork } from '../../../db/database.module';
import { AiJobsService } from '../../ai/services/ai-jobs.service';
import { BugAttachmentsService } from '../../bugs/services/bug-attachments.service';
import { BugsService } from '../../bugs/services/bugs.service';
import { FileStorage } from '../../storage/file-storage';
import { TestCasesService } from '../../test-management/services/test-cases.service';
import { MAX_BROWSERS } from '../../visual/browser';
import { assertAllowedUrl, UrlNotAllowed } from '../../visual/url-guard';
import { type Membership, Roles } from '../../workspaces/roles';
import type { CreateExplorationDto } from '../dto/explorer.dto';
import { ExplorerErrors } from '../explorer.errors';
import { safeUrl } from '../guardrails';
import { LiveScreens } from '../live-screens';
import { ExplorerRepository } from '../repositories/explorer.repository';
import { ExplorerRunService, NOTICE } from './explorer-run.service';

const LIST_LIMIT = 50;

type Running = { sessionId: string | null; stop: boolean };

/**
 * The AI explorer of a project. Callers are authorised by ProjectAccessGuard (viewer reads, member starts).
 * Explorations run in this process, one per project.
 */
@Injectable()
export class ExplorerService implements OnApplicationBootstrap {
  private readonly log = new Logger(ExplorerService.name);
  private readonly running = new Map<string, Running>();
  private readonly reporting = new Set<string>();

  constructor(
    private readonly repo: ExplorerRepository,
    private readonly runner: ExplorerRunService,
    private readonly aiJobs: AiJobsService,
    private readonly storage: FileStorage,
    private readonly bugs: BugsService,
    private readonly bugFiles: BugAttachmentsService,
    private readonly testCases: TestCasesService,
    private readonly uow: UnitOfWork,
    private readonly screens: LiveScreens,
    @Inject(visualConfig.KEY)
    private readonly config: ConfigType<typeof visualConfig>,
  ) {}

  async onApplicationBootstrap() {
    await this.repo.failUnfinished(
      'Interrupted because the server restarted. Start it again.',
    );
  }

  list(projectId: string, page = 1, pageSize = LIST_LIMIT) {
    return this.repo.list(projectId, { page, pageSize });
  }

  async get(projectId: string, id: string) {
    const session = await this.require(projectId, id);
    const [steps, findings, cases] = await Promise.all([
      this.repo.steps(id),
      this.repo.findings(id),
      this.repo.cases(id),
    ]);
    return {
      ...session,
      steps: steps.map(
        ({ id: stepId, seq, url, action, outcome, x, y, ...rest }) => ({
          id: stepId,
          seq,
          url,
          action,
          outcome,
          x,
          y,
          createdAt: rest.createdAt,
          hasScreenshot: !!rest.screenshotKey,
        }),
      ),
      findings,
      cases,
    };
  }

  async start(m: Membership, projectId: string, dto: CreateExplorationDto) {
    const loginUrl = dto.login ? (dto.login.url ?? dto.url) : null;
    await this.assertUrl(dto.url);
    if (loginUrl && loginUrl !== dto.url) await this.assertUrl(loginUrl);

    // claimed before the first await that could let a second request in
    if (this.running.has(projectId))
      throw ExplorerErrors.busy(
        'An exploration of this project is already running.',
      );
    if (this.running.size >= MAX_BROWSERS)
      throw ExplorerErrors.busy(
        'The server is exploring other websites right now. Try again in a few minutes.',
      );
    const slot: Running = { sessionId: null, stop: false };
    this.running.set(projectId, slot);

    try {
      const goal = dto.goal ?? '';
      const maxSteps = dto.maxSteps ?? 15;
      const timeBudgetS = (dto.minutes ?? 5) * 60;
      const blockedWords = dto.blockedWords ?? [];
      const { job, target } = await this.aiJobs.begin({
        workspaceId: m.workspaceId,
        projectId,
        userId: m.userId,
        kind: 'explorer',
        tier: 'default',
        // never the credentials
        input: { url: safeUrl(dto.url), goal, maxSteps },
      });
      const sessionId = await this.repo.create({
        projectId,
        targetUrl: dto.url,
        goal,
        signedIn: !!dto.login,
        maxSteps,
        timeBudgetS,
        blockedWords,
        status: 'running',
        aiJobId: job.id,
        startedBy: m.userId,
      });
      slot.sessionId = sessionId;
      void this.runner
        .run({
          sessionId,
          projectId,
          jobId: job.id,
          startedBy: m.userId,
          target,
          open: {
            url: dto.url,
            login: dto.login
              ? {
                  url: loginUrl!,
                  username: dto.login.username,
                  password: dto.login.password,
                }
              : null,
          },
          goal,
          maxSteps,
          timeBudgetS,
          blockedWords,
          stopRequested: () => slot.stop,
        })
        .catch((e: unknown) =>
          this.log.error(`Exploration ${sessionId} was not saved`, e),
        )
        .finally(() => this.running.delete(projectId));
      return this.get(projectId, sessionId);
    } catch (e) {
      this.running.delete(projectId);
      throw e;
    }
  }

  /** What the browser of a running exploration shows; answers when it changes. */
  async live(projectId: string, id: string, after: number) {
    await this.require(projectId, id);
    const screen = this.screens.get(id);
    if (!screen) throw ExplorerErrors.notRunning();
    return screen.next(after);
  }

  /** The agent finishes what it is doing, then stops. */
  async stop(projectId: string, id: string) {
    await this.require(projectId, id);
    const slot = this.running.get(projectId);
    if (slot?.sessionId !== id) throw ExplorerErrors.notRunning();
    slot.stop = true;
    return this.get(projectId, id);
  }

  async delete(m: Membership, projectId: string, id: string) {
    const session = await this.require(projectId, id);
    if (session.startedById !== m.userId && !Roles.atLeast(m.role, 'admin'))
      throw ExplorerErrors.deleteNotAllowed();
    if (this.running.get(projectId)?.sessionId === id)
      throw ExplorerErrors.stillRunning();
    const keys = (await this.repo.steps(id))
      .map((s) => s.screenshotKey)
      .filter((k): k is string => !!k);
    await this.repo.delete(id);
    if (keys.length)
      await this.storage
        .delete(keys)
        .catch((e: unknown) =>
          this.log.warn(`Screenshots kept — ${String(e)}`),
        );
  }

  async screenshot(projectId: string, id: string, stepId: string) {
    await this.require(projectId, id);
    const step = await this.repo.step(id, stepId);
    const obj = step?.screenshotKey
      ? await this.storage.get(step.screenshotKey)
      : null;
    if (!obj) throw ExplorerErrors.imageNotFound();
    return obj;
  }

  /** Turns a finding into a bug with the steps that led to it and the screen it was seen on. */
  async reportBug(
    m: Membership,
    projectId: string,
    id: string,
    findingId: string,
  ) {
    await this.require(projectId, id);
    const finding = await this.requireFinding(id, findingId);
    if (finding.bugId || this.reporting.has(findingId))
      throw ExplorerErrors.alreadyReported();
    this.reporting.add(findingId);
    try {
      const steps = await this.repo.steps(id);
      const seenAt = steps.find((s) => s.id === finding.stepId);
      const path = steps
        .filter((s) => seenAt && s.seq <= seenAt.seq)
        .filter((s) => !s.action.startsWith(NOTICE))
        .map((s, i) => `${i + 1}. ${s.action}`)
        .join('\n');
      const bug = await this.bugs.create(m, projectId, {
        title:
          finding.title.length >= 3 ? finding.title : `Found: ${finding.title}`,
        description: `Found by the AI Explorer on ${finding.page}`,
        severity: finding.severity,
        priority: finding.severity,
        stepsToReproduce: path,
        actualResult: finding.evidence.slice(0, 5000),
      });
      await this.repo.updateFinding(findingId, { bugId: bug.id });
      await this.attachScreen(
        m,
        projectId,
        bug.id,
        seenAt?.screenshotKey ?? null,
      );
      return this.get(projectId, id);
    } finally {
      this.reporting.delete(findingId);
    }
  }

  /** "Not a problem": hidden from the counts, can be brought back. */
  async dismiss(
    projectId: string,
    id: string,
    findingId: string,
    dismissed: boolean,
  ) {
    await this.require(projectId, id);
    await this.requireFinding(id, findingId);
    await this.repo.updateFinding(findingId, {
      dismissedAt: dismissed ? new Date().toISOString() : null,
    });
    return this.get(projectId, id);
  }

  /** A proposal becomes a draft test case: a person still has to review it. */
  async addCase(m: Membership, projectId: string, id: string, caseId: string) {
    await this.require(projectId, id);
    const proposal = await this.repo.case(id, caseId);
    if (!proposal) throw ExplorerErrors.caseNotFound();
    if (proposal.testCaseId) throw ExplorerErrors.alreadyAdded();
    await this.uow.run(async (tx) => {
      const testCaseId = await this.testCases.createInTransaction(
        m,
        projectId,
        {
          title: proposal.title,
          preconditions: proposal.preconditions,
          priority: proposal.priority,
          status: 'draft',
          tags: ['ai-explorer'],
          steps: proposal.steps as { action: string; expected: string }[],
        },
        tx,
      );
      if (!(await this.repo.linkCase(caseId, testCaseId, tx)))
        throw ExplorerErrors.alreadyAdded();
    });
    return this.get(projectId, id);
  }

  private async attachScreen(
    m: Membership,
    projectId: string,
    bugId: string,
    key: string | null,
  ) {
    if (!key) return;
    try {
      const obj = await this.storage.get(key);
      if (!obj) return;
      const data = await buffer(obj.body);
      await this.bugFiles.upload(m, projectId, bugId, {
        originalname: 'explorer-screen.png',
        size: data.length,
        buffer: data,
      });
    } catch (e) {
      // the bug matters more than its picture
      this.log.warn(`Screenshot not attached to the bug — ${String(e)}`);
    }
  }

  private async assertUrl(url: string) {
    try {
      await assertAllowedUrl(url, this.config.allowPrivateHosts);
    } catch (e) {
      if (e instanceof UrlNotAllowed)
        throw ExplorerErrors.urlNotAllowed(e.message);
      throw e;
    }
  }

  private async require(projectId: string, id: string) {
    const session = await this.repo.find(projectId, id);
    if (!session) throw ExplorerErrors.notFound();
    return session;
  }

  private async requireFinding(sessionId: string, findingId: string) {
    const finding = await this.repo.finding(sessionId, findingId);
    if (!finding) throw ExplorerErrors.findingNotFound();
    return finding;
  }
}
