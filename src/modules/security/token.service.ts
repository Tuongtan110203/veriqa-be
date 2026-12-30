import { Inject, Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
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
  | 'run_share'
  | 'evidence_upload'
  | 'mfa_ticket'
  | 'mfa_recovery';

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

  /** Signed JWT (HS256, own key derived from AUTH_SECRET). `exp` is in seconds since the epoch. */
  signJwt(claims: { sub: string; sid: string; exp: number }): string {
    const head = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString(
      'base64url',
    );
    const body = Buffer.from(
      JSON.stringify({ ...claims, iat: Math.floor(Date.now() / 1000) }),
    ).toString('base64url');
    return `${head}.${body}.${this.jwtSignature(`${head}.${body}`)}`;
  }

  /** The claims of a JWT with a valid signature, `alg: HS256` and a future `exp`; otherwise null. */
  verifyJwt(token: string): { sub: string; sid: string; exp: number } | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [head, body, sig] = parts;
    try {
      const header = JSON.parse(
        Buffer.from(head, 'base64url').toString('utf8'),
      ) as { alg?: string };
      if (header.alg !== 'HS256') return null;
      const a = Buffer.from(this.jwtSignature(`${head}.${body}`));
      const b = Buffer.from(sig);
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
      const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
        sub?: unknown;
        sid?: unknown;
        exp?: unknown;
      };
      if (
        typeof c.sub !== 'string' ||
        typeof c.sid !== 'string' ||
        typeof c.exp !== 'number' ||
        c.exp * 1000 <= Date.now()
      )
        return null;
      return { sub: c.sub, sid: c.sid, exp: c.exp };
    } catch {
      return null;
    }
  }

  private jwtSignature(input: string): string {
    return createHmac('sha256', `jwt:${this.cfg.secret}`)
      .update(input)
      .digest('base64url');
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
