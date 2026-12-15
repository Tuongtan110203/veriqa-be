import { Inject, Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
} from 'node:crypto';
import { authConfig, type AuthConfig } from '../../config/auth.config';

/** Where a stored hash is used — part of the HMAC input so a hash from one scope can't match another. */
export type TokenScope =
  | 'session'
  | 'otp'
  | 'reset'
  | 'invite'
  | 'api_token'
  | 'oauth_state'
  | 'oauth_code'
  | 'oauth_refresh'
  | 'sso_state'
  | 'run_share';

/**
 * Random secrets + keyed hashing + symmetric encryption for stored credentials.
 */
@Injectable()
export class TokenService {
  private readonly aesKey: Buffer;

  constructor(@Inject(authConfig.KEY) private readonly cfg: AuthConfig) {
    this.aesKey = createHash('sha256').update(cfg.secret).digest();
  }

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

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.aesKey, iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
  }

  decrypt(payload: string): string {
    const [ivB64, tagB64, dataB64] = payload.split('.');
    if (!ivB64 || !tagB64 || !dataB64) {
      throw new Error('Malformed encrypted secret');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.aesKey,
      Buffer.from(ivB64, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }
}
