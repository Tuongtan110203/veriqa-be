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
};
