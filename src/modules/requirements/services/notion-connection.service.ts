import { Inject, Injectable } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { notionConfig, type NotionConfig } from '../../../config/notion.config';
import { ProjectErrors } from '../../projects/projects.errors';
import { ProjectsService } from '../../projects/services/projects.service';
import { TokenService } from '../../security/token.service';
import type { Membership } from '../../workspaces/roles';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service';
import {
  NotionClient,
  type NotionPageContent,
  type NotionSearchPage,
} from '../notion-client';
import { RequirementsRepository } from '../repositories/requirements.repository';
import {
  type WorkspaceNotionView,
  WorkspaceNotionRepository,
} from '../repositories/workspace-notion.repository';
import { RequirementErrors } from '../requirements.errors';

type OAuthStatePayload = {
  workspaceId: string;
  userId: string;
  returnTo: string;
  exp: number;
};

export type WorkspaceNotionStatus = {
  connected: boolean;
  oauthEnabled: boolean;
  apiUrl: string;
  connection: WorkspaceNotionView | null;
};

export type NotionPageListItem = NotionSearchPage & {
  importedRequirementId: string | null;
  importedRequirementCode: string | null;
  outOfSync: boolean;
};

@Injectable()
export class NotionConnectionService {
  constructor(
    @Inject(notionConfig.KEY) private readonly cfg: NotionConfig,
    private readonly repo: WorkspaceNotionRepository,
    private readonly requirements: RequirementsRepository,
    private readonly projects: ProjectsService,
    private readonly tokens: TokenService,
    private readonly notion: NotionClient,
    private readonly access: WorkspaceAccessService,
  ) {}

  async get(workspaceId: string): Promise<WorkspaceNotionStatus> {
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
  ): Promise<WorkspaceNotionStatus> {
    const clean = token.trim();
    const info = await this.notion.getSelf(clean);
    await this.repo.upsert({
      workspaceId: m.workspaceId,
      notionWorkspaceId: info.workspaceId,
      notionWorkspaceName: info.workspaceName,
      notionWorkspaceIcon: info.workspaceIcon,
      botId: info.botId,
      tokenEncrypted: this.tokens.encrypt(clean),
      tokenLast4: clean.slice(-4),
      connectedBy: m.userId,
    });
    return this.get(m.workspaceId);
  }

  async disconnect(workspaceId: string): Promise<void> {
    const ok = await this.repo.delete(workspaceId);
    if (!ok) throw RequirementErrors.notionNotConnected();
  }

  buildOAuthStartUrl(m: Membership, returnTo?: string): { url: string } {
    if (!this.cfg.oauthEnabled || !this.cfg.clientId) {
      throw RequirementErrors.notionOAuthNotConfigured();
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
      response_type: 'code',
      owner: 'user',
      redirect_uri: `${this.cfg.apiUrl}/notion/oauth/callback`,
      state: `${encoded}.${sig}`,
    });
    return {
      url: `https://api.notion.com/v1/oauth/authorize?${params.toString()}`,
    };
  }

  async handleOAuthCallback(opts: {
    code?: string;
    state?: string;
    error?: string;
  }): Promise<string> {
    const payload = opts.state ? this.verifyState(opts.state) : null;
    const baseReturn = payload?.returnTo ?? '/requirements';
    if (!payload) {
      return this.appendQuery(baseReturn, 'notion_error', 'invalid_state');
    }
    if (opts.error || !opts.code) {
      return this.appendQuery(
        baseReturn,
        'notion_error',
        opts.error ?? 'missing_code',
      );
    }
    if (
      !this.cfg.oauthEnabled ||
      !this.cfg.clientId ||
      !this.cfg.clientSecret
    ) {
      return this.appendQuery(baseReturn, 'notion_error', 'not_configured');
    }

    try {
      await this.access.require(payload.workspaceId, payload.userId, 'admin');
      const exchanged = await this.notion.exchangeOAuthCode(
        opts.code,
        this.cfg.clientId,
        this.cfg.clientSecret,
        `${this.cfg.apiUrl}/notion/oauth/callback`,
      );
      await this.repo.upsert({
        workspaceId: payload.workspaceId,
        notionWorkspaceId: exchanged.workspaceId,
        notionWorkspaceName: exchanged.workspaceName,
        notionWorkspaceIcon: exchanged.workspaceIcon,
        botId: exchanged.botId,
        tokenEncrypted: this.tokens.encrypt(exchanged.accessToken),
        tokenLast4: exchanged.accessToken.slice(-4),
        connectedBy: payload.userId,
      });
      return this.appendQuery(baseReturn, 'notion', 'connected');
    } catch {
      return this.appendQuery(baseReturn, 'notion_error', 'oauth_failed');
    }
  }

  async listPages(
    m: Membership,
    query?: string,
    projectId?: string,
  ): Promise<NotionPageListItem[]> {
    const token = await this.resolveToken(m.workspaceId);
    const pages = await this.notion.searchPages(token, query);

    let importedMap = new Map<
      string,
      { id: string; code: string; lastSyncedAt: string | null }
    >();
    if (projectId) {
      // Ensure the project belongs to this workspace and the caller can access it (404 otherwise).
      const proj = await this.projects.get(projectId, m.userId);
      if (proj.workspaceId !== m.workspaceId) throw ProjectErrors.notFound();
      const existing = await this.requirements.findByNotionPageIds(
        projectId,
        pages.map((p) => p.id),
      );
      importedMap = new Map(
        existing
          .filter((e): e is typeof e & { notionPageId: string } =>
            Boolean(e.notionPageId),
          )
          .map((e) => [
            e.notionPageId,
            { id: e.id, code: e.code, lastSyncedAt: e.lastSyncedAt },
          ]),
      );
    }

    return pages.map((p) => {
      const hit = importedMap.get(p.id);
      const outOfSync = Boolean(
        hit?.lastSyncedAt &&
        new Date(p.lastEditedTime).getTime() >
          new Date(hit.lastSyncedAt).getTime(),
      );
      return {
        ...p,
        importedRequirementId: hit?.id ?? null,
        importedRequirementCode: hit?.code ?? null,
        outOfSync,
      };
    });
  }

  async previewPage(
    workspaceId: string,
    pageId: string,
  ): Promise<NotionPageContent & { excerpt: string; charCount: number }> {
    const token = await this.resolveToken(workspaceId);
    const page = await this.notion.getPageWithMarkdown(token, pageId);
    const body = page.markdown.replace(/^# .+\n+/, '').trim();
    return {
      ...page,
      excerpt: body.slice(0, 600),
      charCount: page.markdown.length,
    };
  }

  async resolveToken(workspaceId: string): Promise<string> {
    const encrypted = await this.repo.findTokenEncrypted(workspaceId);
    if (!encrypted) throw RequirementErrors.notionNotConnected();
    return this.tokens.decrypt(encrypted);
  }

  private verifyState(state: string): OAuthStatePayload | null {
    const [encoded, sig] = state.split('.');
    if (!encoded || !sig) return null;
    const expected = this.tokens.hash('oauth_state', encoded);
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as OAuthStatePayload;
      if (
        !parsed.workspaceId ||
        !parsed.userId ||
        !parsed.exp ||
        parsed.exp < Date.now()
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private sanitizeReturnTo(path?: string): string {
    if (!path || !path.startsWith('/') || path.startsWith('//')) {
      return '/requirements';
    }
    return path;
  }

  private appendQuery(path: string, key: string, value: string): string {
    const url = new URL(path, this.cfg.appUrl);
    url.searchParams.set(key, value);
    return url.toString();
  }
}
