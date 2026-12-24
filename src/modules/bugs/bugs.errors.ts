import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const BugErrors = {
  notFound: () =>
    new AppException(HttpStatus.NOT_FOUND, 'BUG_NOT_FOUND', 'Bug not found.'),
  commentNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'BUG_COMMENT_NOT_FOUND',
      'Comment not found.',
    ),
  sourceNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'BUG_SOURCE_NOT_FOUND',
      'The test, result or failure to link was not found in this project.',
    ),
  titleRequired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'BUG_TITLE_REQUIRED',
      'Give the bug a title.',
    ),
  assigneeNotMember: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'BUG_ASSIGNEE_NOT_MEMBER',
      'The assignee is not a member of this workspace.',
    ),
  attachmentNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'BUG_ATTACHMENT_NOT_FOUND',
      'Attachment not found.',
    ),
  fileRequired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'BUG_FILE_REQUIRED',
      'Choose a file to upload.',
    ),
  unsupportedFile: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'BUG_UNSUPPORTED_FILE',
      'This file type is not supported. Use images, videos, PDF, text, log, CSV, JSON, HAR or ZIP files.',
    ),
  tooManyAttachments: (max: number) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'BUG_TOO_MANY_ATTACHMENTS',
      `A bug can hold up to ${max} files.`,
    ),
  notAllowed: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'BUG_DELETE_NOT_ALLOWED',
      'Only the person who created it or an admin can delete this.',
    ),
  jiraNotConnected: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'JIRA_NOT_CONNECTED',
      'Connect Jira for this project first (Settings → Jira & Linear): site URL, project key, email and API token.',
    ),
  jiraFailed: (message: string) =>
    new AppException(HttpStatus.BAD_GATEWAY, 'JIRA_FAILED', message),
  jiraWrongProject: (projectKey: string) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'JIRA_WRONG_PROJECT',
      `Only issues of the connected Jira project ${projectKey} can be imported.`,
    ),
  notFromJira: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'BUG_NOT_FROM_JIRA',
      'This bug is not linked to a Jira issue.',
    ),
};
