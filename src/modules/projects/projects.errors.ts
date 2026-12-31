import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const ProjectErrors = {
  /** Also used when the caller isn't a member of the project's workspace. */
  notFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'PROJECT_NOT_FOUND',
      'Project not found.',
    ),
  keyTaken: (key: string) =>
    new AppException(
      HttpStatus.CONFLICT,
      'PROJECT_KEY_TAKEN',
      `Another project in this workspace already uses the key ${key}.`,
    ),
  ownerNotMember: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'OWNER_NOT_MEMBER',
      'The project owner must be a member of the workspace.',
    ),
  memberNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'PROJECT_MEMBER_NOT_FOUND',
      'That person is not a member of this workspace.',
    ),
  roleFixed: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'PROJECT_ROLE_FIXED',
      'Workspace owners and admins have the same role in every project.',
    ),
  avatarMissing: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'PROJECT_AVATAR_MISSING',
      'Choose an image file to upload.',
    ),
  invalidAvatarType: () =>
    new AppException(
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      'INVALID_PROJECT_AVATAR_TYPE',
      'Upload a PNG, JPG, WEBP, or GIF image.',
    ),
  avatarNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'PROJECT_AVATAR_NOT_FOUND',
      'Project image not found.',
    ),
  /** A test plan, shared step, environment … that is not in this project. */
  qaNotFound: (what: string) =>
    new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', `${what} not found.`),
  /** Jira or Linear is not set up, or refused the issue. */
  issueTracker: (message: string) =>
    new AppException(HttpStatus.BAD_REQUEST, 'BAD_REQUEST', message),
  issueAlreadyLinked: (key: string) =>
    new AppException(
      HttpStatus.CONFLICT,
      'BUG_ALREADY_LINKED',
      `This bug is already linked to ${key}; pushing again would create a second issue.`,
      { key },
    ),
};
