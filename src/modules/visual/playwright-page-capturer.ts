import { Inject, Injectable } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { type Page } from 'playwright-core';
import { visualConfig } from '../../config/visual.config';
import {
  type CaptureJob,
  CaptureError,
  type CaptureOutcome,
  CaptureTimeout,
  type CaptureTarget,
  PageCapturer,
} from './page-capturer';
import {
  guardRequests,
  launchBrowser,
  NAV_TIMEOUT,
  settle,
  shortError,
  signIn,
} from './browser';
import { maxHeight, showWholePage } from './whole-page';

/** Time for the browser to start and sign in, then for each page on average (plus the wait it asks for). */
const BASE_TIMEOUT = 2 * 60_000;
const PAGE_TIMEOUT = 20_000;
export const jobTimeout = (targets: Pick<CaptureTarget, 'waitMs'>[]) =>
  targets.reduce((sum, t) => sum + PAGE_TIMEOUT + t.waitMs, BASE_TIMEOUT);

const VIEWPORT_HEIGHT = 900;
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

/** A page longer than the comparison takes is cut there instead of being refused. */
async function tooTall(page: Page, width: number) {
  const height = await page.evaluate(
    () => document.documentElement.scrollHeight,
  );
  const limit = maxHeight(width);
  return height > limit ? { x: 0, y: 0, width, height: limit } : undefined;
}

@Injectable()
export class PlaywrightPageCapturer extends PageCapturer {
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
    const browser = await launchBrowser(this.config);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void browser.close();
    }, jobTimeout(job.targets));
    try {
      const context = await browser.newContext({
        viewport: { width: 1366, height: VIEWPORT_HEIGHT },
        acceptDownloads: false,
        serviceWorkers: 'block',
        permissions: [],
      });
      await guardRequests(context, this.config.allowPrivateHosts);
      const page = await context.newPage();
      page.setDefaultTimeout(NAV_TIMEOUT);

      const passwordField =
        job.login?.passwordSelector ?? 'input[type=password]';
      const visit = async (target: CaptureTarget, guard: string | null) => {
        // closing takes a moment: pages after this one were not even tried
        if (timedOut) throw new CaptureTimeout();
        if (!browser.isConnected())
          throw new CaptureError('The browser stopped.');
        let png: Buffer;
        try {
          png = await this.shoot(page, target, guard);
        } catch (e) {
          await onShot({
            target,
            error: timedOut ? 'The page took too long to load.' : shortError(e),
          });
          return;
        }
        await onShot({ target, png });
      };

      // pages a visitor sees before signing in (the login page) are captured first, as that visitor
      for (const target of job.targets.filter((t) => !t.signedIn))
        await visit(target, null);
      const signedIn = job.targets.filter((t) => t.signedIn);
      // a job with no pages at all only tries the sign-in
      if (job.login && (signedIn.length || !job.targets.length))
        await signIn(page, job.login, passwordField);
      for (const target of signedIn)
        await visit(target, job.login ? passwordField : null);
    } catch (e) {
      if (timedOut) throw new CaptureTimeout();
      if (e instanceof CaptureError) throw e;
      throw new CaptureError(`The browser stopped: ${shortError(e)}`);
    } finally {
      clearTimeout(timer);
      await browser.close().catch(() => undefined);
    }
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
    await settle(page);
    if (target.waitMs) await page.waitForTimeout(target.waitMs);
    // A password field only means we were sent away when we did not end up on the page we asked for:
    // a page that has one itself (the login page, change password) is what it is.
    if (
      passwordField &&
      !sameAddress(page.url(), target.url) &&
      (await page.locator(passwordField).first().isVisible())
    )
      throw new Error('The site sent us back to its sign-in page.');
    if (target.fullPage) await showWholePage(page, target.width);
    const clip = target.fullPage
      ? await tooTall(page, target.width)
      : undefined;
    return page.screenshot({
      type: 'png',
      fullPage: target.fullPage,
      clip,
      animations: 'disabled',
      caret: 'hide',
    });
  }
}
