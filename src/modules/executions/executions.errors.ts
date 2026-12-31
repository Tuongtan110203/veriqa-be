import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';
import type { WorkflowPart } from './workflow-setup';

export const ExecutionErrors = {
  /** Also used when the run belongs to another project. */
  runNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'RUN_NOT_FOUND',
      'Test run not found.',
    ),
  /** Also used when the result belongs to another run. */
  resultNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'RESULT_NOT_FOUND',
      'This test is not part of the run.',
    ),
  stepNotFound: () =>
    new AppException(HttpStatus.NOT_FOUND, 'STEP_NOT_FOUND', 'Step not found.'),
  attachmentNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'ATTACHMENT_NOT_FOUND',
      'Attachment not found.',
    ),
  commentNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'COMMENT_NOT_FOUND',
      'Comment not found.',
    ),
  noCases: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'RUN_HAS_NO_CASES',
      'Pick at least one test case for the run.',
    ),
  tooManyCases: (max: number) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'RUN_TOO_MANY_CASES',
      `A run can hold at most ${max} test cases.`,
      { max },
    ),
  assigneeNotMember: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'ASSIGNEE_NOT_MEMBER',
      'The assignee must be a member of the workspace.',
    ),
  /** Completed / cancelled runs are read-only until reopened. */
  runClosed: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'RUN_CLOSED',
      'This run is completed. Reopen it to change results.',
    ),
  runNotClosed: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'RUN_NOT_CLOSED',
      'This run is still in progress.',
    ),
  notManual: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'RUN_NOT_MANUAL',
      'Automated runs are filled by the CI reporter and cannot be edited here.',
    ),
  notAutomated: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'RUN_NOT_AUTOMATED',
      'Only automated runs accept CI reporter results.',
    ),
  nothingToRerun: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'NOTHING_TO_RERUN',
      'No tests in this run have the chosen statuses.',
    ),
  fileRequired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'FILE_REQUIRED',
      'Choose a file to upload.',
    ),
  junitInvalid: (file: string, reason: string) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'JUNIT_INVALID',
      `"${file}" is not a JUnit XML report: ${reason}.`,
      { file, reason },
    ),
  junitEmpty: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'JUNIT_EMPTY',
      'The report contains no tests. Did the tests run before it was written?',
    ),
  junitTooManyTests: (max: number) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'JUNIT_TOO_MANY_TESTS',
      `One upload can hold at most ${max} tests. Send the files in several uploads.`,
      { max },
    ),
  junitTooLarge: (maxBytes: number) =>
    new AppException(
      HttpStatus.PAYLOAD_TOO_LARGE,
      'JUNIT_TOO_LARGE',
      `The files of one upload can be at most ${maxBytes / 1024 / 1024} MB together.`,
      { maxBytes },
    ),
  unsupportedFile: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'UNSUPPORTED_FILE',
      'Upload an image, video, PDF, text/log, JSON, HAR or ZIP file.',
    ),
  /** Also used for a link that never existed. */
  uploadLinkInvalid: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'UPLOAD_LINK_INVALID',
      'This upload link has expired or was already used. Ask for a new one.',
    ),
  tooManyAttachments: (max: number) =>
    new AppException(
      HttpStatus.CONFLICT,
      'TOO_MANY_ATTACHMENTS',
      `A test can have at most ${max} attachments.`,
      { max },
    ),
  notYourRun: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'NOT_YOUR_RUN',
      'Only the person who created the run or an admin can delete it.',
    ),
  ciNotConnected: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'CI_NOT_CONNECTED',
      'No GitHub CI connection is configured for this project.',
    ),
  ciTokenRequired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'CI_TOKEN_REQUIRED',
      'Connect your GitHub account or provide a Personal Access Token.',
    ),
  githubNotConnected: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'GITHUB_NOT_CONNECTED',
      'GitHub is not connected for this workspace yet.',
    ),
  oauthNotConfigured: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'GITHUB_OAUTH_NOT_CONFIGURED',
      'GitHub OAuth is not configured on this server (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET missing).',
    ),
  invalidOAuthState: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'INVALID_OAUTH_STATE',
      'GitHub authorization state is invalid or expired. Please try again.',
    ),
  workflowExists: (path: string, missing: WorkflowPart[]) =>
    new AppException(
      HttpStatus.CONFLICT,
      'WORKFLOW_EXISTS',
      missing.length
        ? `${path} already exists and was not changed. Add the missing lines to it yourself.`
        : `${path} already exists and has everything Veriqa needs.`,
      { path, missing },
    ),
  workflowInputMissing: (workflow: string) =>
    new AppException(
      HttpStatus.CONFLICT,
      'WORKFLOW_INPUT_MISSING',
      `${workflow} cannot run chosen tests yet: it has no grep input. Add it to the workflow first (CI settings → Setup workflow PR shows the lines).`,
    ),
  ciSelectionEmpty: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'CI_SELECTION_EMPTY',
      'This selection has no automated test cases.',
    ),
  ciSelectionMixed: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'CI_SELECTION_MIXED',
      'Choose a tag in the code, or suites and tags of Veriqa, not both.',
    ),
  ciSelectionTooLarge: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'CI_SELECTION_TOO_LARGE',
      'Too many tests for one selection. Choose fewer suites or tags, or run the whole workflow.',
    ),
  githubError: (message: string) =>
    new AppException(HttpStatus.BAD_GATEWAY, 'GITHUB_API_ERROR', message),
  notYourAttachment: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'NOT_YOUR_ATTACHMENT',
      'Only the person who uploaded the file or an admin can delete it.',
    ),
  runGroupNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'RUN_GROUP_NOT_FOUND',
      'Run group not found.',
    ),
  runGroupKind: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'RUN_GROUP_KIND',
      'Manual runs and CI runs have groups of their own: choose a group of the same kind.',
    ),
  runGroupCycle: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'RUN_GROUP_CYCLE',
      'A run group cannot be moved inside itself or its own subgroup.',
    ),
  notYourComment: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'NOT_YOUR_COMMENT',
      'Only the author (or an admin, for deleting) can change this comment.',
    ),
};
