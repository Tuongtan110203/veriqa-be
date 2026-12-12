import { Inject, Injectable } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { githubConfig, type GithubConfig } from '../../../config/github.config';
import { TokenService } from '../../security/token.service';
import type { Membership } from '../../workspaces/roles';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import { ExecutionErrors } from '../executions.errors';
import { GithubCiClient } from '../github-ci-client';
import {
  type WorkspaceGithubView,
  WorkspaceGithubRepository,
} from '../repositories/workspace-github.repository';

type OAuthStatePayload = {
  workspaceId: string;
  userId: string;
  returnTo: string;
  exp: number;
};

export type WorkspaceGithubStatus = {
  connected: boolean;
  oauthEnabled: boolean;
  apiUrl: string;
  connection: WorkspaceGithubView | null;
};

@Injectable()
export class GithubConnectionService {
  constructor(
    @Inject(githubConfig.KEY) private readonly cfg: GithubConfig,
    private readonly repo: WorkspaceGithubRepository,
    private readonly tokens: TokenService,
    private readonly github: GithubCiClient,
    private readonly access: WorkspaceAccessService,
  ) {}

  async get(workspaceId: string): Promise<WorkspaceGithubStatus> {
    const connection = (await this.repo.findView(workspaceId)) ?? null;
    return {
      connected: Boolean(connection),
      oauthEnabled: this.cfg.oauthEnabled,
      apiUrl: this.cfg.apiUrl,
      connection,
    };
  }

  async connectWithToken(
    m: Membership,
    token: string,
  ): Promise<WorkspaceGithubStatus> {
    const clean = token.trim();
    const viewer = await this.github.getViewer(clean);
    await this.repo.upsert({
      workspaceId: m.workspaceId,
      githubLogin: viewer.login,
      avatarUrl: viewer.avatarUrl,
      tokenEncrypted: this.tokens.encrypt(clean),
      tokenLast4: clean.slice(-4),
      connectedBy: m.userId,
    });
    return this.get(m.workspaceId);
  }

  async disconnect(workspaceId: string): Promise<void> {
    const ok = await this.repo.delete(workspaceId);
    if (!ok) throw ExecutionErrors.githubNotConnected();
  }

  buildOAuthStartUrl(m: Membership, returnTo?: string): { url: string } {
    if (!this.cfg.oauthEnabled || !this.cfg.clientId) {
      throw ExecutionErrors.oauthNotConfigured();
    }
    const payload: OAuthStatePayload = {
      workspaceId: m.workspaceId,
      userId: m.userId,
      returnTo: this.sanitizeReturnTo(returnTo),
      exp: Date.now() + 10 * 60_000,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );
    const sig = this.tokens.hash('oauth_state', encoded);
    const params = new URLSearchParams({
      client_id: this.cfg.clientId,
      redirect_uri: `${this.cfg.apiUrl}/github/oauth/callback`,
      scope: 'repo workflow',
      state: `${encoded}.${sig}`,
    });
    return {
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
    };
  }

  async handleOAuthCallback(opts: {
    code?: string;
    state?: string;
    error?: string;
  }): Promise<string> {
    const payload = opts.state ? this.verifyState(opts.state) : null;
    const baseReturn = payload?.returnTo ?? '/executions';
    if (!payload) {
      return this.appendQuery(baseReturn, 'github_error', 'invalid_state');
    }
    if (opts.error || !opts.code) {
      return this.appendQuery(
        baseReturn,
        'github_error',
        opts.error ?? 'missing_code',
      );
    }
    if (
      !this.cfg.oauthEnabled ||
      !this.cfg.clientId ||
      !this.cfg.clientSecret
    ) {
      return this.appendQuery(baseReturn, 'github_error', 'not_configured');
    }

    try {
      await this.access.require(payload.workspaceId, payload.userId, 'admin');
      const accessToken = await this.github.exchangeOAuthCode(
        opts.code,
        this.cfg.clientId,
        this.cfg.clientSecret,
      );
      const viewer = await this.github.getViewer(accessToken);
      await this.repo.upsert({
        workspaceId: payload.workspaceId,
        githubLogin: viewer.login,
        avatarUrl: viewer.avatarUrl,
        tokenEncrypted: this.tokens.encrypt(accessToken),
        tokenLast4: accessToken.slice(-4),
        connectedBy: payload.userId,
      });
      return this.appendQuery(baseReturn, 'github', 'connected');
    } catch {
      return this.appendQuery(baseReturn, 'github_error', 'oauth_failed');
    }
  }

  async listRepos(workspaceId: string) {
    const token = await this.resolveToken(workspaceId);
    return this.github.listRepos(token);
  }

  async listRepoWorkflows(workspaceId: string, owner: string, repo: string) {
    const token = await this.resolveToken(workspaceId);
    return this.github.listWorkflows(owner, repo, token);
  }

  async listRepoBranches(workspaceId: string, owner: string, repo: string) {
    const token = await this.resolveToken(workspaceId);
    return this.github.listBranches(owner, repo, token);
  }

  async resolveTokenOrNull(workspaceId: string): Promise<string | null> {
    const row = await this.repo.findSecret(workspaceId);
    if (!row) return null;
    return this.tokens.decrypt(row.tokenEncrypted);
  }

  private async resolveToken(workspaceId: string): Promise<string> {
    const token = await this.resolveTokenOrNull(workspaceId);
    if (!token) throw ExecutionErrors.githubNotConnected();
    return token;
  }

  private sanitizeReturnTo(returnTo?: string): string {
    if (!returnTo || !returnTo.startsWith('/') || returnTo.startsWith('//')) {
      return '/executions';
    }
    return returnTo;
  }

  private appendQuery(path: string, key: string, value: string): string {
    const sep = path.includes('?') ? '&' : '?';
    return `${this.cfg.appUrl}${path}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  }

  private verifyState(state: string): OAuthStatePayload | null {
    const dot = state.indexOf('.');
    if (dot <= 0) return null;
    const encoded = state.slice(0, dot);
    const sig = state.slice(dot + 1);
    const expected = this.tokens.hash('oauth_state', encoded);
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as OAuthStatePayload;
      if (
        !parsed.workspaceId ||
        !parsed.userId ||
        typeof parsed.exp !== 'number' ||
        parsed.exp < Date.now()
      ) {
        return null;
      }
      parsed.returnTo = this.sanitizeReturnTo(parsed.returnTo);
      return parsed;
    } catch {
      return null;
    }
  }
}
