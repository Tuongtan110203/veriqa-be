import { Injectable } from '@nestjs/common';

export type SsoProvider = 'google' | 'microsoft';

export type SsoIdentity = {
  provider: SsoProvider;
  providerAccountId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  tokenType?: string;
  scope?: string;
  expiresAt?: number;
};

export class SsoError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export abstract class SsoClient {
  abstract authorizeUrl(
    provider: SsoProvider,
    opts: {
      clientId: string;
      redirectUri: string;
      state: string;
      tenantId?: string;
    },
  ): string;

  abstract exchangeCode(
    provider: SsoProvider,
    opts: {
      code: string;
      clientId: string;
      clientSecret: string;
      redirectUri: string;
      tenantId?: string;
    },
  ): Promise<SsoIdentity>;
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
};

function decodeJwtClaims(token?: string): Record<string, unknown> {
  if (!token) return {};
  const parts = token.split('.');
  if (parts.length < 2) return {};
  try {
    return JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
  } catch {
    return {};
  }
}

@Injectable()
export class FetchSsoClient extends SsoClient {
  authorizeUrl(
    provider: SsoProvider,
    opts: {
      clientId: string;
      redirectUri: string;
      state: string;
      tenantId?: string;
    },
  ): string {
    if (provider === 'google') {
      const q = new URLSearchParams({
        client_id: opts.clientId,
        redirect_uri: opts.redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state: opts.state,
        access_type: 'offline',
        prompt: 'select_account',
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
    }

    const tenant = encodeURIComponent(opts.tenantId || 'common');
    const q = new URLSearchParams({
      client_id: opts.clientId,
      redirect_uri: opts.redirectUri,
      response_type: 'code',
      scope: 'openid profile email User.Read',
      state: opts.state,
      prompt: 'select_account',
    });
    return `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?${q.toString()}`;
  }

  async exchangeCode(
    provider: SsoProvider,
    opts: {
      code: string;
      clientId: string;
      clientSecret: string;
      redirectUri: string;
      tenantId?: string;
    },
  ): Promise<SsoIdentity> {
    if (provider === 'google') return this.exchangeGoogle(opts);
    return this.exchangeMicrosoft(opts);
  }

  private async exchangeGoogle(opts: {
    code: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  }): Promise<SsoIdentity> {
    const tokenRes = await this.postForm(
      'https://oauth2.googleapis.com/token',
      {
        grant_type: 'authorization_code',
        code: opts.code,
        client_id: opts.clientId,
        client_secret: opts.clientSecret,
        redirect_uri: opts.redirectUri,
      },
    );
    if (!tokenRes.access_token) {
      throw new SsoError(
        'oauth_failed',
        tokenRes.error_description ?? 'Google did not return an access token.',
      );
    }

    const profileRes = await fetch(
      'https://openidconnect.googleapis.com/v1/userinfo',
      {
        headers: { Authorization: `Bearer ${tokenRes.access_token}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!profileRes.ok) {
      throw new SsoError('oauth_failed', 'Could not read your Google profile.');
    }
    const profile = (await profileRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    const email = profile.email?.trim().toLowerCase();
    if (!profile.sub || !email) {
      throw new SsoError(
        'missing_email',
        'Google did not return an email address.',
      );
    }
    return {
      provider: 'google',
      providerAccountId: profile.sub,
      email,
      emailVerified: Boolean(profile.email_verified),
      name: profile.name?.trim() || email.split('@')[0],
      avatarUrl: profile.picture ?? null,
      accessToken: tokenRes.access_token,
      refreshToken: tokenRes.refresh_token,
      idToken: tokenRes.id_token,
      tokenType: tokenRes.token_type,
      scope: tokenRes.scope,
      expiresAt: tokenRes.expires_in
        ? Math.floor(Date.now() / 1000) + tokenRes.expires_in
        : undefined,
    };
  }

  private async exchangeMicrosoft(opts: {
    code: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    tenantId?: string;
  }): Promise<SsoIdentity> {
    const tenant = encodeURIComponent(opts.tenantId || 'common');
    const tokenRes = await this.postForm(
      `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
      {
        grant_type: 'authorization_code',
        code: opts.code,
        client_id: opts.clientId,
        client_secret: opts.clientSecret,
        redirect_uri: opts.redirectUri,
        scope: 'openid profile email User.Read',
      },
    );
    if (!tokenRes.access_token) {
      throw new SsoError(
        'oauth_failed',
        tokenRes.error_description ??
          'Microsoft did not return an access token.',
      );
    }

    const claims = decodeJwtClaims(tokenRes.id_token);
    const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${tokenRes.access_token}` },
      signal: AbortSignal.timeout(15_000),
    });
    const me = meRes.ok
      ? ((await meRes.json()) as {
          id?: string;
          displayName?: string;
          mail?: string | null;
          userPrincipalName?: string | null;
        })
      : {};

    const accountId =
      me.id ??
      (typeof claims.oid === 'string' ? claims.oid : undefined) ??
      (typeof claims.sub === 'string' ? claims.sub : undefined);
    const upn = me.userPrincipalName?.trim();
    const rawEmail =
      (typeof claims.email === 'string' ? claims.email : undefined) ??
      me.mail ??
      (upn && upn.includes('@') && !upn.includes('#EXT#') ? upn : undefined) ??
      (typeof claims.preferred_username === 'string' &&
      claims.preferred_username.includes('@')
        ? claims.preferred_username
        : undefined);
    const email = rawEmail?.trim().toLowerCase();
    if (!accountId || !email) {
      throw new SsoError(
        'missing_email',
        'Microsoft did not return an email address.',
      );
    }

    const unverifiedFlag =
      claims.email_verified === false || claims.xms_edov === false;
    const claimName = typeof claims.name === 'string' ? claims.name : '';

    return {
      provider: 'microsoft',
      providerAccountId: accountId,
      email,
      emailVerified: !unverifiedFlag,
      name: (me.displayName || claimName).trim() || email.split('@')[0],
      avatarUrl: null,
      accessToken: tokenRes.access_token,
      refreshToken: tokenRes.refresh_token,
      idToken: tokenRes.id_token,
      tokenType: tokenRes.token_type,
      scope: tokenRes.scope,
      expiresAt: tokenRes.expires_in
        ? Math.floor(Date.now() / 1000) + tokenRes.expires_in
        : undefined,
    };
  }

  private async postForm(
    url: string,
    body: Record<string, string>,
  ): Promise<TokenResponse> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => ({}))) as TokenResponse;
    if (!res.ok) {
      throw new SsoError(
        'oauth_failed',
        data.error_description ?? data.error ?? 'OAuth token exchange failed.',
      );
    }
    return data;
  }
}
