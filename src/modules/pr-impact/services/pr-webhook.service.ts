import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import {
  prImpactConfig,
  type PrImpactConfig,
} from '../../../config/pr-impact.config';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { TokenService } from '../../security/token.service';
import { Roles } from '../../workspaces/roles';
import { PrErrors } from '../pr-impact.errors';
import { PrWebhooksRepository } from '../repositories/pr-webhooks.repository';
import { PrActionsService } from './pr-actions.service';
import { PrImpactService } from './pr-impact.service';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';

/**
 * Events that change what a pull request contains: analyzed (after a quiet moment) — unless it is a draft,
 * which its author says is not ready: a draft is saved only, and analyzed when it is marked ready for review.
 */
const ANALYZE = ['opened', 'reopened', 'synchronize', 'ready_for_review'];
/** Events that only change its state: saved at once, not analyzed. */
const STATE = ['closed', 'edited', 'converted_to_draft'];
/** States after which an analysis still waiting for its quiet moment is not wanted any more. */
const CANCELS = ['closed', 'converted_to_draft'];
/** People GitHub says belong to the repository; anyone else's pull request costs no AI and sends no code. */
const TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export type GithubPullEvent = {
  action?: string;
  pull_request?: {
    number?: number;
    title?: string;
    draft?: boolean;
    author_association?: string;
    head?: { repo?: { full_name?: string } | null };
  };
  repository?: { full_name?: string };
};

/** What GitHub signs a call with: "sha256=<hex HMAC of the raw body>". */
export const signature = (secret: string, body: Buffer) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

