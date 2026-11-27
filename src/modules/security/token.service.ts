import { Inject, Injectable } from '@nestjs/common';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { authConfig, type AuthConfig } from '../../config/auth.config';

/** Where a stored hash is used — part of the HMAC input so a hash from one scope can't match another. */
export type TokenScope = 'session' | 'otp' | 'reset' | 'invite';

/**
 * Random secrets + keyed hashing. Only HMACs of session tokens, codes and reset links are
 * stored, so a DB leak alone can't be used to sign in or reset passwords.
 */
@Injectable()
export class TokenService {
  constructor(@Inject(authConfig.KEY) private readonly cfg: AuthConfig) {}

  /** 256-bit opaque token for cookies and links. */
  random(): string {
    return randomBytes(32).toString('base64url');
  }

  /** 6-digit one-time code. */
  otp(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  hash(scope: TokenScope, value: string): string {
    return createHmac('sha256', this.cfg.secret)
      .update(`${scope}:${value}`)
      .digest('hex');
  }
}
