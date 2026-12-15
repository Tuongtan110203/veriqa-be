import { Inject, Injectable } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { type AuthConfig, authConfig } from '../../../config/auth.config';
import { UnitOfWork } from '../../../db/database.module';
import { ApiTokensService } from '../../api-tokens/services/api-tokens.service';
import { McpSettingsService } from '../../mcp/services/mcp-settings.service';
import { TokenService } from '../../security/token.service';
import {
  type ConsentDto,
  type ConsentQuery,
  MCP_SCOPES,
} from '../dto/oauth.dto';
import { OAuthErrors, OAuthProtocolError } from '../oauth.errors';
import { allowedRedirect, sameRedirect } from '../redirect-uri';
import { OAuthRepository } from '../repositories/oauth.repository';

export const ACCESS_TTL_S = 60 * 60;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_TTL_MS = 5 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Body = Record<string, unknown>;

const text = (body: Body, key: string) => {
  const v = body[key];
  if (typeof v !== 'string' || !v)
    throw new OAuthProtocolError('invalid_request', `${key} is required.`);
  return v;
};

const later = (ms: number) => new Date(Date.now() + ms).toISOString();

/** Adds query parameters to a return address, keeping what it already has. */
const redirectTo = (
  uri: string,
  params: Record<string, string | undefined>,
) => {
  const url = new URL(uri);
  for (const [k, v] of Object.entries(params))
    if (v !== undefined) url.searchParams.set(k, v);
  return url.href;
};

/**
 * OAuth 2.1 authorization server for MCP clients: dynamic registration, authorization code with PKCE,
 * rotating refresh tokens. Public clients only (no secrets).
 */
@Injectable()
export class OAuthService {
  constructor(
    private readonly repo: OAuthRepository,
    private readonly apiTokens: ApiTokensService,
    private readonly mcp: McpSettingsService,
    private readonly tokens: TokenService,
    private readonly uow: UnitOfWork,
    @Inject(authConfig.KEY) private readonly auth: AuthConfig,
  ) {}

  resourceMetadata() {
    const api = this.auth.apiUrl;
    return {
      resource: `${api}/mcp`,
      authorization_servers: [api],
      scopes_supported: [...MCP_SCOPES],
      bearer_methods_supported: ['header'],
    };
  }

