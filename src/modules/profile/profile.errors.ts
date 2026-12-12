import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const ProfileErrors = {
  currentPasswordInvalid: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'CURRENT_PASSWORD_INVALID',
      'Your current password is incorrect.',
    ),
  ownsSharedWorkspace: (names: string[]) =>
    new AppException(
      HttpStatus.CONFLICT,
      'ACCOUNT_OWNS_SHARED_WORKSPACE',
      `You own workspaces other people are in: ${names.join(', ')}. Remove the members or delete the workspace first.`,
    ),
  samePassword: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'SAME_PASSWORD',
      'Choose a password different from the current one.',
    ),
};
