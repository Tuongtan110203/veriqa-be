import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const PrErrors = {
  badSignature: () =>
    new AppException(
      HttpStatus.UNAUTHORIZED,
      'WEBHOOK_SIGNATURE_INVALID',
      'The signature does not match.',
    ),
  notFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'PR_NOT_FOUND',
      'Pull request not found.',
    ),
  proposalNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'PR_PROPOSAL_NOT_FOUND',
      'Proposed test not found.',
    ),
  repoNotConnected: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'PR_REPO_NOT_CONNECTED',
      'Connect the project to a GitHub repository first (Executions → Connect CI).',
    ),
  notAnalyzed: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'PR_NOT_ANALYZED',
      'Analyze the pull request first.',
    ),
  noScripts: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'PR_NO_SCRIPTS',
      'None of the affected tests has a script Veriqa can run. Run your full suite instead.',
    ),
  githubFailed: (reason: string) =>
    new AppException(
      HttpStatus.BAD_GATEWAY,
      'PR_GITHUB_FAILED',
      `GitHub refused the request: ${reason}`,
    ),
  aiFailed: (reason: string) =>
    new AppException(HttpStatus.BAD_GATEWAY, 'PR_AI_FAILED', reason),
  serviceNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'SERVICE_NOT_FOUND',
      'Service not found.',
    ),
  serviceNameTaken: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'SERVICE_NAME_TAKEN',
      'Another service of this project has that name.',
    ),
  servicePlaceTaken: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'SERVICE_PLACE_TAKEN',
      'Another service already uses this repository and folder.',
    ),
  serviceTokenRequired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'SERVICE_TOKEN_REQUIRED',
      'Give a token that can read this repository, or connect the workspace to GitHub.',
    ),
  dependencyNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'DEPENDENCY_NOT_FOUND',
      'Dependency not found.',
    ),
  dependencyExists: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'DEPENDENCY_EXISTS',
      'This dependency is already declared.',
    ),
  changeSetSelf: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'CHANGE_SET_SELF',
      'Pick another pull request to group this one with.',
    ),
  dependencySelf: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'DEPENDENCY_SELF',
      'A service cannot depend on itself.',
    ),
};
