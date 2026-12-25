import { Logger } from '@nestjs/common';
import { totalmem } from 'node:os';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from 'playwright-core';
import type { VisualConfig } from '../../config/visual.config';
import { type CaptureLogin, CaptureError } from './page-capturer';
import { assertAllowedUrl } from './url-guard';

/** What every browser Veriqa drives needs: visual checks (phase 9) and the explorer (phase 10). */

/**
 * How many browsers one feature may have open at once. One needs several hundred MB: a small server
 * (2 GB) gets only one, so the API itself does not run out of memory.
 */
export const MAX_BROWSERS = totalmem() < 3 * 1024 ** 3 ? 1 : 2;

export const NAV_TIMEOUT = 30_000;
const SETTLE_TIMEOUT = 10_000;
const USERNAME_FIELDS = [
  'input[type=email]',
  'input[autocomplete=username]',
  'input[name*=user i]',
  'input[name*=email i]',
  'input[name*=login i]',
  'input[id*=user i]',
  'input[id*=email i]',
  'input[type=text]',
].join(',');
const log = new Logger('Browser');

export const shortError = (e: unknown) => {
  const text = (e instanceof Error ? e.message : String(e)).split('\n')[0];
  if (text.includes('ERR_BLOCKED_BY_CLIENT'))
    return 'Veriqa does not open addresses on private networks.';
  if (text.includes('ERR_NAME_NOT_RESOLVED'))
    return 'The address could not be found.';
  if (text.includes('ERR_CONNECTION_REFUSED'))
    return 'The site refused the connection.';
  if (/Timeout \d+ms exceeded/.test(text))
    return 'The page took too long to load.';
  return text.slice(0, 300);
};

export async function launchBrowser(config: VisualConfig): Promise<Browser> {
  try {
    return await chromium.launch({
      headless: true,
      channel: config.browserChannel ?? undefined,
      executablePath: config.browserPath ?? undefined,
    });
  } catch (e) {
    log.error(`Browser did not start — ${shortError(e)}`);
    throw new CaptureError(
      'The browser could not be started on the server. Install it with "npx playwright-core install chromium".',
    );
  }
}

/** Every request the page makes (redirects, images, scripts) is checked, not only the first address. */
export async function guardRequests(
  context: BrowserContext,
  allowPrivate: boolean,
) {
  const verdict = new Map<string, boolean>();
  await context.route('**/*', async (route) => {
    const raw = route.request().url();
    if (/^(data|blob|about):/.test(raw)) return route.continue();
    let host = '';
    try {
      host = new URL(raw).host;
      let ok = verdict.get(host);
      if (ok === undefined) {
        ok = await assertAllowedUrl(raw, allowPrivate)
          .then(() => true)
          .catch(() => false);
        verdict.set(host, ok);
      }
      return ok ? await route.continue() : await route.abort('blockedbyclient');
    } catch {
      return route.abort('failed').catch(() => undefined);
    }
  });
}

export async function signIn(
  page: Page,
  login: CaptureLogin,
  passwordField: string,
) {
  try {
    await page.goto(login.url, { waitUntil: 'domcontentloaded' });
    const password = page.locator(passwordField).first();
    await password.waitFor({ state: 'visible', timeout: 15_000 });
    // the form is visible before the page's scripts have run; what is typed earlier is wiped by them
    await settle(page);
    const user = page
      .locator(login.usernameSelector ?? USERNAME_FIELDS)
      .first();
    await fillSteady(page, user, login.username);
    await fillSteady(page, password, login.password);
    if (login.submitSelector)
      await page.locator(login.submitSelector).first().click();
    else await password.press('Enter');
  } catch (e) {
    throw new CaptureError(
      `Could not fill in the sign-in page (${shortError(e)}). Check the address and the field selectors.`,
    );
  }
  await settle(page);
  // still asking for a password: the site did not let us in
  const stillThere = await page
    .locator(passwordField)
    .first()
    .waitFor({ state: 'hidden', timeout: 10_000 })
    .then(() => false)
    .catch(() => true);
  if (stillThere) {
    // what the site itself says (wrong password, too many attempts, verify your email…)
    const said = (
      await page
        .locator(
          '[role=alert],[aria-live=assertive],[class*=error i],[class*=alert i],[class*=invalid i]',
        )
        .allInnerTexts()
        .catch(() => [] as string[])
    )
      // an SVG icon has no innerText
      .map((x) => (x ?? '').replace(/\s+/g, ' ').trim())
      .find((x) => x.length > 0);
    throw new CaptureError(
      `Sign-in failed: the site still shows the password field${said ? ` and says "${said.slice(0, 160)}"` : ''}. Check the user name and password.`,
    );
  }
}

/** Types a value and makes sure it is still there a moment later (a late script may clear it). */
async function fillSteady(page: Page, field: Locator, value: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await field.fill(value);
    await page.waitForTimeout(250);
    if ((await field.inputValue()) === value) return;
  }
  throw new Error('the field keeps being cleared by the page');
}

/** Waits for the network to go quiet, but a page that never does is still used. */
export function settle(page: Page, timeout = SETTLE_TIMEOUT) {
  return page
    .waitForLoadState('networkidle', { timeout })
    .catch(() => undefined);
}
