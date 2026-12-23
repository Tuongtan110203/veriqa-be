import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { SessionService } from '../../auth/services/session.service';
import { PasswordHasher } from '../../security/password-hasher';
import { TokenService } from '../../security/token.service';
import { newTotpSecret, otpauthUrl, verifyTotp } from '../../security/totp';
import { UsersRepository } from '../../users/repositories/users.repository';
import { AdminErrors } from '../admin.errors';
import { AdminRepository } from '../repositories/admin.repository';

const TICKET_TTL_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const RECOVERY_CODES = 10;
const ISSUER = 'Veriqa Admin';

type Ticket = {
  userId: string;
  /** setup: the admin has no authenticator yet and must add this key; verify: a code of the saved key */
  purpose: 'setup' | 'verify';
  secret?: string;
  until: number;
  attempts: number;
};

/** "abcd-efgh-…" shape of a recovery code, so a 6-digit code is never mistaken for one. */
const recoveryCode = () => {
  const raw = randomBytes(6).toString('hex');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
};

/**
 * Signing in to the admin site, in two steps: the password, then a code from an authenticator app (TOTP).
 * Every admin must have it: the first sign-in sets it up. Between the steps the browser holds only a
 * five-minute ticket (this process, five tries); the admin cookie is set after the code.
 */
@Injectable()
export class AdminAuthService implements OnApplicationBootstrap {
  private readonly log = new Logger('Admin');
  private readonly tickets = new Map<string, Ticket>();

  constructor(
    private readonly users: UsersRepository,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly admins: AdminRepository,
    private readonly tokens: TokenService,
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

  /** Step 1: the password. Answers with a ticket for step 2, and the key to add when it is the first time. */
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

    this.sweep();
    const ticket = this.tokens.random();
    if (user.mfaEnabledAt && user.mfaSecretEncrypted) {
      this.tickets.set(this.tokens.hash('mfa_ticket', ticket), {
        userId: user.id,
        purpose: 'verify',
        until: Date.now() + TICKET_TTL_MS,
        attempts: 0,
      });
      return { mfa: 'verify' as const, ticket };
    }
    const secret = newTotpSecret();
    this.tickets.set(this.tokens.hash('mfa_ticket', ticket), {
      userId: user.id,
      purpose: 'setup',
      secret,
      until: Date.now() + TICKET_TTL_MS,
      attempts: 0,
    });
    return {
      mfa: 'setup' as const,
      ticket,
      secret,
      otpauthUrl: otpauthUrl(ISSUER, user.email, secret),
    };
  }

  /**
   * Step 2: a code from the app (or, once set up, one recovery code). Setting up returns the recovery codes,
   * shown this once. Signs in with an admin session.
   */
  async verify(ticket: string, code: string) {
    this.sweep();
    const key = this.tokens.hash('mfa_ticket', ticket);
    const t = this.tickets.get(key);
    if (!t) throw AdminErrors.mfaExpired();
    t.attempts += 1;
    if (t.attempts > MAX_ATTEMPTS) {
      this.tickets.delete(key);
      throw AdminErrors.mfaExpired();
    }
    const user = await this.users.findById(t.userId);
    if (!user?.isPlatformAdmin || user.lockedAt) {
      this.tickets.delete(key);
      throw AdminErrors.invalidCredentials();
    }
    const given = code.trim();
    let recoveryCodes: string[] | undefined;

    if (t.purpose === 'setup') {
      const step = verifyTotp(t.secret!, given);
      if (step === null)
        throw AdminErrors.mfaInvalid(MAX_ATTEMPTS - t.attempts);
      recoveryCodes = Array.from({ length: RECOVERY_CODES }, recoveryCode);
      await this.admins.enableMfa(
        user.id,
        this.tokens.encrypt(t.secret!),
        step,
        recoveryCodes.map((c) => this.tokens.hash('mfa_recovery', c)),
      );
      await this.admins.logAction({
        adminId: user.id,
        action: 'admin.mfa_enabled',
        targetType: 'user',
        targetId: user.id,
        targetLabel: user.email,
      });
    } else {
      const saved = await this.admins.mfa(user.id);
      if (!saved?.secret) throw AdminErrors.mfaExpired();
      const step = /^\d[\d\s]*$/.test(given)
        ? verifyTotp(this.tokens.decrypt(saved.secret), given, saved.lastStep)
        : null;
      if (step !== null) await this.admins.acceptStep(user.id, step);
      else {
        const spent = await this.admins.spendRecovery(
          user.id,
          this.tokens.hash('mfa_recovery', given.toLowerCase()),
        );
        if (!spent) throw AdminErrors.mfaInvalid(MAX_ATTEMPTS - t.attempts);
        await this.admins.logAction({
          adminId: user.id,
          action: 'admin.recovery_code_used',
          targetType: 'user',
          targetId: user.id,
          targetLabel: user.email,
          details: { left: saved.recovery.length - 1 },
        });
      }
    }

    this.tickets.delete(key);
    const session = await this.sessions.issue(user.id, false, 'admin');
    await this.admins.logAction({
      adminId: user.id,
      action: 'admin.sign_in',
      targetType: 'user',
      targetId: user.id,
      targetLabel: user.email,
      details: recoveryCodes ? { firstTime: true } : undefined,
    });
    return {
      user: { id: user.id, email: user.email, name: user.name },
      session,
      recoveryCodes,
    };
  }

  async logout(token: string | undefined) {
    if (!token) return;
    const user = await this.sessions.resolve(token, ['admin']);
    await this.sessions.revoke(token);
    if (user)
      await this.admins.logAction({
        adminId: user.id,
        action: 'admin.sign_out',
        targetType: 'user',
        targetId: user.id,
        targetLabel: user.email,
      });
  }

  private sweep() {
    const now = Date.now();
    for (const [k, v] of this.tickets)
      if (v.until < now) this.tickets.delete(k);
  }
}
