import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app.exception';

export const McpErrors = {
  disabled: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'MCP_DISABLED',
      'The MCP server is turned off for this workspace. An admin can turn it on in Settings → MCP Server.',
    ),
  scopeRequired: () =>
    new AppException(
      HttpStatus.FORBIDDEN,
      'INSUFFICIENT_TOKEN_SCOPE',
      'API token needs an MCP scope (mcp:read, mcp:run or mcp:write).',
    ),
  creatorNotMember: () =>
    new AppException(
      HttpStatus.UNAUTHORIZED,
      'INVALID_API_TOKEN',
      'The person who created this API token is no longer a member of the workspace.',
    ),
  memberNotFound: (who: string) =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'MEMBER_NOT_FOUND',
      `No workspace member matches "${who}". Use an email address, "me" or "none".`,
    ),
  ambiguous: (what: string, ref: string, options: string[]) =>
    new AppException(
      HttpStatus.BAD_REQUEST,
      'AMBIGUOUS_REFERENCE',
      `More than one ${what} matches "${ref}". Use one of these ids: ${options.slice(0, 10).join(', ')}.`,
    ),
  notFound: (what: string, ref: string) =>
    new AppException(
      HttpStatus.NOT_FOUND,
      'NOT_FOUND',
      `No ${what} matches "${ref}".`,
    ),
  methodNotAllowed: () =>
    new AppException(
      HttpStatus.METHOD_NOT_ALLOWED,
      'METHOD_NOT_ALLOWED',
      'This MCP server is stateless: send requests with POST.',
    ),
};
