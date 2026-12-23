import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

/** Error factory for the admin site. */
export const AdminErrors = {
  unauthenticated: () =>
    new AppException(
      HttpStatus.UNAUTHORIZED,
      'ADMIN_UNAUTHENTICATED',
      'Sign in to the admin site.',
    ),
  /** Same answer as a wrong password: never tell who is an admin. */
  invalidCredentials: () =>
    new AppException(
      HttpStatus.UNAUTHORIZED,
      'INVALID_CREDENTIALS',
      'Incorrect email or password, or this account is not an admin.',
    ),
  notFound: (what: string) =>
    new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', `${what} not found.`),
  notOnYourself: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'NOT_ON_YOURSELF',
      'You cannot do this to your own account.',
    ),
  lastAdmin: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'LAST_ADMIN',
      'Veriqa needs at least one admin who is not locked.',
    ),
  impersonationExpired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'IMPERSONATION_EXPIRED',
      'This link has expired or was already used. Start again from the admin site.',
    ),
};
