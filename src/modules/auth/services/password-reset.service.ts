import { Inject, Injectable } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { UnitOfWork } from '../../../db/database.module';
import { MailTemplates } from '../../mail/mail-templates';
import { Mailer } from '../../mail/mailer';
import { UsersRepository } from '../../users/repositories/users.repository';
import { AuthErrors } from '../auth.errors';
import { VerificationTokensRepository } from '../repositories/verification-tokens.repository';
import { PasswordHasher } from '../../security/password-hasher';
import { SessionService } from './session.service';
import { TokenService } from '../../security/token.service';

/** Forgot password → emailed single-use link (30 min) → new password, all sessions signed out. */
@Injectable()
export class PasswordResetService {
  constructor(
    private readonly users: UsersRepository,
    private readonly links: VerificationTokensRepository,
    private readonly tokens: TokenService,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly mailer: Mailer,
    private readonly uow: UnitOfWork,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  /** Emails a reset link if the account exists. Always answers the same way (no email probing). */
  async request(email: string) {
    const user = await this.users.findByEmail(email);
    if (
      user &&
      !(await this.links.issuedWithin(
        email,
        'password_reset',
        this.cfg.resendCooldownS,
      ))
    ) {
      const token = this.tokens.random();
      await this.uow.run((tx) =>
        this.links.replace(
          email,
          'password_reset',
          this.tokens.hash('reset', token),
          new Date(Date.now() + this.cfg.resetTtlMs),
          tx,
        ),
      );
      const link = `${this.cfg.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
      await this.mailer.send(
        MailTemplates.passwordReset({
          to: user.email,
          name: user.name,
          link,
          ttlMin: this.cfg.resetTtlMs / 60_000,
          appUrl: this.cfg.appUrl,
        }),
      );
    }
    return { sent: true, resendAfter: this.cfg.resendCooldownS };
  }

  /** For the reset screen: still valid? (otherwise the FE shows "This link has expired") */
  async check(token: string) {
    const link = await this.findValid(token);
    return { valid: true, email: maskEmail(link.identifier) };
  }

  async reset(token: string, password: string) {
    const link = await this.findValid(token);
    const passwordHash = await this.hasher.hash(password);
    await this.uow.run(async (tx) => {
      const user = await this.users.updatePasswordHash(
        link.identifier,
        passwordHash,
        tx,
      );
      // Clicking the emailed link proves ownership of the address.
      await this.users.markEmailVerified(link.identifier, tx);
      await this.links.markUsed(link, tx);
      if (user) await this.sessions.revokeAllForUser(user.id, tx);
    });
    return { reset: true };
  }

  private async findValid(token: string) {
    const link = await this.links.findActiveByHash(
      this.tokens.hash('reset', token),
      'password_reset',
    );
    if (!link) throw AuthErrors.resetTokenInvalid();
    return link;
  }
}

/** "linh@aurora.dev" → "li••@aurora.dev" */
export function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  return `${user.slice(0, 2)}${'•'.repeat(Math.max(1, user.length - 2))}@${domain}`;
}
