import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const ProfileErrors = {
  currentPasswordInvalid: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'CURRENT_PASSWORD_INVALID',
      'Your current password is incorrect.',
    ),
  samePassword: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'SAME_PASSWORD',
      'Choose a password different from the current one.',
    ),
};
