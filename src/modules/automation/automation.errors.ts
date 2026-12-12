import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const AutomationErrors = {
  scriptNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'SCRIPT_NOT_FOUND',
      'Script not found.',
    ),
  jobNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'SCRIPT_JOB_NOT_FOUND',
      'Script generation not found.',
    ),
  caseNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'SCRIPT_CASE_NOT_FOUND',
      'One of the test cases was not found in this project.',
    ),
  pathTaken: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'SCRIPT_PATH_TAKEN',
      'This project already has a script at that path.',
    ),
  notApproved: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'SCRIPT_NOT_APPROVED',
      'Approve the script before opening a pull request.',
    ),
  repoNotConnected: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'SCRIPT_REPO_NOT_CONNECTED',
      'Connect the project to a GitHub repository first (Executions → Connect CI).',
    ),
  repoChanged: (path: string) =>
    new AppException(
      HttpStatus.CONFLICT,
      'SCRIPT_REPO_CHANGED',
      `${path} was changed in the repository since this script was written. Generate it again so nothing is overwritten.`,
      { path },
    ),
  workflowNoSpecInput: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'SCRIPT_WORKFLOW_NO_SPEC_INPUT',
      'The CI workflow does not accept a "spec" input yet. Add it to the workflow file to run a single script.',
    ),
  notInRepo: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'SCRIPT_NOT_IN_REPO',
      'The script is not in the repository yet. Open a pull request first.',
    ),
  githubFailed: (reason: string) =>
    new AppException(
      HttpStatus.BAD_GATEWAY,
      'SCRIPT_GITHUB_FAILED',
      `GitHub refused the request: ${reason}`,
    ),
};
