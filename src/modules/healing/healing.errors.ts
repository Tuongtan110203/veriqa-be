import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const HealErrors = {
  notFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'HEAL_NOT_FOUND',
      'Healing suggestion not found.',
    ),
  candidateNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'HEAL_CANDIDATE_NOT_FOUND',
      'That locator is not one of the suggestions.',
    ),
  repoNotConnected: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'HEAL_REPO_NOT_CONNECTED',
      'Connect the project to a GitHub repository first (Executions → Connect CI).',
    ),
  notPending: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'HEAL_NOT_PENDING',
      'This suggestion was already reviewed.',
    ),
  noCandidates: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'HEAL_NO_CANDIDATES',
      'There is no suggested locator to apply. Run the analysis again.',
    ),
  off: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'HEAL_OFF',
      'Self-healing is turned off for this project.',
    ),
  fileNotFound: (path: string) =>
    new AppException(
      HttpStatus.CONFLICT,
      'HEAL_FILE_NOT_FOUND',
      `The test file ${path} is not in the repository.`,
      { path },
    ),
  locatorNotInFile: (path: string) =>
    new AppException(
      HttpStatus.CONFLICT,
      'HEAL_LOCATOR_NOT_IN_FILE',
      `The broken locator is no longer in ${path}; someone may have changed it already.`,
      { path },
    ),
  unsafeLocator: () =>
    new AppException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'HEAL_UNSAFE_LOCATOR',
      'That locator is not a single Playwright locator call, so it will not be written to the repository.',
    ),
  notApplied: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'HEAL_NOT_APPLIED',
      'Open a pull request for this fix before verifying it.',
    ),
  githubFailed: (reason: string) =>
    new AppException(
      HttpStatus.BAD_GATEWAY,
      'HEAL_GITHUB_FAILED',
      `GitHub refused the request: ${reason}`,
    ),
  aiFailed: (reason: string) =>
    new AppException(HttpStatus.BAD_GATEWAY, 'HEAL_AI_FAILED', reason),
};
