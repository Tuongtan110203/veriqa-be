import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const VisualErrors = {
  snapshotNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'SNAPSHOT_NOT_FOUND',
      'Screenshot not found.',
    ),
  imageNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'SNAPSHOT_IMAGE_NOT_FOUND',
      'Image not found.',
    ),
  maskNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'VISUAL_MASK_NOT_FOUND',
      'Ignored area not found.',
    ),
  nothingToReview: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'SNAPSHOT_ALREADY_PASSED',
      'This screenshot matches the baseline; there is nothing to review.',
    ),
  nothingToAnalyze: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'SNAPSHOT_NO_DIFFERENCE',
      'There is no difference from a baseline to analyze.',
    ),
  targetNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'VISUAL_TARGET_NOT_FOUND',
      'Page not found.',
    ),
  checkNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'VISUAL_CHECK_NOT_FOUND',
      'Check not found.',
    ),
  nameTaken: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'VISUAL_TARGET_NAME_TAKEN',
      'A page with this name already exists.',
    ),
  tooManyTargets: (max: number) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'VISUAL_TOO_MANY_TARGETS',
      `A project can watch up to ${max} pages.`,
    ),
  hourlyTooMany: (max: number) =>
    new AppException(
      HttpStatus.CONFLICT,
      'VISUAL_HOURLY_TOO_MANY_PAGES',
      `Checking every hour works with up to ${max} pages. Check every day or every week to watch more.`,
      { max },
    ),
  passwordRequired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'VISUAL_PASSWORD_REQUIRED',
      'Enter the password of the test account.',
    ),
  urlNotAllowed: (reason: string) =>
    new AppException(HttpStatus.BAD_REQUEST, 'VISUAL_URL_NOT_ALLOWED', reason),
  noTargets: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'VISUAL_NO_TARGETS',
      'Add at least one page to watch first.',
    ),
  checkRunning: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'VISUAL_CHECK_RUNNING',
      'A check is already running for this project.',
    ),
  busy: () =>
    new AppException(
      HttpStatus.TOO_MANY_REQUESTS,
      'VISUAL_BUSY',
      'Another sign-in is being tried right now. Try again in a minute.',
    ),
  noLogin: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'VISUAL_NO_LOGIN',
      'Save the sign-in first.',
    ),
  loginFailed: (reason: string) =>
    new AppException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'VISUAL_LOGIN_FAILED',
      reason,
    ),
  aiFailed: (reason: string) =>
    new AppException(HttpStatus.BAD_GATEWAY, 'VISUAL_AI_FAILED', reason),
};
