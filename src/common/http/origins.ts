import type { NextFunction, Request, Response } from 'express';

/** "https://a.com, https://b.com/" → ['https://a.com', 'https://b.com'] (no trailing slash, no blanks). */
export function parseOrigins(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/** Origins the browser FE may call from: CORS_ORIGIN, one or several separated by commas. */
export function corsOrigins(): string[] {
  const list = parseOrigins(process.env.CORS_ORIGIN);
  return list.length ? list : ['http://localhost:3000'];
}

/**
 * Pages that may send a signed-in write: the FE origins plus Veriqa's own pages
 * (the product, the admin site behind its proxy, and the API's own consent page).
 */
export function trustedOrigins(): Set<string> {
  const own = [process.env.APP_URL, process.env.ADMIN_URL, process.env.API_URL]
    .map((u) => {
      try {
        return u ? new URL(u).origin : null;
      } catch {
        return null;
      }
    })
    .filter((o): o is string => !!o);
  return new Set([...corsOrigins(), ...own]);
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF check that does not depend on SameSite: with COOKIE_SAME_SITE=none the browser
 * sends the session cookie from any site, so a write that carries a Veriqa cookie must come
 * from a trusted page. Browsers always send Origin on such requests; server-to-server calls
 * (CI ingest, webhooks, MCP clients) send no cookie or no Origin and pass untouched.
 */
export function crossSiteWriteGuard(
  trusted: Set<string>,
  cookieNames: string[],
) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.headers.origin;
    if (!origin || trusted.has(origin)) return next();
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    if (!cookieNames.some((name) => cookies[name])) return next();
    res.status(403).json({
      success: false,
      error: {
        code: 'CROSS_SITE_REQUEST',
        message: 'This request came from a page Veriqa does not trust.',
        path: req.originalUrl,
        timestamp: new Date().toISOString(),
      },
    });
  };
}
