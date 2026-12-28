import { Injectable } from '@nestjs/common';
import { ProjectsService } from '../../projects/services/projects.service';
import { TokenService } from '../../security/token.service';
import type { Membership } from '../../workspaces/roles';
import type {
  TriggerCiDto,
  UpsertCiConnectionDto,
} from '../dto/ci-connection.dto';
import { ExecutionErrors } from '../executions.errors';
import { GithubCiClient } from '../github-ci-client';
import { CiConnectionsRepository } from '../repositories/ci-connections.repository';
import { missingWorkflowParts, workflowTemplate } from '../workflow-setup';
import { RunsRepository } from '../repositories/runs.repository';
import { GithubConnectionService } from './github-connection.service';

@Injectable()
export class CiConnectionsService {
  constructor(
    private readonly repo: CiConnectionsRepository,
    private readonly runs: RunsRepository,
    private readonly github: GithubCiClient,
    private readonly tokens: TokenService,
    private readonly githubConn: GithubConnectionService,
    private readonly projects: ProjectsService,
  ) {}

  async get(projectId: string) {
    const view = await this.repo.findView(projectId);
    if (!view) return null;
    if (view.tokenLast4) return view;
    const project = await this.projects.findById(projectId);
    const ws = project
      ? await this.githubConn.get(project.workspaceId)
      : undefined;
    return {
      ...view,
      tokenLast4: ws?.connection?.tokenLast4 ?? null,
    };
  }

  async upsert(m: Membership, projectId: string, dto: UpsertCiConnectionDto) {
    const existing = await this.repo.findSecret(projectId);
    let rawToken = dto.githubToken?.trim() || undefined;
    let tokenEncrypted: string | null = existing?.tokenEncrypted ?? null;
    let tokenLast4: string | null = existing?.tokenLast4 ?? null;

    if (rawToken) {
      tokenEncrypted = this.tokens.encrypt(rawToken);
      tokenLast4 = rawToken.slice(-4);
    } else if (existing?.tokenEncrypted) {
      rawToken = this.tokens.decrypt(existing.tokenEncrypted);
    } else {
      const wsToken = await this.githubConn.resolveTokenOrNull(m.workspaceId);
      if (!wsToken) throw ExecutionErrors.ciTokenRequired();
      rawToken = wsToken;
      tokenEncrypted = null;
      tokenLast4 = null;
    }

    // Verify repo & token against GitHub API before saving.
    const workflows = await this.github.listWorkflows(
      dto.repoOwner,
      dto.repoName,
      rawToken,
    );

    const conn = await this.repo.upsert({
      projectId,
      repoOwner: dto.repoOwner,
      repoName: dto.repoName,
      workflowId: dto.workflowId ?? existing?.workflowId ?? 'playwright.yml',
      defaultBranch: dto.defaultBranch ?? existing?.defaultBranch ?? 'main',
      tokenEncrypted,
      tokenLast4,
      connectedBy: m.userId,
    });

    return { connection: conn, workflows };
  }

  async remove(projectId: string) {
    const deleted = await this.repo.delete(projectId);
    if (!deleted) throw ExecutionErrors.ciNotConnected();
  }

  async listWorkflows(projectId: string) {
    const { row, token } = await this.requireSecretAndToken(projectId);
    return this.github.listWorkflows(row.repoOwner, row.repoName, token);
  }

  /** With the project's own token when it has one, which the workspace's GitHub account may not replace. */
  async listBranches(projectId: string) {
    const { row, token } = await this.requireSecretAndToken(projectId);
    const branches = await this.github.listBranches(
      row.repoOwner,
      row.repoName,
      token,
    );
    const isDefault = (b: { name: string }) =>
      Number(b.name === row.defaultBranch);
    return branches.sort((a, b) => isDefault(b) - isDefault(a));
  }

  async listRuns(projectId: string) {
    const { row, token } = await this.requireSecretAndToken(projectId);
    return this.github.listRuns(
      row.repoOwner,
      row.repoName,
      row.workflowId,
      token,
    );
  }

