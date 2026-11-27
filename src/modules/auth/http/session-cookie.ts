import { Inject, Injectable } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { authConfig, type AuthConfig } from '../../../config/auth.config';
import type { IssuedSession } from '../services/session.service';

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

  private options(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.cfg.secureCookie,
      sameSite: 'lax',
      path: '/',
    };
  }
}
