import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { TokenService } from '../../security/token.service';
import { Roles } from '../../workspaces/roles';
import { PrErrors } from '../pr-impact.errors';
import { PrImpactRepository } from '../repositories/pr-impact.repository';
import { PrWebhooksRepository } from '../repositories/pr-webhooks.repository';
import { PrActionsService } from './pr-actions.service';
import { PrImpactService } from './pr-impact.service';

const ACTIONS = ['opened', 'reopened', 'synchronize'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type GithubPullEvent = {
  action?: string;
  pull_request?: { number?: number };
  repository?: { full_name?: string };
};

/** What GitHub signs a call with: "sha256=<hex HMAC of the raw body>". */
export const signature = (secret: string, body: Buffer) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

@Injectable()
export class PrWebhookService {
  private readonly log = new Logger(PrWebhookService.name);
  private readonly working = new Set<string>();

  constructor(
    private readonly hooks: PrWebhooksRepository,
    private readonly pulls: PrImpactRepository,
    private readonly impact: PrImpactService,
    private readonly tokens: TokenService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
    private readonly actions: PrActionsService,
  ) {}

  private url(projectId: string) {
    const api = process.env.API_URL ?? 'http://localhost:4000';
    return `${api.replace(/\/$/, '')}/webhooks/github/${projectId}`;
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

    const number = body.pull_request?.number;
    const repo = body.repository?.full_name ?? '';
    if (
      event !== 'pull_request' ||
      !ACTIONS.includes(body.action ?? '') ||
      !number ||
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)
    )
      return { accepted: false };
    // GitHub waits only a few seconds: answer now, work afterwards
    void this.analyze(projectId, repo, number).catch((e: unknown) =>
      this.log.warn(`PR #${number} of ${projectId}: ${String(e)}`),
    );
    return { accepted: true };
  }

  private async analyze(projectId: string, repo: string, number: number) {
    const key = `${projectId}:${repo.toLowerCase()}#${number}`;
    if (this.working.has(key)) return;
    this.working.add(key);
    try {
      const owner = await this.hooks.owner(projectId);
      if (
        !owner ||
        owner.role === 'none' ||
        !Roles.atLeast(owner.role, 'member')
      )
        return;
      await this.impact.sync(projectId);
      // a repository the project does not read is ignored
      const id = await this.pulls.idByNumber(projectId, repo, number);
      if (!id) return;
      await this.impact.analyze({ ...owner, role: owner.role }, projectId, id);
      // the token may not be allowed to write statuses: the analysis still counts
      await this.actions
        .status(projectId, id)
        .catch((e: unknown) =>
          this.log.warn(`Status of PR #${number} not written: ${String(e)}`),
        );
      await this.notifications.send({
        projectId,
        kind: 'ai',
        event: 'ai_finished',
        title: 'A pull request was analyzed',
        body: `PR #${number} · impact analysis and risk score are ready`,
        href: `/pull-requests?project=${projectId}`,
      });
      await this.realtime.emitForProject(projectId, 'pull_requests');
    } finally {
      this.working.delete(key);
    }
  }
}
