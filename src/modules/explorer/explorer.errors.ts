import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const ExplorerErrors = {
  notFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'EXPLORER_SESSION_NOT_FOUND',
      'Exploration not found.',
    ),
  findingNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'EXPLORER_FINDING_NOT_FOUND',
      'Finding not found.',
    ),
  caseNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'EXPLORER_CASE_NOT_FOUND',
      'Proposed test case not found.',
    ),
  imageNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'EXPLORER_IMAGE_NOT_FOUND',
      'Screenshot not found.',
    ),
  urlNotAllowed: (reason: string) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'EXPLORER_URL_NOT_ALLOWED',
      reason,
    ),
  busy: (reason: string) =>
    new AppException(HttpStatus.CONFLICT, 'EXPLORER_BUSY', reason),
  notRunning: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'EXPLORER_NOT_RUNNING',
      'This exploration has already ended.',
    ),
  stillRunning: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'EXPLORER_STILL_RUNNING',
      'Stop the exploration before deleting it.',
    ),
  alreadyReported: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'EXPLORER_ALREADY_REPORTED',
      'A bug has already been reported for this finding.',
    ),
  alreadyAdded: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'EXPLORER_ALREADY_ADDED',
      'This test case has already been added.',
    ),
  deleteNotAllowed: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'EXPLORER_DELETE_NOT_ALLOWED',
      'Only the person who started it or an admin can delete an exploration.',
    ),
};