  async trigger(
    projectId: string,
    dto: TriggerCiDto,
    userId?: string,
    inputs?: Record<string, string>,
    /** a schedule or a choice of suites gives the run its name */
    as?: { trigger: 'schedule' | 'ci'; name: string; description?: string },
  ) {
    const { row, token } = await this.requireSecretAndToken(projectId);
    const ref = dto.branch || row.defaultBranch;
    const dispatch = (sent?: Record<string, string>) =>
      this.github.dispatchWorkflow({
        repoOwner: row.repoOwner,
        repoName: row.repoName,
        workflowId: row.workflowId,
        ref,
        token,
        inputs: sent,
      });
    const refused = (e: unknown) =>
      /unexpected inputs/i.test((e as Error).message);
    try {
      if (as?.name)
        // the name is a nicety: a workflow that cannot take it still runs
        await dispatch({ ...inputs, run_name: as.name }).catch((e) => {
          if (!refused(e)) throw e;
          return dispatch(inputs);
        });
      else await dispatch(inputs);
    } catch (e) {
      if (inputs?.grep && refused(e))
        throw ExecutionErrors.workflowInputMissing(row.workflowId);
      throw e;
    }
    const project = await this.projects.findById(projectId);
    const actionsUrl = `https://github.com/${row.repoOwner}/${row.repoName}/actions`;
    const runId = await this.runs.create({
      projectId,
      kind: 'automated',
      name: as?.name ?? `${row.workflowId || 'GitHub CI'} (${ref})`,
      description: as?.description ?? '',
      status: 'queued',
      trigger: as?.trigger ?? 'ci',
      environment: project?.defaultEnvironment ?? 'staging',
      build: null,
      branch: ref,
      commitSha: null,
      ciProvider: 'github_actions',
      ciUrl: actionsUrl,
      browsers: [],
      apiTokenId: null,
      triggeredBy: userId ?? null,
      rerunOfId: null,
      startedAt: null,
    });
    return {
      triggered: true,
      branch: ref,
      workflowId: row.workflowId,
      actionsUrl,
      runId,
    };
  }

  /**
   * Opens a pull request that adds `.github/workflows/<workflow>.yml` to the connected repo. A workflow that is
   * already there is left alone: the error lists the lines it lacks.
   */
  async setupWorkflowPr(projectId: string) {
    const { row, token } = await this.requireSecretAndToken(projectId);
    const workflowFile =
      row.workflowId &&
      (row.workflowId.endsWith('.yml') || row.workflowId.endsWith('.yaml'))
        ? row.workflowId.split('/').pop()!
        : 'playwright.yml';

    const path = `.github/workflows/${workflowFile}`;
    const existing = await this.github.readFile({
      repoOwner: row.repoOwner,
      repoName: row.repoName,
      ref: row.defaultBranch,
      path,
      token,
    });
    // their own pipeline: say what to add, never replace it
    if (existing !== null)
      throw ExecutionErrors.workflowExists(
        path,
        missingWorkflowParts(existing),
      );

    return this.github.createWorkflowPullRequest({
      repoOwner: row.repoOwner,
      repoName: row.repoName,
      baseBranch: row.defaultBranch,
      workflowFile,
      content: workflowTemplate(row.defaultBranch),
      token,
    });
  }

  /**
   * The tests repository (scripts, workflow runs, self-healing) with a usable token, or null when the
   * project has no CI connection. The application code may live elsewhere: see the project services.
   */
  async repoAccess(projectId: string) {
    if (!(await this.repo.findSecret(projectId))) return null;
    const { row, token } = await this.requireSecretAndToken(projectId);
    return {
      owner: row.repoOwner,
      repo: row.repoName,
      defaultBranch: row.defaultBranch,
      token,
    };
  }

  /** A token that can read the project's repositories: the CI connection's, else the workspace's GitHub. */
  async tokenFor(projectId: string) {
    const row = await this.repo.findSecret(projectId);
    if (row?.tokenEncrypted) return this.tokens.decrypt(row.tokenEncrypted);
    const project = await this.projects.findById(projectId);
    return project
      ? this.githubConn.resolveTokenOrNull(project.workspaceId)
      : null;
  }

  private async requireSecretAndToken(projectId: string) {
    const row = await this.repo.findSecret(projectId);
    if (!row) throw ExecutionErrors.ciNotConnected();
    if (row.tokenEncrypted) {
      return { row, token: this.tokens.decrypt(row.tokenEncrypted) };
    }
    const project = await this.projects.findById(projectId);
    const wsToken = project
      ? await this.githubConn.resolveTokenOrNull(project.workspaceId)
      : null;
    if (!wsToken) throw ExecutionErrors.ciTokenRequired();
    return { row, token: wsToken };
  }
}
