import { Inject, Injectable } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { githubConfig } from '../../config/github.config';

export type RepoRef = { owner: string; repo: string; token: string };
export type PullState = 'open' | 'closed' | 'merged';
export type Pull = {
  number: number;
  url: string;
  state: PullState;
  headSha: string;
  author: string;
  /** a draft pull request: its author says it is not ready for review yet */
  draft?: boolean;
  /** the list endpoint has no title/branches/line counts; the single-pull one does */
  title?: string;
  branch?: string;
  base?: string;
  additions?: number;
  deletions?: number;
};

export type PullFile = {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  /** the unified diff of the file, when GitHub sends one (not for huge or binary files) */
  patch?: string;
};

/** Port: writing a file to a branch of a GitHub repository and opening a pull request for it. */
export type CommitStatus = {
  state: 'pending' | 'success' | 'failure' | 'error';
  description: string;
  context: string;
  targetUrl: string;
};

export abstract class GithubRepoClient {
  /** A mark on one commit, shown on its pull request (check runs need a GitHub App; statuses do not). */
  abstract setStatus(
    r: RepoRef,
    sha: string,
    status: CommitStatus,
  ): Promise<void>;
  /** Every file of the branch with its size. */
  abstract listFiles(
    r: RepoRef,
    branch: string,
  ): Promise<{ path: string; size: number }[]>;
  /** The file's text on the branch, or null when it is not there. */
  abstract readFile(
    r: RepoRef,
    path: string,
    branch: string,
  ): Promise<string | null>;
  abstract branchSha(r: RepoRef, branch: string): Promise<string>;
  abstract createBranch(r: RepoRef, branch: string, sha: string): Promise<void>;
  /** Creates or replaces the file on the branch; returns the new commit sha. */
  abstract commitFile(
    r: RepoRef,
    branch: string,
    path: string,
    content: string,
    message: string,
  ): Promise<string>;
  abstract openPull(
    r: RepoRef,
    pull: { title: string; head: string; base: string; body: string },
  ): Promise<Pull>;
  abstract getPull(r: RepoRef, number: number): Promise<Pull>;
  /** Open pull requests, newest first. */
  abstract listOpenPulls(r: RepoRef): Promise<Pull[]>;
  /** Files a pull request changes (up to 300). */
  abstract pullFiles(r: RepoRef, number: number): Promise<PullFile[]>;
  /** Writes a comment on the pull request's conversation; returns its id. */
  abstract addComment(
    r: RepoRef,
    number: number,
    body: string,
  ): Promise<string>;
  abstract updateComment(
    r: RepoRef,
    commentId: string,
    body: string,
  ): Promise<void>;
}

/** The reason GitHub gave; its message is safe to show. */
export class GithubRepoError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

type PullJson = {
  title?: string;
  additions?: number;
  deletions?: number;
  base?: { ref: string };
  number: number;
  html_url: string;
  state: 'open' | 'closed';
  merged_at: string | null;
  draft?: boolean;
  head: { sha: string; ref?: string };
  user: { login: string } | null;
};

const toPull = (p: PullJson): Pull => ({
  number: p.number,
  url: p.html_url,
  state: p.merged_at ? 'merged' : p.state,
  headSha: p.head.sha,
  author: p.user?.login ?? '',
  draft: p.draft ?? false,
  title: p.title,
  branch: p.head.ref,
  base: p.base?.ref,
  additions: p.additions,
  deletions: p.deletions,
});

const path = (p: string) => p.split('/').map(encodeURIComponent).join('/');

@Injectable()
export class FetchGithubRepoClient extends GithubRepoClient {
  constructor(
    @Inject(githubConfig.KEY)
    private readonly config: ConfigType<typeof githubConfig>,
  ) {
    super();
  }

