import { Inject, Injectable } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import type { Executor } from '../../../db/database.module';
import { TokenService } from '../../security/token.service';
import type { UserIdentity } from '../../users/repositories/users.repository';
import { SessionsRepository } from '../repositories/sessions.repository';

export type IssuedSession = { token: string; expires: Date; remember: boolean };

/** Server-side sessions: issue, resolve and revoke. The raw token only ever lives in the cookie. */
@Injectable()
export class SessionService {
  constructor(
    private readonly sessions: SessionsRepository,
    private readonly tokens: TokenService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  /** "Keep me signed in" → 30 days; otherwise 1 day (and a browser-session cookie). */
  async issue(userId: string, remember: boolean): Promise<IssuedSession> {
    const token = this.tokens.random();
    const expires = new Date(
      Date.now() +
        (remember
          ? this.cfg.sessionTtlMs.remember
          : this.cfg.sessionTtlMs.default),
    );
    await this.sessions.create(
      this.tokens.hash('session', token),
      userId,
      expires,
    );
    return { token, expires, remember };
  }

  async resolve(token: string): Promise<UserIdentity | null> {
    return (
      (await this.sessions.findActiveUser(
        this.tokens.hash('session', token),
      )) ?? null
    );
  }

  async revoke(token: string): Promise<void> {
    await this.sessions.delete(this.tokens.hash('session', token));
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
    if (!keepToken) return this.revokeAllForUser(userId, db);
    await this.sessions.deleteAllForUserExcept(
      userId,
      this.tokens.hash('session', keepToken),
      db,
    );
  }
}
