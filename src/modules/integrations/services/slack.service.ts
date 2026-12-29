import { Inject, Injectable, Logger } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { TokenService } from '../../security/token.service';
import type { Membership } from '../../workspaces/roles';
import type { ConnectSlackDto, SlackSettingsDto } from '../dto/slack.dto';
import { IntegrationErrors } from '../integrations.errors';
import { IntegrationsRepository } from '../repositories/integrations.repository';
import { SlackClient } from '../slack-client';
import { PlanLimitsService } from '../../workspaces/services/plan-limits.service';

export type FinishedRun = {
  id: string;
  number: number;
  name: string;
  status: string;
  environment: string;
  branch: string | null;
  total: number;
  passed: number;
  failed: number;
  blocked: number;
  flaky: number;
  skipped: number;
  retest: number;
  untested: number;
  /** ran, but left out of all the numbers above */
  quarantined: number;
};

/** Slack's mrkdwn control characters — user text must not become links or mentions. */
export const escapeSlack = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

@Injectable()
export class SlackService {
  private readonly logger = new Logger(SlackService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly tokens: TokenService,
    private readonly slack: SlackClient,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
    private readonly plans: PlanLimitsService,
  ) {}

  /** Never returns the webhook URL: whoever has it can post to the channel. */
  async get(workspaceId: string) {
    const row = await this.repo.findSlack(workspaceId);
    return {
      connected: !!row,
      channel: row?.channel || null,
      status: row?.status ?? null,
      lastError: row?.lastError ?? null,
      connectedAt: row?.connectedAt ?? null,
      connectedBy: row?.connectedBy ?? null,
      /** false = failed runs only */
      notifyAll: row?.notifyAll ?? false,
      /** also when a schedule starts a run */
      notifyStarted: row?.notifyStarted ?? true,
    };
  }

  /** Saved only after Slack accepted a first message. */
  async connect(m: Membership, dto: ConnectSlackDto) {
    await this.deliver(
      dto.webhookUrl,
      'Veriqa is connected. Failed test runs will be reported here.',
    );
    await this.repo.saveSlack(m.workspaceId, {
      secret: this.tokens.encrypt(dto.webhookUrl),
      channel: dto.channel ?? '',
      userId: m.userId,
    });
    return this.get(m.workspaceId);
  }

  async update(workspaceId: string, dto: SlackSettingsDto) {
    const { notifyAll, notifyStarted } = dto;
    const choices = { notifyAll, notifyStarted };
    if (!(await this.repo.setSlackChoices(workspaceId, choices)))
      throw IntegrationErrors.slackNotConnected();
    return this.get(workspaceId);
  }

  async test(workspaceId: string) {
    const row = await this.repo.findSlack(workspaceId);
    if (!row?.secret) throw IntegrationErrors.slackNotConnected();
    try {
      await this.deliver(
        this.tokens.decrypt(row.secret),
        'Test message from Veriqa.',
      );
    } catch (e) {
      await this.repo.markSlack(workspaceId, (e as Error).message);
      throw e;
    }
    await this.repo.markSlack(workspaceId, null);
    return this.get(workspaceId);
  }

  async disconnect(workspaceId: string) {
    if (!(await this.repo.deleteSlack(workspaceId)))
      throw IntegrationErrors.slackNotConnected();
  }

  /** Posts a ready text to the channel of the project's workspace. Never throws; false = it did not arrive. */
  async post(projectId: string, text: string) {
    try {
      const project = await this.repo.findProject(projectId);
      const row = project && (await this.repo.findSlack(project.workspaceId));
      if (!project || !row?.secret) return false;
      try {
        await this.deliver(this.tokens.decrypt(row.secret), text);
        await this.repo.markSlack(project.workspaceId, null);
        return true;
      } catch (e) {
        await this.repo.markSlack(project.workspaceId, (e as Error).message);
        throw e;
      }
    } catch (e) {
      this.logger.warn(
        `Slack message for project ${projectId} failed: ${(e as Error).message}`,
      );
      return false;
    }
  }

  /**
   * Called after a run finishes: failed runs always, passed ones when the workspace asked for all.
   * Never throws: a Slack problem must not fail the run.
   */
  async notifyRunFinished(projectId: string, run: FinishedRun) {
    const failed = run.status === 'failed';
    // cancelled runs have no result to report
    if (!failed && run.status !== 'passed') return;
    try {
      const project = await this.repo.findProject(projectId);
      if (!project) return;
      const row = await this.repo.findSlack(project.workspaceId);
      if (!row?.secret || (!failed && !row.notifyAll)) return;
      // Slack alerts are part of the integrations of paid plans
      if (!(await this.plans.hasFeature(project.workspaceId, 'integrations')))
        return;
      const url = `${this.cfg.appUrl.replace(/\/$/, '')}/executions/${run.id}?project=${projectId}`;
      const counts = [
        failed || run.failed ? `${run.failed} failed` : '',
        run.blocked ? `${run.blocked} blocked` : '',
        `${run.passed} passed`,
        // everything else that makes up the total: the numbers must add up
        run.flaky ? `${run.flaky} flaky` : '',
        run.skipped ? `${run.skipped} skipped` : '',
        run.retest ? `${run.retest} retest` : '',
        run.quarantined ? `${run.quarantined} quarantined` : '',
        run.untested ? `${run.untested} untested` : '',
        `${run.total} total`,
      ].filter(Boolean);
      const where = [run.environment, run.branch].filter(Boolean).join(' · ');
      const text = [
        `${failed ? ':red_circle: *Test run failed*' : ':large_green_circle: *Test run passed*'} — ${escapeSlack(project.name)} (${project.key})`,
        `#${run.number} ${escapeSlack(run.name)}${where ? ` · ${escapeSlack(where)}` : ''}`,
        counts.join(' · '),
        `<${url}|Open in Veriqa>`,
      ].join('\n');
      await this.post(projectId, text);
    } catch (e) {
      this.logger.warn(
        `Slack notification for run ${run.id} failed: ${(e as Error).message}`,
      );
    }
  }

  private async deliver(url: string, text: string) {
    try {
      await this.slack.post(url, text);
    } catch (e) {
      throw IntegrationErrors.slackFailed((e as Error).message);
    }
  }
}