  serverMetadata() {
    const api = this.auth.apiUrl;
    return {
      issuer: api,
      authorization_endpoint: `${api}/oauth/authorize`,
      token_endpoint: `${api}/oauth/token`,
      registration_endpoint: `${api}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...MCP_SCOPES],
    };
  }

  async register(body: Body) {
    const uris = body.redirect_uris;
    if (
      !Array.isArray(uris) ||
      !uris.length ||
      uris.length > 10 ||
      !uris.every((u) => typeof u === 'string' && allowedRedirect(u))
    )
      throw new OAuthProtocolError(
        'invalid_redirect_uri',
        'redirect_uris must be https, loopback http or an application scheme.',
      );
    const name =
      typeof body.client_name === 'string' && body.client_name.trim()
        ? body.client_name.trim().slice(0, 80)
        : 'MCP client';
    await this.repo.dropUnusedClients();
    const client = await this.repo.createClient(name, uris as string[]);
    return {
      client_id: client.id,
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  /**
   * GET /oauth/authorize: where the browser goes next. An unknown client or return address is never
   * redirected to; other mistakes are reported back to the application.
   */
  async authorize(query: Body) {
    const clientId = typeof query.client_id === 'string' ? query.client_id : '';
    const uri =
      typeof query.redirect_uri === 'string' ? query.redirect_uri : '';
    await this.client(clientId, uri);
    const state = typeof query.state === 'string' ? query.state : undefined;
    const challenge = query.code_challenge;
    const problem =
      query.response_type !== 'code'
        ? 'unsupported_response_type'
        : typeof challenge !== 'string' ||
            !/^[A-Za-z0-9_-]{43,128}$/.test(challenge) ||
            query.code_challenge_method !== 'S256'
          ? 'invalid_request'
          : null;
    if (problem) return redirectTo(uri, { error: problem, state });

    // ask for the person's consent in the web app, where they are signed in
    const asked = typeof query.scope === 'string' ? query.scope : '';
    return redirectTo(`${this.auth.appUrl}/oauth/authorize`, {
      client_id: clientId,
      redirect_uri: uri,
      code_challenge: challenge as string,
      scope: MCP_SCOPES.filter((s) => asked.split(' ').includes(s)).pop(),
      state,
    });
  }

  /** What the consent screen shows. */
  async consentInfo(userId: string, q: ConsentQuery) {
    const client = await this.client(q.clientId, q.redirectUri);
    const workspaces = await this.repo.adminWorkspaces(userId);
    const settings = await Promise.all(
      workspaces.map((w) => this.mcp.read(w.id)),
    );
    return {
      clientName: client.name,
      returnsTo: new URL(q.redirectUri).host || q.redirectUri,
      workspaces: workspaces.map((w, i) => ({
        ...w,
        mcpEnabled: settings[i].enabled,
        permission: settings[i].permission,
      })),
    };
  }

  async consent(userId: string, dto: ConsentDto) {
    await this.client(dto.clientId, dto.redirectUri);
    if (!dto.approve)
      return {
        redirectTo: redirectTo(dto.redirectUri, {
          error: 'access_denied',
          state: dto.state,
        }),
      };
    const mine = await this.repo.adminWorkspaces(userId);
    if (
      !mine.some((w) => w.id === dto.workspaceId) ||
      !(await this.mcp.read(dto.workspaceId!)).enabled
    )
      throw OAuthErrors.notAllowed();
    const code = this.tokens.random();
    await this.repo.saveCode({
      codeHash: this.tokens.hash('oauth_code', code),
      clientId: dto.clientId,
      workspaceId: dto.workspaceId!,
      userId,
      redirectUri: dto.redirectUri,
      scope: dto.scope ?? 'mcp:read',
      codeChallenge: dto.codeChallenge,
      expiresAt: later(CODE_TTL_MS),
    });
    return {
      redirectTo: redirectTo(dto.redirectUri, { code, state: dto.state }),
    };
  }

  async token(body: Body) {
    const grantType = text(body, 'grant_type');
    if (grantType === 'authorization_code') return this.exchange(body);
    if (grantType === 'refresh_token') return this.refresh(body);
    throw new OAuthProtocolError(
      'unsupported_grant_type',
      'Use authorization_code or refresh_token.',
    );
  }

  private async exchange(body: Body) {
    const code = text(body, 'code');
    const verifier = text(body, 'code_verifier');
    const clientId = text(body, 'client_id');
    const uri = text(body, 'redirect_uri');
    // used up even when the rest is wrong: a code gets one try
    const row = await this.repo.useCode(this.tokens.hash('oauth_code', code));
    const expected = Buffer.from(row?.codeChallenge ?? '');
    const given = Buffer.from(
      createHash('sha256').update(verifier).digest('base64url'),
    );
    if (
      !row ||
      row.clientId !== clientId ||
      row.redirectUri !== uri ||
      expected.length !== given.length ||
      !timingSafeEqual(expected, given)
    )
      throw new OAuthProtocolError(
        'invalid_grant',
        'The code is wrong, expired or already used.',
      );
    const client = await this.repo.findClient(clientId);
    const refresh = this.tokens.random();
    return this.uow.run(async (tx) => {
      const access = await this.apiTokens.issue(
        {
          workspaceId: row.workspaceId,
          userId: row.userId,
          name: `${client.name} (OAuth)`,
          scopes: [row.scope],
          expiresAt: later(ACCESS_TTL_S * 1000),
        },
        tx,
      );
      await this.repo.createGrant(
        {
          clientId,
          apiTokenId: access.id,
          refreshHash: this.tokens.hash('oauth_refresh', refresh),
          expiresAt: later(REFRESH_TTL_MS),
        },
        tx,
      );
      return this.reply(access.raw, refresh, row.scope);
    });
  }

  private async refresh(body: Body) {
    const given = text(body, 'refresh_token');
    const clientId = text(body, 'client_id');
    const next = this.tokens.random();
    return this.uow.run(async (tx) => {
      const grant = await this.repo.lockGrant(
        this.tokens.hash('oauth_refresh', given),
        tx,
      );
      // someone who is no longer an admin cannot renew what only admins may create
      const still =
        !!grant?.userId &&
        (await this.repo.adminWorkspaces(grant.userId, tx)).some(
          (w) => w.id === grant.workspaceId,
        );
      if (!grant || grant.clientId !== clientId || !still)
        throw new OAuthProtocolError(
          'invalid_grant',
          'Sign in again: the refresh token is no longer valid.',
        );
      const raw = await this.apiTokens.rotate(
        grant.apiTokenId,
        later(ACCESS_TTL_S * 1000),
        tx,
      );
      await this.repo.rotateGrant(
        grant.id,
        this.tokens.hash('oauth_refresh', next),
        later(REFRESH_TTL_MS),
        tx,
      );
      return this.reply(raw, next, grant.scopes[0]);
    });
  }

  private reply(access: string, refresh: string, scope: string) {
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_S,
      refresh_token: refresh,
      scope,
    };
  }

  private async client(clientId: string, redirectUri: string) {
    const client = UUID.test(clientId)
      ? await this.repo.findClient(clientId)
      : undefined;
    if (
      !client ||
      !allowedRedirect(redirectUri) ||
      !client.redirectUris.some((r) => sameRedirect(r, redirectUri))
    )
      throw OAuthErrors.unknownClient();
    return client;
  }
}