  async listFiles(r: RepoRef, branch: string) {
    const res = await this.gh<{
      tree: { path: string; type: string; size?: number }[];
    }>(r, `/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    return res.tree
      .filter((e) => e.type === 'blob')
      .map((e) => ({ path: e.path, size: e.size ?? 0 }));
  }

  async readFile(r: RepoRef, file: string, branch: string) {
    const res = await this.gh<{ content?: string }>(
      r,
      `/contents/${path(file)}?ref=${encodeURIComponent(branch)}`,
    ).catch((e: unknown) => {
      if (e instanceof GithubRepoError && e.status === 404) return null;
      throw e;
    });
    return res?.content === undefined
      ? null
      : Buffer.from(res.content, 'base64').toString('utf8');
  }

  async branchSha(r: RepoRef, branch: string) {
    const ref = await this.gh<{ object: { sha: string } }>(
      r,
      `/git/ref/heads/${path(branch)}`,
    );
    return ref.object.sha;
  }

  async createBranch(r: RepoRef, branch: string, sha: string) {
    await this.gh(r, '/git/refs', {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
    });
  }

  async commitFile(
    r: RepoRef,
    branch: string,
    file: string,
    content: string,
    message: string,
  ) {
    // An existing file can only be replaced by naming its current blob.
    const current = await this.gh<{ sha: string }>(
      r,
      `/contents/${path(file)}?ref=${encodeURIComponent(branch)}`,
    ).catch((e: unknown) => {
      if (e instanceof GithubRepoError && e.status === 404) return undefined;
      throw e;
    });
    const res = await this.gh<{ commit: { sha: string } }>(
      r,
      `/contents/${path(file)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message,
          branch,
          content: Buffer.from(content, 'utf8').toString('base64'),
          sha: current?.sha,
        }),
      },
    );
    return res.commit.sha;
  }

  async openPull(
    r: RepoRef,
    pull: { title: string; head: string; base: string; body: string },
  ) {
    return toPull(
      await this.gh<PullJson>(r, '/pulls', {
        method: 'POST',
        body: JSON.stringify(pull),
      }),
    );
  }

  async getPull(r: RepoRef, number: number) {
    return toPull(await this.gh<PullJson>(r, `/pulls/${number}`));
  }

  async listOpenPulls(r: RepoRef) {
    const list = await this.gh<PullJson[]>(
      r,
      '/pulls?state=open&sort=updated&direction=desc&per_page=30',
    );
    return list.map(toPull);
  }

  async pullFiles(r: RepoRef, number: number) {
    const out: PullFile[] = [];
    for (let page = 1; page <= 3; page++) {
      const files = await this.gh<
        {
          filename: string;
          status: string;
          additions: number;
          deletions: number;
          patch?: string;
        }[]
      >(r, `/pulls/${number}/files?per_page=100&page=${page}`);
      out.push(
        ...files.map((f) => ({
          path: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          patch: f.patch,
        })),
      );
      if (files.length < 100) break;
    }
    return out;
  }

  async addComment(r: RepoRef, number: number, body: string) {
    const c = await this.gh<{ id: number }>(r, `/issues/${number}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
    return String(c.id);
  }

  async setStatus(r: RepoRef, sha: string, status: CommitStatus) {
    await this.gh(r, `/statuses/${encodeURIComponent(sha)}`, {
      method: 'POST',
      body: JSON.stringify({
        state: status.state,
        // GitHub cuts off at 140 characters and refuses longer ones
        description: status.description.slice(0, 140),
        context: status.context,
        target_url: status.targetUrl,
      }),
    });
  }

  async updateComment(r: RepoRef, commentId: string, body: string) {
    await this.gh(r, `/issues/comments/${encodeURIComponent(commentId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ body }),
    });
  }

  private async gh<T>(
    r: RepoRef,
    suffix: string,
    init: RequestInit = {},
  ): Promise<T> {
    const url = `${this.config.restUrl}/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}${suffix}`;
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${r.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new GithubRepoError(`could not reach GitHub (${String(e)})`);
    }
    const body = (await res.json().catch(() => null)) as {
      message?: string;
      errors?: { message?: string }[];
    } | null;
    if (!res.ok)
      throw new GithubRepoError(
        [body?.message, body?.errors?.[0]?.message]
          .filter(Boolean)
          .join(' — ') || `HTTP ${res.status}`,
        res.status,
      );
    return body as T;
  }
}
