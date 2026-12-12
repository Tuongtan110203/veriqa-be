import { Injectable } from '@nestjs/common';
import { ExecutionErrors } from './executions.errors';

export type GithubViewer = {
  login: string;
  name: string | null;
  avatarUrl: string | null;
};

export type GithubRepo = {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  defaultBranch: string;
  private: boolean;
};

export type GithubBranch = {
  name: string;
};

export type GithubWorkflow = {
  id: number;
  name: string;
  path: string;
  state: string;
};

export type GithubWorkflowRun = {
  id: number;
  runNumber: number;
  name: string;
  status: string;
  conclusion: string | null;
  branch: string;
  commitSha: string;
  url: string;
  createdAt: string;
  updatedAt: string;
};

export abstract class GithubCiClient {
  abstract getViewer(token: string): Promise<GithubViewer>;

  abstract listRepos(token: string): Promise<GithubRepo[]>;

  abstract listBranches(
    repoOwner: string,
    repoName: string,
    token: string,
  ): Promise<GithubBranch[]>;

  abstract exchangeOAuthCode(
    code: string,
    clientId: string,
    clientSecret: string,
  ): Promise<string>;

  abstract listWorkflows(
    repoOwner: string,
    repoName: string,
    token: string,
  ): Promise<GithubWorkflow[]>;

  abstract dispatchWorkflow(opts: {
    repoOwner: string;
    repoName: string;
    workflowId: string;
    ref: string;
    token: string;
    inputs?: Record<string, string>;
  }): Promise<void>;

  abstract listRuns(
    repoOwner: string,
    repoName: string,
    workflowId: string,
    token: string,
  ): Promise<GithubWorkflowRun[]>;
}

@Injectable()
export class FetchGithubCiClient extends GithubCiClient {
  private readonly baseUrl = 'https://api.github.com';

  async getViewer(token: string): Promise<GithubViewer> {
    const u = await this.gh<{
      login: string;
      name: string | null;
      avatar_url: string | null;
    }>('/user', token);
    return {
      login: u.login,
      name: u.name ?? null,
      avatarUrl: u.avatar_url ?? null,
    };
  }

  async listRepos(token: string): Promise<GithubRepo[]> {
    const data = await this.gh<
      Array<{
        id: number;
        name: string;
        full_name: string;
        owner: { login: string };
        default_branch: string;
        private: boolean;
      }>
    >(
      '/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member',
      token,
    );
    return data.map((r) => ({
      id: r.id,
      name: r.name,
      fullName: r.full_name,
      owner: r.owner.login,
      defaultBranch: r.default_branch,
      private: r.private,
    }));
  }

  async listBranches(
    repoOwner: string,
    repoName: string,
    token: string,
  ): Promise<GithubBranch[]> {
    const data = await this.gh<Array<{ name: string }>>(
      `/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}/branches?per_page=100`,
      token,
    );
    return data.map((b) => ({ name: b.name }));
  }

  async exchangeOAuthCode(
    code: string,
    clientId: string,
    clientSecret: string,
  ): Promise<string> {
    let res: Response;
    try {
      res = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
        }),
      });
    } catch (e) {
      throw ExecutionErrors.githubError(
        `Could not reach GitHub OAuth: ${String(e)}`,
      );
    }

    const body = (await res.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !body.access_token) {
      throw ExecutionErrors.githubError(
        body.error_description ??
          body.error ??
          `GitHub OAuth returned HTTP ${res.status}`,
      );
    }
    return body.access_token;
  }

  async listWorkflows(
    repoOwner: string,
    repoName: string,
    token: string,
  ): Promise<GithubWorkflow[]> {
    const data = await this.gh<{
      workflows: Array<{
        id: number;
        name: string;
        path: string;
        state: string;
      }>;
    }>(
      `/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}/actions/workflows`,
      token,
    );
    return data.workflows.map((w) => ({
      id: w.id,
      name: w.name,
      path: w.path,
      state: w.state,
    }));
  }

  async dispatchWorkflow(opts: {
    repoOwner: string;
    repoName: string;
    workflowId: string;
    ref: string;
    token: string;
    inputs?: Record<string, string>;
  }): Promise<void> {
    await this.gh<void>(
      `/repos/${encodeURIComponent(opts.repoOwner)}/${encodeURIComponent(opts.repoName)}/actions/workflows/${encodeURIComponent(opts.workflowId)}/dispatches`,
      opts.token,
      {
        method: 'POST',
        body: JSON.stringify({
          ref: opts.ref,
          ...(opts.inputs && Object.keys(opts.inputs).length
            ? { inputs: opts.inputs }
            : {}),
        }),
      },
    );
  }

  async listRuns(
    repoOwner: string,
    repoName: string,
    workflowId: string,
    token: string,
  ): Promise<GithubWorkflowRun[]> {
    const data = await this.gh<{
      workflow_runs: Array<{
        id: number;
        run_number: number;
        name: string | null;
        status: string;
        conclusion: string | null;
        head_branch: string;
        head_sha: string;
        html_url: string;
        created_at: string;
        updated_at: string;
      }>;
    }>(
      `/repos/${encodeURIComponent(repoOwner)}/${encodeURIComponent(repoName)}/actions/workflows/${encodeURIComponent(workflowId)}/runs?per_page=5`,
      token,
    );
    return data.workflow_runs.map((r) => ({
      id: r.id,
      runNumber: r.run_number,
      name: r.name ?? workflowId,
      status: r.status,
      conclusion: r.conclusion,
      branch: r.head_branch,
      commitSha: r.head_sha,
      url: r.html_url,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  private async gh<T>(
    path: string,
    token: string,
    init: RequestInit = {},
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
      });
    } catch (e) {
      throw ExecutionErrors.githubError(
        `Could not reach GitHub API: ${String(e)}`,
      );
    }

    if (res.status === 204) return undefined as T;

    let body: { message?: string } | null = null;
    try {
      body = (await res.json()) as { message?: string };
    } catch {
      /* ignore non-JSON */
    }
    if (!res.ok) {
      const msg = body?.message ?? `GitHub API returned HTTP ${res.status}`;
      throw ExecutionErrors.githubError(msg);
    }
    return body as T;
  }
}
