import { Inject, Injectable, Logger } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from 'playwright-core';
import { visualConfig } from '../../config/visual.config';
import {
  type CaptureJob,
  CaptureError,
  type CaptureOutcome,
  type CaptureTarget,
  PageCapturer,
} from './page-capturer';
import { assertAllowedUrl } from './url-guard';

const NAV_TIMEOUT = 30_000;
const SETTLE_TIMEOUT = 10_000;
const JOB_TIMEOUT = 5 * 60_000;
const VIEWPORT_HEIGHT = 900;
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

const short = (e: unknown) => {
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

/** Same site and path; the query and fragment do not make it another page. */
function sameAddress(a: string, b: string) {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    const path = (u: URL) => u.pathname.replace(/\/+$/, '') || '/';
    return x.origin === y.origin && path(x) === path(y);
  } catch {
    return false;
  }
}

@Injectable()
export class PlaywrightPageCapturer extends PageCapturer {
  private readonly log = new Logger(PlaywrightPageCapturer.name);

  constructor(
    @Inject(visualConfig.KEY)
    private readonly config: ConfigType<typeof visualConfig>,
  ) {
    super();
  }

  async capture(
    job: CaptureJob,
    onShot: (outcome: CaptureOutcome) => Promise<void>,
  ) {
    const browser = await this.launch();
    const timer = setTimeout(() => void browser.close(), JOB_TIMEOUT);
    try {
      const context = await browser.newContext({
        viewport: { width: 1366, height: VIEWPORT_HEIGHT },
        acceptDownloads: false,
        serviceWorkers: 'block',
        permissions: [],
      });
      await this.guardRequests(context);
      const page = await context.newPage();
      page.setDefaultTimeout(NAV_TIMEOUT);

      const passwordField =
        job.login?.passwordSelector ?? 'input[type=password]';
      const visit = async (target: CaptureTarget, guard: string | null) => {
        if (!browser.isConnected())
          throw new CaptureError('The check took too long and was stopped.');
        try {
          await onShot({ target, png: await this.shoot(page, target, guard) });
        } catch (e) {
          await onShot({ target, error: short(e) });
        }
      };

      // pages a visitor sees before signing in (the login page) are captured first, as that visitor
      for (const target of job.targets.filter((t) => !t.signedIn))
        await visit(target, null);
      const signedIn = job.targets.filter((t) => t.signedIn);
      // a job with no pages at all only tries the sign-in
      if (job.login && (signedIn.length || !job.targets.length))
        await this.signIn(page, job.login, passwordField);
      for (const target of signedIn)
        await visit(target, job.login ? passwordField : null);
    } catch (e) {
      if (e instanceof CaptureError) throw e;
      throw new CaptureError(`The browser stopped: ${short(e)}`);
    } finally {
      clearTimeout(timer);
      await browser.close().catch(() => undefined);
    }
  }

  private async launch(): Promise<Browser> {
    try {
      return await chromium.launch({
        headless: true,
        channel: this.config.browserChannel ?? undefined,
        executablePath: this.config.browserPath ?? undefined,
      });
    } catch (e) {
      this.log.error(`Browser did not start — ${short(e)}`);
      throw new CaptureError(
        'The browser could not be started on the server. Install it with "npx playwright-core install chromium".',
      );
    }
  }

  /** Every request the page makes (redirects, images, scripts) is checked, not only the first address. */
  private async guardRequests(context: BrowserContext) {
    const verdict = new Map<string, boolean>();
    await context.route('**/*', async (route) => {
      const raw = route.request().url();
      if (/^(data|blob|about):/.test(raw)) return route.continue();
      let host = '';
      try {
        host = new URL(raw).host;
        let ok = verdict.get(host);
        if (ok === undefined) {
          ok = await assertAllowedUrl(raw, this.config.allowPrivateHosts)
            .then(() => true)
            .catch(() => false);
          verdict.set(host, ok);
        }
        return ok
          ? await route.continue()
          : await route.abort('blockedbyclient');
      } catch {
        return route.abort('failed').catch(() => undefined);
      }
    });
  }

  private async signIn(
    page: Page,
    login: NonNullable<CaptureJob['login']>,
    passwordField: string,
  ) {
    try {
      await page.goto(login.url, { waitUntil: 'domcontentloaded' });
      const password = page.locator(passwordField).first();
      await password.waitFor({ state: 'visible', timeout: 15_000 });
      // the form is visible before the page's scripts have run; what is typed earlier is wiped by them
      await this.settle(page);
      const user = page
        .locator(login.usernameSelector ?? USERNAME_FIELDS)
        .first();
      await this.fillSteady(page, user, login.username);
      await this.fillSteady(page, password, login.password);
      if (login.submitSelector)
        await page.locator(login.submitSelector).first().click();
      else await password.press('Enter');
    } catch (e) {
      throw new CaptureError(
        `Could not fill in the sign-in page (${short(e)}). Check the address and the field selectors.`,
      );
    }
    await this.settle(page);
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
  private async fillSteady(page: Page, field: Locator, value: string) {
    for (let attempt = 0; attempt < 5; attempt++) {
      await field.fill(value);
      await page.waitForTimeout(250);
      if ((await field.inputValue()) === value) return;
    }
    throw new Error('the field keeps being cleared by the page');
  }

  private async shoot(
    page: Page,
    target: CaptureTarget,
    passwordField: string | null,
  ) {
    await page.setViewportSize({
      width: target.width,
      height: VIEWPORT_HEIGHT,
    });
    const response = await page.goto(target.url, {
      waitUntil: 'domcontentloaded',
    });
    // an error page is not what the site looks like: say so instead of keeping it as a baseline
    if (response && response.status() >= 400)
      throw new Error(`The page answered with status ${response.status()}.`);
    await this.settle(page);
    if (target.waitMs) await page.waitForTimeout(target.waitMs);
    // A password field only means we were sent away when we did not end up on the page we asked for:
    // a page that has one itself (the login page, change password) is what it is.
    if (
      passwordField &&
      !sameAddress(page.url(), target.url) &&
      (await page.locator(passwordField).first().isVisible())
    )
      throw new Error('The site sent us back to its sign-in page.');
    return page.screenshot({
      type: 'png',
      fullPage: target.fullPage,
      animations: 'disabled',
      caret: 'hide',
    });
  }

  /** Waits for the network to go quiet, but a page that never does is still captured. */
  private settle(page: Page) {
    return page
      .waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT })
      .catch(() => undefined);
  }
}