@Injectable()
export class PrWebhookService implements OnModuleDestroy {
  private readonly log = new Logger(PrWebhookService.name);
  private readonly working = new Set<string>();
  /** a pull request waiting for its quiet moment, by project:repo#number */
  private readonly waiting = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly hooks: PrWebhooksRepository,
    private readonly impact: PrImpactService,
    private readonly tokens: TokenService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
    @Inject(prImpactConfig.KEY) private readonly pr: PrImpactConfig,
    private readonly actions: PrActionsService,
    private readonly plans: PlanLimitsService,
  ) {}

  onModuleDestroy() {
    for (const t of this.waiting.values()) clearTimeout(t);
    this.waiting.clear();
  }

  private url(projectId: string) {
    return `${this.cfg.apiUrl.replace(/\/$/, '')}/webhooks/github/${projectId}`;
  }

  async get(projectId: string) {
    const row = await this.hooks.find(projectId);
    return {
      enabled: !!row,
      url: this.url(projectId),
      lastEventAt: row?.lastEventAt ?? null,
    };
  }

  /** A new secret each time; it is shown once. */
  async enable(projectId: string, userId: string) {
    const secret = randomBytes(24).toString('hex');
    await this.hooks.save(projectId, this.tokens.encrypt(secret), userId);
    return { ...(await this.get(projectId)), secret };
  }

  async disable(projectId: string) {
    await this.hooks.delete(projectId);
  }

  async receive(
    projectId: string,
    given: string | undefined,
    event: string | undefined,
    raw: Buffer | undefined,
    body: GithubPullEvent,
  ) {
    const row = UUID.test(projectId)
      ? await this.hooks.find(projectId)
      : undefined;
    // same answer for "no such hook" and "wrong signature": nothing to probe
    if (!row || !raw || !given) throw PrErrors.badSignature();
    const expected = Buffer.from(
      signature(this.tokens.decrypt(row.secretEncrypted), raw),
    );
    const actual = Buffer.from(given);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
      throw PrErrors.badSignature();
    await this.hooks.touch(projectId);
    // a workspace below the Team plan keeps the hook but nothing is analyzed
    if (!(await this.plans.projectHasFeature(projectId, 'prImpact')))
      return { accepted: false, ignored: 'plan' };

    const pull = body.pull_request;
    const number = pull?.number;
    const repo = body.repository?.full_name ?? '';
    const action = body.action ?? '';
    if (
      event !== 'pull_request' ||
      ![...ANALYZE, ...STATE].includes(action) ||
      !number ||
      !SLUG.test(repo)
    )
      return { accepted: false };
    // a fork's pull request runs code nobody here wrote: never sent to the AI
    if (pull?.head?.repo?.full_name?.toLowerCase() !== repo.toLowerCase())
      return { accepted: false, ignored: 'fork' };

    const key = `${projectId}:${repo.toLowerCase()}#${number}`;
    // a push to a draft is saved like a change of state; it costs no AI until the draft is ready
    const draft = pull?.draft === true && action !== 'ready_for_review';
    if (STATE.includes(action) || draft) {
      if (draft || CANCELS.includes(action)) {
        clearTimeout(this.waiting.get(key));
        this.waiting.delete(key);
      }
      void this.impact
        .syncPull(projectId, repo, number)
        .then(() => this.realtime.emitForProject(projectId, 'pull_requests'))
        .catch((e: unknown) =>
          this.log.warn(`PR ${repo}#${number}: ${String(e)}`),
        );
      return draft ? { accepted: false, ignored: 'draft' } : { accepted: true };
    }
    if (!TRUSTED.includes(pull?.author_association ?? ''))
      return { accepted: false, ignored: 'outside_contributor' };

    // GitHub waits only a few seconds: answer now; analyze once the pushes stop for a moment
    clearTimeout(this.waiting.get(key));
    const timer = setTimeout(() => {
      this.waiting.delete(key);
      void this.analyze(projectId, repo, number, pull?.title).catch(
        (e: unknown) => this.log.warn(`PR ${repo}#${number}: ${String(e)}`),
      );
    }, this.pr.webhookDelayMs);
    timer.unref?.();
    this.waiting.set(key, timer);
    return { accepted: true };
  }

  private async analyze(
    projectId: string,
    repo: string,
    number: number,
    title = '',
  ) {
    const key = `${projectId}:${repo.toLowerCase()}#${number}`;
    if (this.working.has(key)) return;
    this.working.add(key);
    const label = `${repo.split('/')[1]} #${number}${title ? ` ${title}` : ''}`;
    try {
      const owner = await this.hooks.owner(projectId);
      if (
        !owner ||
        owner.role === 'none' ||
        !Roles.atLeast(owner.role, 'member')
      )
        return;
      // a repository the project does not read is ignored
      const synced = await this.impact.syncPull(projectId, repo, number);
      // turned back into a draft while it waited: analyzed once it is ready again
      if (!synced || synced.draft) return;
      const id = synced.id;
      const member = { ...owner, role: owner.role };
      try {
        const done = await this.impact.tracked(projectId, id, () =>
          this.impact.analyze(member, projectId, id, { reuse: true }),
        );
        // the token may not be allowed to write statuses: the analysis still counts
        await this.actions
          .status(projectId, id)
          .catch((e: unknown) =>
            this.log.warn(`Status of ${label} not written: ${String(e)}`),
          );
        const a = done.analysis;
        await this.notifications.send({
          projectId,
          kind: 'ai',
          event: 'ai_finished',
          title: 'A pull request was analyzed',
          body: a
            ? `${label} · ${a.riskLevel} risk ${a.riskScore}/100 · ${a.selectedTests} of ${a.totalTests} tests to run${a.proposed.some((p) => p.status === 'proposed') ? ` · ${a.proposed.filter((p) => p.status === 'proposed').length} new tests proposed` : ''}`
            : label,
          href: `/pull-requests?project=${projectId}&pr=${id}`,
        });
      } catch (e) {
        // an automatic run that fails is told too, or nobody would know the pull request was not analyzed
        await this.notifications.send({
          projectId,
          kind: 'ai',
          event: 'ai_finished',
          title: 'A pull request could not be analyzed',
          body: `${label} · ${e instanceof Error ? e.message : String(e)}`.slice(
            0,
            400,
          ),
          href: `/pull-requests?project=${projectId}&pr=${id}`,
        });
        throw e;
      }
      await this.realtime.emitForProject(projectId, 'pull_requests');
    } finally {
      this.working.delete(key);
    }
  }
}
