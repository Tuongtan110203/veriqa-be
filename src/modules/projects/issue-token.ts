import type { TokenService } from '../security/token.service';

/**
 * Jira / Linear API tokens are stored encrypted (AES-GCM, like the GitHub and Slack secrets) with this prefix.
 * A value without it is a token saved before encryption: still readable, and encrypted at the next boot.
 */
export const ISSUE_TOKEN_PREFIX = 'enc:';

export const sealIssueToken = (tokens: TokenService, plain: string) =>
  plain ? `${ISSUE_TOKEN_PREFIX}${tokens.encrypt(plain)}` : '';

export const openIssueToken = (tokens: TokenService, stored: string) =>
  stored.startsWith(ISSUE_TOKEN_PREFIX)
    ? tokens.decrypt(stored.slice(ISSUE_TOKEN_PREFIX.length))
    : stored;
