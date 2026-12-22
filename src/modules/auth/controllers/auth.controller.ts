import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../../common/auth.decorators';
import { AuthErrors } from '../auth.errors';
import {
  EmailDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  ResetTokenDto,
  SsoStartQueryDto,
  VerifyEmailDto,
} from '../dto/auth.dto';
import { AuthService } from '../services/auth.service';
import { EmailVerificationService } from '../services/email-verification.service';
import { PasswordResetService } from '../services/password-reset.service';
import { SsoAuthService } from '../services/sso-auth.service';
import { TurnstileService } from '../services/turnstile.service';
import { SessionCookie } from '../session-cookie';
import type { SsoProvider } from '../sso-client';

/** Brute-force protection on credential endpoints: 10 requests / minute / IP / route. */
const Strict = () => Throttle({ default: { limit: 10, ttl: 60_000 } });

/** HTTP only: validate input (DTOs), call one service method, map the session to a cookie. */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly verification: EmailVerificationService,
    private readonly passwordReset: PasswordResetService,
    private readonly sso: SsoAuthService,
    private readonly turnstile: TurnstileService,
    private readonly cookie: SessionCookie,
  ) {}

  @Public()
  @Get('providers')
  @ApiOperation({
    summary: 'Which OAuth sign-in providers (Google, Microsoft) are enabled',
  })
  providers() {
    return this.sso.providers();
  }

  @Public()
  @Get(':provider/start')
  @ApiParam({ name: 'provider', enum: ['google', 'microsoft'] })
  @ApiOperation({
    summary: 'Redirect browser to Google or Microsoft OAuth sign-in',
  })
  startSso(
    @Param('provider') provider: string,
    @Query() q: SsoStartQueryDto,
    @Res() res: Response,
  ) {
    const p = this.parseProvider(provider);
    const result = this.sso.start(p, {
      next: q.next,
      invite: q.invite,
      remember: q.remember !== 'false',
    });
    if (!result.configured) {
      res.redirect(result.redirectUrl);
      return;
    }
    this.cookie.writeSsoState(res, result.nonce);
    res.redirect(result.authorizeUrl);
  }

  @Public()
  @Get(':provider/callback')
  @ApiParam({ name: 'provider', enum: ['google', 'microsoft'] })
  @ApiOperation({
    summary: 'Handle Google or Microsoft OAuth callback and set session cookie',
  })
  async callbackSso(
    @Param('provider') provider: string,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const p = this.parseProvider(provider);
    const cookieNonce = this.cookie.readSsoState(req);
    this.cookie.clearSsoState(res);
    const result = await this.sso.callback(p, {
      code,
      state,
      error,
      cookieNonce,
    });
    if (result.session) this.cookie.write(res, result.session);
    res.redirect(result.redirectUrl);
  }

  private parseProvider(raw: string): SsoProvider {
    if (raw === 'google' || raw === 'microsoft') return raw;
    throw AuthErrors.unsupportedSsoProvider(raw);
  }

  @Public()
  @Strict()
  @Post('register')
  @ApiOperation({
    summary:
      'Create an account. Normal: + first workspace, emails a 6-digit code (no session yet). ' +
      'With invitationToken: joins the inviting workspace, verified and signed in (sets cookie).',
  })
  @ApiResponse({
    status: 201,
    description:
      '{ email, verificationRequired: true, resendAfter } — or, with invitationToken, { verificationRequired: false, workspaceId, user }',
  })
  @ApiResponse({ status: 409, description: 'EMAIL_TAKEN' })
  @ApiResponse({
    status: 400,
    description:
      'INVITATION_INVALID (expired/used/revoked) or INVITATION_EMAIL_MISMATCH',
  })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.turnstile.verify(dto.turnstileToken, req.ip);
    const result = await this.auth.register(dto);
    if (!result.verificationRequired) {
      const { session, ...rest } = result;
      this.cookie.write(res, session);
      return rest;
    }
    return result;
  }

  @Public()
  @Strict()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Check the 6-digit code → email verified + signed in (sets cookie)',
  })
  @ApiResponse({
    status: 400,
    description: 'INVALID_CODE (wrong, expired, or 5 wrong attempts)',
  })
  async verifyEmail(
    @Body() dto: VerifyEmailDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { user, session } = await this.auth.verifyEmail(dto.email, dto.code);
    this.cookie.write(res, session);
    return { user };
  }

  @Public()
  @Strict()
  @Post('verify-email/resend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Email a new code (earlier codes stop working)' })
  @ApiResponse({ status: 429, description: 'RESEND_COOLDOWN — wait 30 s' })
  resend(@Body() dto: EmailDto) {
    return this.verification.resend(dto.email);
  }

  @Public()
  @Strict()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign in with email + password (sets the session cookie)',
  })
  @ApiResponse({ status: 401, description: 'INVALID_CREDENTIALS' })
  @ApiResponse({
    status: 403,
    description: 'EMAIL_NOT_VERIFIED — a new code was emailed',
  })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { user, session } = await this.auth.login(
      dto.email,
      dto.password,
      dto.remember ?? false,
    );
    this.cookie.write(res, session);
    return { user };
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Sign out this device (deletes the session, clears the cookie)',
  })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(this.cookie.read(req));
    this.cookie.clear(res);
  }

  @Public()
  @Strict()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Email a reset link (same answer whether or not the account exists)',
  })
  async forgot(@Body() dto: EmailDto, @Req() req: Request) {
    await this.turnstile.verify(dto.turnstileToken, req.ip);
    return this.passwordReset.request(dto.email);
  }

  @Public()
  @Strict()
  @Post('reset-password/check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Is this reset link still valid? (for the "link has expired" screen)',
  })
  @ApiResponse({ status: 400, description: 'RESET_TOKEN_INVALID' })
  checkReset(@Body() dto: ResetTokenDto) {
    return this.passwordReset.check(dto.token);
  }

  @Public()
  @Strict()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Set a new password; signs out every session of that account',
  })
  @ApiResponse({
    status: 400,
    description: 'RESET_TOKEN_INVALID, or the password is too weak',
  })
  reset(@Body() dto: ResetPasswordDto) {
    return this.passwordReset.reset(dto.token, dto.password);
  }
}
