import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { MailModule } from '../mail/mail.module';
import { SecurityModule } from '../security/security.module';
import { UsersModule } from '../users/users.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AuthController } from './controllers/auth.controller';
import { SessionCookie } from './session-cookie';
import { SessionGuard } from './guards/session.guard';
import { SessionsRepository } from './repositories/sessions.repository';
import { VerificationTokensRepository } from './repositories/verification-tokens.repository';
import { AuthService } from './services/auth.service';
import { EmailVerificationService } from './services/email-verification.service';
import { PasswordResetService } from './services/password-reset.service';
import { SessionService } from './services/session.service';
import { SsoAuthService } from './services/sso-auth.service';
import { TurnstileService } from './services/turnstile.service';
import { FetchSsoClient, SsoClient } from './sso-client';

@Module({
  imports: [SecurityModule, UsersModule, WorkspacesModule, MailModule],
  controllers: [AuthController],
  providers: [
    // repositories
    SessionsRepository,
    VerificationTokensRepository,
    // services
    SessionService,
    EmailVerificationService,
    PasswordResetService,
    AuthService,
    SsoAuthService,
    TurnstileService,
    { provide: SsoClient, useClass: FetchSsoClient },
    // http
    SessionCookie,
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [SessionService, SessionCookie],
})
export class AuthModule {}
