import { Inject, Injectable } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import type { Executor } from '../../../db/database.module';
import { TokenService } from '../../security/token.service';
import type { UserIdentity } from '../../users/repositories/users.repository';
import {
  type SessionKind,
  SessionsRepository,
} from '../repositories/sessions.repository';

/** The admin site: 8 hours at most, and ended after 30 minutes without use. */
const ADMIN_MAX_MS = 8 * 60 * 60_000;
export const ADMIN_IDLE_MS = 30 * 60_000;

export type IssuedSession = { token: string; expires: Date; remember: boolean };

/**
 * Sessions carried by a signed JWT in an httpOnly cookie (claims: sub = user id, sid = random session id).
 * The signature is checked first, then `sid` must still exist in `sessions` (stored only as an HMAC), so a
 * session can be revoked at once and an account keeps one live session.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly sessions: SessionsRepository,
    private readonly tokens: TokenService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  private readonly seen = new Map<string, number>();

  /**
   * Marks the person as using the product now, for "online" in the admin site (admin sessions are marked in
   * resolveAdmin): at most one write a minute per
   * person, never for an admin viewing as them, and never in the way of the request.
   */
  markSeen(user: { id: string; kind: SessionKind }) {
    if (user.kind !== 'app') return;
    const now = Date.now();
    if ((this.seen.get(user.id) ?? 0) > now - 60_000) return;
    this.seen.set(user.id, now);
    if (this.seen.size > 50_000) this.seen.clear();
    void this.sessions.touchSeen(user.id).catch(() => undefined);
  }

  /** "Keep me signed in" → 30 days; otherwise 1 day (and a browser-session cookie). */
  async issue(
    userId: string,
    remember: boolean,
    kind: 'app' | 'admin' = 'app',
  ): Promise<IssuedSession> {
    const sid = this.tokens.random();
    const expires = new Date(
      Date.now() +
        (kind === 'admin'
          ? ADMIN_MAX_MS
          : remember
            ? this.cfg.sessionTtlMs.remember
            : this.cfg.sessionTtlMs.default),
    );
    // One account = one live session of each kind: a new sign-in signs every other device out.
    await this.sessions.deleteAllForUser(userId, undefined, kind);
    await this.sessions.create(
      this.tokens.hash('session', sid),
      userId,
      expires,
      kind,
    );
    await this.sessions.touchSignIn(userId);
    const token = this.tokens.signJwt({
      sub: userId,
      sid,
      exp: Math.floor(expires.getTime() / 1000),
    });
    return { token, expires, remember };
  }

  /**
   * An admin acting as this user in the product: one hour, alongside the user's own session (which stays).
   * Returns the cookie value; the admin site hands it over through a one-time code.
   */
  async issueImpersonation(userId: string, adminId: string) {
    const sid = this.tokens.random();
    const expires = new Date(Date.now() + 60 * 60_000);
    await this.sessions.create(
      this.tokens.hash('session', sid),
      userId,
      expires,
      'impersonation',
      adminId,
    );
    const token = this.tokens.signJwt({
      sub: userId,
      sid,
      exp: Math.floor(expires.getTime() / 1000),
    });
    return { token, expires, remember: false } satisfies IssuedSession;
  }

  /** The user behind a session cookie, for sessions of these kinds (the product by default). */
  async resolve(
    token: string,
    kinds: SessionKind[] = ['app', 'impersonation'],
  ): Promise<
    | (UserIdentity & {
        kind: SessionKind;
        impersonatedBy: string | null;
        lastUsedAt: string | null;
      })
    | null
  > {
    const claims = this.tokens.verifyJwt(token);
    if (!claims) return null;
    const user = await this.sessions.findActiveUser(
      this.tokens.hash('session', claims.sid),
      kinds,
    );
    return user && user.id === claims.sub ? user : null;
  }

  /**
   * An admin session in use: null (and the session ended) when it sat unused longer than 30 minutes; otherwise
   * it is marked used (at most once a minute).
   */
  async resolveAdmin(token: string) {
    const user = await this.resolve(token, ['admin']);
    if (!user) return null;
    const claims = this.tokens.verifyJwt(token)!;
    const hash = this.tokens.hash('session', claims.sid);
    const last = user.lastUsedAt ? Date.parse(user.lastUsedAt) : Date.now();
    if (Date.now() - last > ADMIN_IDLE_MS) {
      await this.sessions.delete(hash);
      return null;
    }
    if (!user.lastUsedAt || Date.now() - last > 60_000) {
      await this.sessions.touchSession(hash);
      // Using the admin site counts as being online too.
      void this.sessions.touchSeen(user.id).catch(() => undefined);
    }
    return user;
  }

  async revoke(token: string): Promise<void> {
    const claims = this.tokens.verifyJwt(token);
    if (claims)
      await this.sessions.delete(this.tokens.hash('session', claims.sid));
  }

  async revokeAllForUser(userId: string, db?: Executor): Promise<void> {
    await this.sessions.deleteAllForUser(userId, db);
  }

  /** Signs out every other device of this user, keeping the session behind `keepToken`. */
  async revokeOthers(
    userId: string,
    keepToken: string | undefined,
    db?: Executor,
  ): Promise<void> {
    const claims = keepToken ? this.tokens.verifyJwt(keepToken) : null;
    if (!claims) return this.revokeAllForUser(userId, db);
    await this.sessions.deleteAllForUserExcept(
      userId,
      this.tokens.hash('session', claims.sid),
      db,
    );
  }
}
