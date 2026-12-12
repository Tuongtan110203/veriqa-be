import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const ApiTokenErrors = {
  notFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'API_TOKEN_NOT_FOUND',
      'API token not found.',
    ),
  invalidToken: () =>
    new AppException(
      HttpStatus.UNAUTHORIZED,
      'INVALID_API_TOKEN',
      'Invalid, expired, or revoked API token.',
    ),
  insufficientScope: (scope: string) =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'INSUFFICIENT_TOKEN_SCOPE',
      `API token is missing required scope: ${scope}.`,
    ),
};
