import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

/** Factory for every error the auth endpoints return — codes in one place, documented in Swagger. */
export const AuthErrors = {
  emailTaken: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'EMAIL_TAKEN',
      'An account with this email already exists. Sign in instead?',
    ),
  accountLocked: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'ACCOUNT_LOCKED',
      'This account is locked. Contact support if you think this is a mistake.',
    ),
  invalidCredentials: () =>
    new AppException(
      HttpStatus.UNAUTHORIZED,
      'INVALID_CREDENTIALS',
      'Email or password is incorrect. Check them and try again.',
    ),
  emailNotVerified: (email: string) =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'EMAIL_NOT_VERIFIED',
      `Verify your email first — we sent a 6-digit code to ${email}.`,
    ),
  invalidCode: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'INVALID_CODE',
      'That code is incorrect or has expired. Check the latest email or resend a new code.',
    ),
  resendCooldown: (retryAfter: number) =>
    new AppException(
      HttpStatus.TOO_MANY_REQUESTS,
      'RESEND_COOLDOWN',
      `Wait ${retryAfter} seconds before requesting a new code.`,
      {
        retryAfter,
      },
    ),
  resetTokenInvalid: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'RESET_TOKEN_INVALID',
      'This link has expired or was already used. Request a new one.',
    ),
  unauthenticated: () =>
    new AppException(
      HttpStatus.UNAUTHORIZED,
      'UNAUTHENTICATED',
      'Sign in to continue.',
    ),
  unsupportedSsoProvider: (provider: string) =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'UNSUPPORTED_SSO_PROVIDER',
      `Unknown sign-in provider "${provider}".`,
    ),
  captchaRequired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'CAPTCHA_REQUIRED',
      'Please complete the human verification check.',
    ),
  captchaFailed: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'CAPTCHA_FAILED',
      'Human verification failed. Please try again.',
    ),
};
