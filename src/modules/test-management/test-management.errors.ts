import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const TestManagementErrors = {
  /** Also used when the suite belongs to another project. */
  suiteNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'SUITE_NOT_FOUND',
      'Suite not found.',
    ),
  suiteCycle: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'SUITE_CYCLE',
      'A suite cannot be moved inside itself or one of its sub-suites.',
    ),
  /** Also used when the case belongs to another project. */
  caseNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'TEST_CASE_NOT_FOUND',
      'Test case not found.',
    ),
  ownerNotMember: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'OWNER_NOT_MEMBER',
      'The test case owner must be a member of the workspace.',
    ),
  tagNotFound: () =>
    new AppException(HttpStatus.NOT_FOUND, 'TAG_NOT_FOUND', 'Tag not found.'),
  tagDuplicate: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'TAG_ALREADY_EXISTS',
      'A tag with that name already exists in this project.',
    ),
  testomatInvalidBaseUrl: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'TESTOMAT_INVALID_BASE_URL',
      'Testomat.io base URL must use HTTPS (or localhost in development).',
    ),
  testomatAuthFailed: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'TESTOMAT_AUTH_FAILED',
      'Testomat.io API token or project ID is invalid or unauthorized.',
    ),
  testomatSuiteNotFound: (suiteIds: string[]) =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'TESTOMAT_SUITE_NOT_FOUND',
      'One or more selected Testomat.io suites were not found.',
      { suiteIds },
    ),
  testomatApiError: (reason: string) =>
    new AppException(
      HttpStatus.BAD_GATEWAY,
      'TESTOMAT_API_ERROR',
      `Testomat.io API error: ${reason}`,
    ),
  testomatNotConnected: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'TESTOMAT_NOT_CONNECTED',
      'Testomat.io is not connected for this project. Enter your API token and project ID first.',
    ),
};
