import { Injectable } from '@nestjs/common';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

/** Port: one-way password hashing. Services depend on this; AuthModule binds the adapter. */
export abstract class PasswordHasher {
  abstract hash(password: string): Promise<string>;
  abstract verify(password: string, stored: string): Promise<boolean>;
  /** Burns the same time as verify() — used when the account doesn't exist (no timing leak). */
  abstract verifyDummy(password: string): Promise<false>;
}

const scryptAsync = promisify(scrypt) as (
  pw: string,
  salt: Buffer,
  keylen: number,
  opts: object,
) => Promise<Buffer>;

/**
 * Adapter: Node's built-in scrypt (no native deps). Stored as "scrypt$N$r$p$salt$hash" so
 * parameters can be raised later without breaking existing hashes.
 * N=2^15 keeps login ~100 ms on a laptop; raise N for production hardware.
 */
@Injectable()
export class ScryptPasswordHasher extends PasswordHasher {
  private static readonly params = {
    N: 2 ** 15,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  };
  private dummy?: Promise<string>;

  async hash(password: string): Promise<string> {
    const { N, r, p } = ScryptPasswordHasher.params;
    const salt = randomBytes(16);
    const key = await scryptAsync(
      password.normalize('NFKC'),
      salt,
      32,
      ScryptPasswordHasher.params,
    );
    return [
      'scrypt',
      N,
      r,
      p,
      salt.toString('base64url'),
      key.toString('base64url'),
    ].join('$');
  }

  async verify(password: string, stored: string): Promise<boolean> {
    const [algo, N, r, p, salt, hash] = stored.split('$');
    if (algo !== 'scrypt' || !salt || !hash) return false;
    const expected = Buffer.from(hash, 'base64url');
    const key = await scryptAsync(
      password.normalize('NFKC'),
      Buffer.from(salt, 'base64url'),
      expected.length,
      {
        N: Number(N),
        r: Number(r),
        p: Number(p),
        maxmem: ScryptPasswordHasher.params.maxmem,
      },
    );
    return timingSafeEqual(key, expected);
  }

  async verifyDummy(password: string): Promise<false> {
    this.dummy ??= this.hash(randomBytes(16).toString('hex'));
    await this.verify(password, await this.dummy);
    return false;
  }
}
