import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

/** Error codes of RFC 6749 / 7591: clients switch on them, so the protocol endpoints keep them as is. */
export type OAuthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'unsupported_grant_type'
  | 'invalid_redirect_uri'
  | 'invalid_client_metadata';

export class OAuthProtocolError extends Error {
  constructor(
    readonly code: OAuthErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const OAuthErrors = {
  unknownClient: () =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'OAUTH_CLIENT_INVALID',
      'This sign-in link is not valid: unknown application or return address.',
    ),
  notAllowed: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'OAUTH_NOT_ALLOWED',
      'Only an admin of a workspace with the MCP server turned on can connect an application to it.',
    ),
};
