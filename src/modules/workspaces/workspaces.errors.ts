import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';
import type { MemberRole } from './roles';

/** Error factory for workspaces, members and invitations. */
export const WorkspaceErrors = {
  /** Also used when the caller isn't a member — never reveal that a workspace exists. */
  notFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'WORKSPACE_NOT_FOUND',
      'Workspace not found.',
    ),
  insufficientRole: (min: MemberRole) =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'INSUFFICIENT_ROLE',
      `This action needs the ${min} role or higher.`,
    ),
  memberNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'MEMBER_NOT_FOUND',
      'Member not found.',
    ),
  cannotManageMember: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'CANNOT_MANAGE_MEMBER',
      'You can only change or remove members with a lower role than yours.',
    ),
  ownerCannotLeave: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'OWNER_CANNOT_LEAVE',
      'The owner cannot leave the workspace. Delete it, or transfer ownership first.',
    ),
  alreadyMember: () =>
    new AppException(
      HttpStatus.CONFLICT,
      'ALREADY_MEMBER',
      'This person is already a member.',
    ),
  invitationNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'INVITATION_NOT_FOUND',
      'Invitation not found.',
    ),
  invitationInvalid: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'INVITATION_INVALID',
      'This invitation has expired, was revoked or was already used.',
    ),
  invitationEmailMismatch: (email: string) =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'INVITATION_EMAIL_MISMATCH',
      `This invitation was sent to ${email}. Sign in with that email to accept it.`,
    ),
  logoRequired: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'FILE_REQUIRED',
      'Choose an image for the logo.',
    ),
  logoUnsupported: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'UNSUPPORTED_IMAGE',
      'The logo must be a PNG, JPEG or WebP image.',
    ),
  logoNotFound: () =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'LOGO_NOT_FOUND',
      'This workspace has no logo.',
    ),
};
