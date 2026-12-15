import { Inject, Injectable, Logger } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { UnitOfWork } from '../../../db/database.module';
import { TokenService } from '../../security/token.service';
import { UsersRepository } from '../../users/repositories/users.repository';
import { InvitationsService } from '../../workspaces/services/invitations.service';
import { SessionService, type IssuedSession } from './session.service';
import { SsoClient, SsoError, type SsoProvider } from '../sso-client';

type StatePayload = {
  nonce: string;
  provider: SsoProvider;
  next: string;
  invite?: string;
  remember: boolean;
  exp: number;
};

@Injectable()
export class SsoAuthService {
  private readonly log = new Logger(SsoAuthService.name);

  constructor(
    private readonly users: UsersRepository,
    private readonly invitations: InvitationsService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly sso: SsoClient,
    private readonly uow: UnitOfWork,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  providers() {
    return {
      google: Boolean(
        this.cfg.sso.google.clientId && this.cfg.sso.google.clientSecret,
      ),
      microsoft: Boolean(
        this.cfg.sso.microsoft.clientId && this.cfg.sso.microsoft.clientSecret,
      ),
    };
  }

  start(
    provider: SsoProvider,
    opts: { next?: string; invite?: string; remember?: boolean },
  ):
    | { configured: false; redirectUrl: string }
    | { configured: true; authorizeUrl: string; nonce: string } {
    const creds = this.credentials(provider);
    if (!creds) {
      return {
        configured: false,
        redirectUrl: this.errorRedirect('not_configured', provider),
      };
    }

    const nonce = this.tokens.random();
    const payload: StatePayload = {
      nonce,
      provider,
      next: this.safeNext(opts.next),
      ...(opts.invite?.trim() ? { invite: opts.invite.trim() } : {}),
      remember: opts.remember ?? true,
      exp: Date.now() + this.cfg.ssoStateTtlMs,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );
    const state = `${encoded}.${this.tokens.hash('sso_state', encoded)}`;

    return {
      configured: true,
      nonce,
      authorizeUrl: this.sso.authorizeUrl(provider, {
        clientId: creds.clientId,
        redirectUri: this.callbackUrl(provider),
        state,
        tenantId: creds.tenantId,
      }),
    };
  }

  async callback(
    provider: SsoProvider,
    opts: {
      code?: string;
      state?: string;
      error?: string;
      cookieNonce?: string;
    },
  ): Promise<{ redirectUrl: string; session?: IssuedSession }> {
    const payload =
      opts.state && opts.cookieNonce
        ? this.verifyState(provider, opts.state, opts.cookieNonce)
        : null;
    if (!payload) {
      return { redirectUrl: this.errorRedirect('invalid_state', provider) };
    }
    if (opts.error || !opts.code) {
      return {
        redirectUrl: this.errorRedirect(
          opts.error === 'access_denied' ? 'access_denied' : 'oauth_failed',
          provider,
        ),
      };
    }

    const creds = this.credentials(provider);
    if (!creds) {
      return { redirectUrl: this.errorRedirect('not_configured', provider) };
    }

    try {
      const identity = await this.sso.exchangeCode(provider, {
        code: opts.code,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        redirectUri: this.callbackUrl(provider),
        tenantId: creds.tenantId,
      });

      const outcome = await this.uow.run(async (tx) => {
        const linkedUser = await this.users.findByProviderAccount(
          provider,
          identity.providerAccountId,
          tx,
        );
        if (linkedUser) {
          if (identity.emailVerified && !linkedUser.emailVerifiedAt) {
            await this.users.markEmailVerified(linkedUser.email, tx);
          }
          await this.users.upsertOAuthAccount(
            { userId: linkedUser.id, ...identity },
            tx,
          );
          return {
            userId: linkedUser.id,
            joinedWorkspace: null as string | null,
          };
        }

        const existingByEmail = await this.users.findByEmail(
          identity.email,
          tx,
        );
        if (existingByEmail) {
          if (!identity.emailVerified) {
            throw new SsoError(
              'email_unverified',
              'Your provider email is not verified.',
            );
          }
          if (!existingByEmail.emailVerifiedAt) {
            await this.users.markEmailVerified(existingByEmail.email, tx);
          }
          await this.users.upsertOAuthAccount(
            { userId: existingByEmail.id, ...identity },
            tx,
          );
          return {
            userId: existingByEmail.id,
            joinedWorkspace: null as string | null,
          };
        }

        if (!identity.emailVerified) {
          throw new SsoError(
            'email_unverified',
            'Your provider email is not verified.',
          );
        }

        const created = await this.users.create(
          {
            email: identity.email,
            name: identity.name.slice(0, 100),
            passwordHash: null,
            avatarUrl: identity.avatarUrl,
            verified: true,
          },
          tx,
        );
        await this.users.upsertOAuthAccount(
          { userId: created.id, ...identity },
          tx,
        );

        let joinedWorkspace: string | null = null;
        if (payload.invite) {
          try {
            const inv = await this.invitations.openFor(
              payload.invite,
              identity.email,
            );
            await this.invitations.joinNewUser(inv, created.id, tx);
            joinedWorkspace = inv.workspaceId;
          } catch {
            // Invite expired or email didn't match; user is still signed in and can open the invite link or onboard.
          }
        }
        return { userId: created.id, joinedWorkspace };
      });

      if (outcome.joinedWorkspace) {
        await this.invitations.joined(
          outcome.joinedWorkspace,
          outcome.userId,
          identity.email,
        );
      }

      const session = await this.sessions.issue(
        outcome.userId,
        payload.remember,
      );
      const next = outcome.joinedWorkspace
        ? '/dashboard'
        : payload.invite && !payload.next.startsWith('/invite')
          ? `/invite?token=${encodeURIComponent(payload.invite)}`
          : payload.next;

      return { session, redirectUrl: `${this.cfg.appUrl}${next}` };
    } catch (e) {
      const code = e instanceof SsoError ? e.code : 'oauth_failed';
      this.log.warn(
        `SSO callback (${provider}) failed: ${e instanceof Error ? e.message : String(e)}`,
      );
      return { redirectUrl: this.errorRedirect(code, provider) };
    }
  }

  private credentials(provider: SsoProvider) {
    if (provider === 'google') {
      const { clientId, clientSecret } = this.cfg.sso.google;
      return clientId && clientSecret ? { clientId, clientSecret } : null;
    }
    const { clientId, clientSecret, tenantId } = this.cfg.sso.microsoft;
    return clientId && clientSecret
      ? { clientId, clientSecret, tenantId }
      : null;
  }

  private callbackUrl(provider: SsoProvider) {
    return `${this.cfg.apiUrl}/auth/${provider}/callback`;
  }

  private safeNext(v?: string) {
    return v && v.startsWith('/') && !v.startsWith('//') ? v : '/dashboard';
  }

  private errorRedirect(code: string, provider: SsoProvider) {
    const q = new URLSearchParams({ sso_error: code, provider });
    return `${this.cfg.appUrl}/login?${q.toString()}`;
  }

  private verifyState(
    provider: SsoProvider,
    state: string,
    cookieNonce: string,
  ): StatePayload | null {
    const dot = state.indexOf('.');
    if (dot <= 0) return null;
    const encoded = state.slice(0, dot);
    const sig = state.slice(dot + 1);
    const expected = this.tokens.hash('sso_state', encoded);
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8'),
      ) as StatePayload;
      if (
        parsed.provider !== provider ||
        typeof parsed.nonce !== 'string' ||
        typeof parsed.exp !== 'number' ||
        parsed.exp < Date.now()
      ) {
        return null;
      }
      const a = Buffer.from(parsed.nonce, 'utf8');
      const b = Buffer.from(cookieNonce, 'utf8');
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
      parsed.next = this.safeNext(parsed.next);
      return parsed;
    } catch {
      return null;
    }
  }
}
