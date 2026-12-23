import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import type { AuthUser } from '../../../common/auth.decorators';
import { SessionService } from '../../auth/services/session.service';
import { AccountService } from '../../profile/services/account.service';
import { AdminErrors } from '../admin.errors';
import { AdminRepository, type Page } from '../repositories/admin.repository';

const CODE_TTL_MS = 60_000;
const hash = (code: string) => createHash('sha256').update(code).digest('hex');

/** Accounts, as an admin of the platform sees and changes them. Every change is written to admin_actions. */
@Injectable()
export class AdminUsersService {
  /** one-time codes that hand an impersonation session to the product (this process only, 60 s) */
  private readonly codes = new Map<
    string,
    { token: string; expires: Date; until: number }
  >();

  constructor(
    private readonly repo: AdminRepository,
    private readonly sessions: SessionService,
    private readonly accounts: AccountService,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  list(q: string, status: string, p: Page) {
    return this.repo.users(q, status, p);
  }

  async get(id: string) {
    const user = await this.repo.user(id);
    if (!user) throw AdminErrors.notFound('User');
    return user;
  }

  private async target(admin: AuthUser, id: string, self = false) {
    const user = await this.repo.userBrief(id);
    if (!user) throw AdminErrors.notFound('User');
    if (!self && user.id === admin.id) throw AdminErrors.notOnYourself();
    return user;
  }

  private log(
    admin: AuthUser,
    action: string,
    user: { id: string; email: string },
    details?: Record<string, unknown>,
  ) {
    return this.repo.logAction({
      adminId: admin.id,
      action,
      targetType: 'user',
      targetId: user.id,
      targetLabel: user.email,
      details,
    });
  }

  /** Locked: cannot sign in, and every session (product, admin, impersonation) ends now. */
  async lock(admin: AuthUser, id: string, reason?: string) {
    const user = await this.target(admin, id);
    if (user.isAdmin && (await this.repo.adminCount()) <= 1)
      throw AdminErrors.lastAdmin();
    await this.repo.setLocked(id, reason ?? '');
    await this.repo.deleteSessions(id);
    await this.log(admin, 'user.lock', user, { reason: reason ?? null });
    return this.get(id);
  }

  async unlock(admin: AuthUser, id: string) {
    const user = await this.target(admin, id);
    await this.repo.setLocked(id, null);
    await this.log(admin, 'user.unlock', user);
    return this.get(id);
  }

  async signOut(admin: AuthUser, id: string) {
    const user = await this.target(admin, id, true);
    await this.repo.deleteSessions(id, 'app');
    await this.repo.deleteSessions(id, 'impersonation');
    await this.log(admin, 'user.sign_out', user);
    return this.get(id);
  }

  async setAdmin(admin: AuthUser, id: string, isAdmin: boolean) {
    const user = await this.target(admin, id);
    if (!isAdmin && user.isAdmin && (await this.repo.adminCount()) <= 1)
      throw AdminErrors.lastAdmin();
    await this.repo.setAdmin(id, isAdmin);
    // an admin who is no longer one leaves the admin site at once
    if (!isAdmin) await this.repo.deleteSessions(id, 'admin');
    await this.log(
      admin,
      isAdmin ? 'user.grant_admin' : 'user.revoke_admin',
      user,
    );
    return this.get(id);
  }

  /** Lost phone: the next sign-in sets up a new authenticator; their admin sessions end now. */
  async resetMfa(admin: AuthUser, id: string) {
    const user = await this.target(admin, id, true);
    await this.repo.resetMfa(id);
    await this.repo.deleteSessions(id, 'admin');
    await this.log(admin, 'user.reset_mfa', user);
    return this.get(id);
  }

  async remove(admin: AuthUser, id: string) {
    const user = await this.target(admin, id);
    if (user.isAdmin && (await this.repo.adminCount()) <= 1)
      throw AdminErrors.lastAdmin();
    await this.accounts.deleteByAdmin(id);
    await this.log(admin, 'user.delete', user);
  }

  /**
   * "View as this user": a one-hour product session of that user, marked with the admin, next to the user's
   * own. The admin site opens `url`; the product trades the one-time code for the cookie.
   */
  async impersonate(admin: AuthUser, id: string) {
    const user = await this.target(admin, id);
    if (user.lockedAt) throw AdminErrors.notFound('Active user');
    const session = await this.sessions.issueImpersonation(id, admin.id);
    const code = randomBytes(24).toString('base64url');
    this.sweep();
    this.codes.set(hash(code), {
      token: session.token,
      expires: session.expires,
      until: Date.now() + CODE_TTL_MS,
    });
    await this.log(admin, 'user.impersonate', user);
    return {
      url: `${this.cfg.appUrl}/impersonate?code=${code}`,
      expiresAt: session.expires.toISOString(),
    };
  }

  /** Once only, within a minute. */
  redeem(code: string) {
    this.sweep();
    const key = hash(code);
    const found = this.codes.get(key);
    this.codes.delete(key);
    if (!found) throw AdminErrors.impersonationExpired();
    return { token: found.token, expires: found.expires, remember: false };
  }

  private sweep() {
    const now = Date.now();
    for (const [k, v] of this.codes) if (v.until < now) this.codes.delete(k);
  }
}
