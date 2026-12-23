import { Inject, Injectable } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { authConfig, type AuthConfig } from '../../config/auth.config';
import type { IssuedSession } from './services/session.service';

/** The only place that knows how the session travels over HTTP (httpOnly cookie). */
@Injectable()
export class SessionCookie {
  constructor(@Inject(authConfig.KEY) private readonly cfg: AuthConfig) {}

  read(req: Request): string | undefined {
    return (req.cookies as Record<string, string | undefined> | undefined)?.[
      this.cfg.sessionCookie
    ];
  }

  /** "Keep me signed in" → persistent cookie until expiry; otherwise it ends with the browser session. */
  write(res: Response, session: IssuedSession): void {
    res.cookie(this.cfg.sessionCookie, session.token, {
      ...this.options(),
      ...(session.remember ? { expires: session.expires } : {}),
    });
  }

  clear(res: Response): void {
    res.clearCookie(this.cfg.sessionCookie, this.options());
  }

  readAdmin(req: Request): string | undefined {
    return (req.cookies as Record<string, string | undefined> | undefined)?.[
      this.cfg.adminSessionCookie
    ];
  }

  /** The admin site's cookie: always ends with the browser session. */
  writeAdmin(res: Response, session: IssuedSession): void {
    res.cookie(this.cfg.adminSessionCookie, session.token, this.options());
  }

  clearAdmin(res: Response): void {
    res.clearCookie(this.cfg.adminSessionCookie, this.options());
  }

  readSsoState(req: Request): string | undefined {
    return (req.cookies as Record<string, string | undefined> | undefined)?.[
      this.cfg.ssoStateCookie
    ];
  }

  writeSsoState(res: Response, nonce: string): void {
    res.cookie(this.cfg.ssoStateCookie, nonce, {
      ...this.options(),
      maxAge: this.cfg.ssoStateTtlMs,
    });
  }

  clearSsoState(res: Response): void {
    res.clearCookie(this.cfg.ssoStateCookie, this.options());
  }

  private options(): CookieOptions {
    const sameSite =
      process.env.COOKIE_SAME_SITE === 'none' && this.cfg.secureCookie
        ? 'none'
        : 'lax';
    return {
      httpOnly: true,
      secure: this.cfg.secureCookie,
      sameSite,
      path: '/',
    };
  }
}
