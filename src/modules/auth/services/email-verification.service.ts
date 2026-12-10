import { Inject, Injectable } from '@nestjs/common';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import { UnitOfWork } from '../../../db/database.module';
import { AppException } from '../../../common/app.exception';
import { MailTemplates } from '../../mail/mail-templates';
import { Mailer } from '../../mail/mailer';
import { TokenService } from '../../security/token.service';
import {
  type UserIdentity,
  UsersRepository,
} from '../../users/repositories/users.repository';
import { AuthErrors } from '../auth.errors';
import { VerificationTokensRepository } from '../repositories/verification-tokens.repository';

/** Email ownership via 6-digit codes: send (with cooldown), resend, verify (with attempt limit). */
@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly users: UsersRepository,
    private readonly codes: VerificationTokensRepository,
    private readonly tokens: TokenService,
    private readonly mailer: Mailer,
    private readonly uow: UnitOfWork,
    @Inject(authConfig.KEY) private readonly cfg: AuthConfig,
  ) {}

  /** Emails a new code; earlier codes stop working. Throws RESEND_COOLDOWN within 30 s of the last one. */
  async sendCode(email: string, name: string): Promise<void> {
    if (
      await this.codes.issuedWithin(
        email,
        'email_verify',
        this.cfg.resendCooldownS,
      )
    ) {
      throw AuthErrors.resendCooldown(this.cfg.resendCooldownS);
    }
    const code = this.tokens.otp();
    await this.uow.run((tx) =>
      this.codes.replace(
        email,
        'email_verify',
        this.codeHash(email, code),
        new Date(Date.now() + this.cfg.otp.ttlMs),
        tx,
      ),
    );
    await this.mailer.send(
      MailTemplates.verificationCode({
        to: email,
        name,
        code,
        ttlMin: this.cfg.otp.ttlMs / 60_000,
        appUrl: this.cfg.appUrl,
      }),
    );
  }

  /** Like sendCode, but a cooldown is not an error (a code went out moments ago). */
  async sendCodeIfAllowed(email: string, name: string): Promise<void> {
    try {
      await this.sendCode(email, name);
    } catch (e) {
      if (!(e instanceof AppException && e.code === 'RESEND_COOLDOWN')) throw e;
    }
  }

  /** Same answer whether or not the account exists, so it can't be used to probe emails. */
  async resend(email: string) {
    const user = await this.users.findByEmail(email);
    if (user && !user.emailVerifiedAt)
      await this.sendCode(user.email, user.name);
    return { sent: true, resendAfter: this.cfg.resendCooldownS };
  }

  /** Checks the code and marks the email verified. Wrong codes count; 5 strikes burn the code. */
  async verify(email: string, code: string): Promise<UserIdentity> {
    const token = await this.codes.findActive(email, 'email_verify');
    if (!token || token.attempts >= this.cfg.otp.maxAttempts)
      throw AuthErrors.invalidCode();

    if (token.tokenHash !== this.codeHash(email, code)) {
      await this.codes.incrementAttempts(token);
      throw AuthErrors.invalidCode();
    }

    const user = await this.uow.run(async (tx) => {
      await this.codes.markUsed(token, tx);
      return this.users.markEmailVerified(email, tx);
    });
    if (!user) throw AuthErrors.invalidCode();
    return user;
  }

  private codeHash(email: string, code: string) {
    return this.tokens.hash('otp', `${email}:${code}`);
  }
}
