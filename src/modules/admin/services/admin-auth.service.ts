import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { SessionService } from '../../auth/services/session.service';
import { PasswordHasher } from '../../security/password-hasher';
import { UsersRepository } from '../../users/repositories/users.repository';
import { AdminErrors } from '../admin.errors';
import { AdminRepository } from '../repositories/admin.repository';

/** Signing in to the admin site: a platform admin's own password, a session of its own kind. */
@Injectable()
export class AdminAuthService implements OnApplicationBootstrap {
  private readonly log = new Logger('Admin');

  constructor(
    private readonly users: UsersRepository,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly admins: AdminRepository,
  ) {}

  /** PLATFORM_ADMIN_EMAILS makes the first admins (when they have an account); after that, admins grant it. */
  async onApplicationBootstrap() {
    const emails = (process.env.PLATFORM_ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean);
    try {
      await this.admins.grantByEmail(emails);
    } catch (e) {
      this.log.warn(`Could not grant the configured admins: ${String(e)}`);
    }
  }

  async login(email: string, password: string) {
    const user = await this.users.findByEmail(email);
    const ok = user?.passwordHash
      ? await this.hasher.verify(password, user.passwordHash)
      : await this.hasher.verifyDummy(password);
    if (
      !user ||
      !ok ||
      !user.isPlatformAdmin ||
      user.lockedAt ||
      !user.emailVerifiedAt
    )
      throw AdminErrors.invalidCredentials();
    const session = await this.sessions.issue(user.id, false, 'admin');
    return {
      user: { id: user.id, email: user.email, name: user.name },
      session,
    };
  }

  async logout(token: string | undefined) {
    if (token) await this.sessions.revoke(token);
  }
}
