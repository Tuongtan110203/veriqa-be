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

    // The repository with the application code, which PR Impact reads. Omitted = keep, null = same as the tests repo.
    let source = {
      owner: existing?.sourceRepoOwner ?? null,
      name: existing?.sourceRepoName ?? null,
      defaultBranch: existing?.sourceDefaultBranch ?? 'main',
      tokenEncrypted: existing?.sourceTokenEncrypted ?? null,
      tokenLast4: existing?.sourceTokenLast4 ?? null,
    };
    if (dto.source === null) {
      source = {
        owner: null,
        name: null,
        defaultBranch: 'main',
        tokenEncrypted: null,
        tokenLast4: null,
      };
    } else if (dto.source) {
      const ownToken = dto.source.token?.trim() || undefined;
      const readWith =
        ownToken ??
        (source.tokenEncrypted
          ? this.tokens.decrypt(source.tokenEncrypted)
          : rawToken);
      // the token must be able to read the code repository, or PR Impact could not list its pull requests
      await this.github.listBranches(
        dto.source.repoOwner,
        dto.source.repoName,
        readWith,
      );
      source = {
        owner: dto.source.repoOwner,
        name: dto.source.repoName,
        defaultBranch: dto.source.defaultBranch ?? source.defaultBranch,
        tokenEncrypted: ownToken
          ? this.tokens.encrypt(ownToken)
          : source.tokenEncrypted,
        tokenLast4: ownToken ? ownToken.slice(-4) : source.tokenLast4,
      };
    }

    const conn = await this.repo.upsert({
      projectId,
      repoOwner: dto.repoOwner,
      repoName: dto.repoName,
      workflowId: dto.workflowId ?? existing?.workflowId ?? 'playwright.yml',
      defaultBranch: dto.defaultBranch ?? existing?.defaultBranch ?? 'main',
      tokenEncrypted,
      tokenLast4,
      sourceRepoOwner: source.owner,
      sourceRepoName: source.name,
      sourceDefaultBranch: source.defaultBranch,
      sourceTokenEncrypted: source.tokenEncrypted,
      sourceTokenLast4: source.tokenLast4,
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
  ) {
    const { row, token } = await this.requireSecretAndToken(projectId);
    const ref = dto.branch || row.defaultBranch;
    await this.github.dispatchWorkflow({
      repoOwner: row.repoOwner,
      repoName: row.repoName,
      workflowId: row.workflowId,
      ref,
      token,
      inputs,
    });
    const project = await this.projects.findById(projectId);
    const actionsUrl = `https://github.com/${row.repoOwner}/${row.repoName}/actions`;
    const runId = await this.runs.create({
      projectId,
      kind: 'automated',
      name: `${row.workflowId || 'GitHub CI'} (${ref})`,
      description: '',
      status: 'queued',
      trigger: 'ci',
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

  /** Creates a pull request adding/updating `.github/workflows/<workflow>.yml` on the connected repo. */
  async setupWorkflowPr(projectId: string) {
    const { row, token } = await this.requireSecretAndToken(projectId);
    const workflowFile =
      row.workflowId &&
      (row.workflowId.endsWith('.yml') || row.workflowId.endsWith('.yaml'))
        ? row.workflowId.split('/').pop()!
        : 'playwright.yml';

    const content = `name: Playwright Tests

on:
  push:
    branches: [${row.defaultBranch}]
  pull_request:
  workflow_dispatch:
    inputs:
      spec:
        description: "Run only this spec file"
        required: false
        default: ""
      grep:
        description: "Filter tests by tag or title (e.g. SD123587)"
        required: false
        default: ""
      project:
        description: "Run only this Playwright project (browser)"
        required: false
        default: ""

jobs:
  e2e:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - name: Run Playwright tests
        env:
          CI: "true"
          SPEC: \${{ inputs.spec }}
          GREP: \${{ inputs.grep }}
          PROJECT: \${{ inputs.project }}
          VERIQA_API_URL: \${{ secrets.VERIQA_API_URL }}
          VERIQA_API_TOKEN: \${{ secrets.VERIQA_API_TOKEN }}
          VERIQA_PROJECT_ID: \${{ secrets.VERIQA_PROJECT_ID }}
        run: |
          npx playwright test \\
            \${SPEC:+"$SPEC"} \\
            \${PROJECT:+--project="$PROJECT"} \\
            \${GREP:+--grep "$GREP"}
`;

    return this.github.createWorkflowPullRequest({
      repoOwner: row.repoOwner,
      repoName: row.repoName,
      baseBranch: row.defaultBranch,
      workflowFile,
      content,
      token,
    });
  }

  /**
   * A connected repository with a usable token, or null.
   * `tests` (default) is the QA repository: scripts, workflow runs, self-healing.
   * `source` is the repository with the application code, which PR Impact reads;
   * it is the tests repository unless the project names another one.
   */
  async repoAccess(projectId: string, which: 'tests' | 'source' = 'tests') {
    if (!(await this.repo.findSecret(projectId))) return null;
    const { row, token } = await this.requireSecretAndToken(projectId);
    if (which === 'source' && row.sourceRepoOwner && row.sourceRepoName) {
      return {
        owner: row.sourceRepoOwner,
        repo: row.sourceRepoName,
        defaultBranch: row.sourceDefaultBranch,
        token: row.sourceTokenEncrypted
          ? this.tokens.decrypt(row.sourceTokenEncrypted)
          : token,
      };
    }
    return {
      owner: row.repoOwner,
      repo: row.repoName,
      defaultBranch: row.defaultBranch,
      token,
    };
  }

  /** True when the application code lives in another repository than the tests. */
  async hasSeparateSource(projectId: string) {
    const row = await this.repo.findSecret(projectId);
    if (!row?.sourceRepoOwner || !row.sourceRepoName) return false;
    return (
      `${row.sourceRepoOwner}/${row.sourceRepoName}`.toLowerCase() !==
      `${row.repoOwner}/${row.repoName}`.toLowerCase()
    );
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
