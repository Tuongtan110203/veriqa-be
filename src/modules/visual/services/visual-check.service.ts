import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { totalmem } from 'node:os';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { TokenService } from '../../security/token.service';
import type { Membership } from '../../workspaces/roles';
import {
  CaptureError,
  type CaptureLogin,
  type CaptureOutcome,
  type CaptureTarget,
  CaptureTimeout,
  PageCapturer,
} from '../page-capturer';
import { VisualSiteRepository } from '../repositories/visual-site.repository';
import { VisualErrors } from '../visual.errors';
import { VisualCaptureService } from './visual-capture.service';
import { VisualSiteService } from './visual-site.service';
import { VisualService } from './visual.service';

/**
 * Browsers capturing at once on this server, for all projects together. One needs several hundred MB:
 * a small server (2 GB) gets only one, so the API itself does not run out of memory.
 */
const MAX_BROWSERS = totalmem() < 3 * 1024 ** 3 ? 1 : 2;
/** Pages captured by one browser before it is closed and the next check gets its turn. */
export const BATCH_SIZE = 20;
/** A running check this server does not know is taken as dead after this time (its server is gone). */
const UNKNOWN_CHECK_MS = 10 * 60_000;

type PageError = { page: string; message: string };
type Target = Awaited<ReturnType<VisualSiteRepository['targets']>>[number];
type SiteLogin = NonNullable<
  Awaited<ReturnType<VisualSiteRepository['login']>>
>;

const toCaptureTarget = (t: Target): CaptureTarget => ({
  id: t.id,
  name: t.name,
  url: t.url,
  width: t.width,
  fullPage: t.fullPage,
  signedIn: t.signedIn,
  waitMs: t.waitMs,
});

/** Hands out a fixed number of places, first come first served. */
class Places {
  private readonly waiting: (() => void)[] = [];
  constructor(private free: number) {}

  /** Waits for a place; call the result once to give it back. */
  async take() {
    if (this.free > 0) this.free--;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    return () => {
      const next = this.waiting.shift();
      if (next) next();
      else this.free++;
    };
  }
}

/** "Check now": open the website, capture every watched page, compare each with its baseline. */
@Injectable()
export class VisualCheckService implements OnApplicationBootstrap {
  private readonly log = new Logger(VisualCheckService.name);
  private readonly browsers = new Places(MAX_BROWSERS);
  /** checks this server is working on */
  private readonly active = new Set<string>();
  private tryingSignIn = false;

  constructor(
    private readonly repo: VisualSiteRepository,
    private readonly site: VisualSiteService,
    private readonly capturer: PageCapturer,
    private readonly capture: VisualCaptureService,
    private readonly visual: VisualService,
    private readonly tokens: TokenService,
    private readonly notifications: NotificationsService,
  ) {}

  async onApplicationBootstrap() {
    const n = await this.repo.failStale();
    if (n) this.log.warn(`Marked ${n} unfinished visual check(s) as failed`);
  }

  async start(m: Membership, projectId: string) {
    const [targets, login] = await Promise.all([
      this.repo.targets(projectId),
      this.repo.login(projectId),
    ]);
    if (!targets.length) throw VisualErrors.noTargets();
    const running = await this.repo.runningCheck(projectId);
    if (
      running &&
      (this.active.has(running.id) ||
        Date.now() - Date.parse(running.startedAt) < UNKNOWN_CHECK_MS)
    )
      throw VisualErrors.checkRunning();
    // an address that became invalid since it was saved (DNS changed) is refused before a browser starts
    if (login) await this.site.assertUrl(login.loginUrl);
    // once per site: 200 pages usually share one host
    const sites = new Map(targets.map((t) => [new URL(t.url).origin, t.url]));
    for (const url of sites.values()) await this.site.assertUrl(url);

    const id = await this.repo.createCheck({
      projectId,
      total: targets.length,
      triggeredBy: m.userId,
    });
    this.active.add(id);
    void this.run(id, projectId, targets, login)
      .catch((e: unknown) => this.log.error(`Visual check ${id} was lost`, e))
      .finally(() => this.active.delete(id));
    return this.get(projectId, id);
  }

  /** Tries only the sign-in, so a wrong password shows up in seconds instead of after a whole check. */
  async testLogin(projectId: string) {
    const login = await this.repo.login(projectId);
    if (!login) throw VisualErrors.noLogin();
    await this.site.assertUrl(login.loginUrl);
    // has a browser of its own: it must answer in seconds, also while long checks run
    if (this.tryingSignIn) throw VisualErrors.busy();
    this.tryingSignIn = true;
    try {
      await this.capturer.capture(
        { login: this.captureLogin(login), targets: [] },
        () => Promise.resolve(),
      );
      return { ok: true };
    } catch (e) {
      if (e instanceof CaptureError) throw VisualErrors.loginFailed(e.message);
      throw e;
    } finally {
      this.tryingSignIn = false;
    }
  }

  async get(projectId: string, id: string) {
    const check = await this.repo.check(projectId, id);
    if (!check) throw VisualErrors.checkNotFound();
    return {
      id: check.id,
      status: check.status,
      total: check.total,
      done: check.done,
      error: check.error,
      errors: check.errors as PageError[],
      startedAt: check.startedAt,
      finishedAt: check.finishedAt,
      outcomes: await this.repo.outcomes(id),
    };
  }

  async list(projectId: string) {
    const checks = await this.repo.latestChecks(projectId, 10);
    return Promise.all(checks.map((c) => this.get(projectId, c.id)));
  }

  /** First run of a page: approve everything that has no baseline yet in one go. */
  async approveNew(m: Membership, projectId: string, id: string) {
    await this.get(projectId, id);
    for (const s of await this.repo.newOfCheck(id))
      await this.visual.approve(m, projectId, s.id);
    return this.get(projectId, id);
  }

  /**
   * Pages are captured in batches, each in a browser of its own: one slow page or a crash costs its batch,
   * not the check, and checks of other projects get their turn in between.
   */
  private async run(
    id: string,
    projectId: string,
    targets: Target[],
    saved: SiteLogin | undefined,
  ) {
    const errors: PageError[] = [];
    let done = 0;
    // only what the screen shows meanwhile: the outcome is written at the end
    const progress = () =>
      this.repo
        .updateCheck(id, { done, errors })
        .catch((e: unknown) =>
          this.log.warn(`Progress not saved — ${String(e)}`),
        );
    try {
      const login = this.captureLogin(saved);
      // the sign-in (or the site, when it needs none) worked at least once in this check
      let reached = false;
      let emptyInARow = 0;
      for (let from = 0; from < targets.length; from += BATCH_SIZE) {
        const batch = targets.slice(from, from + BATCH_SIZE);
        const seen = new Set<string>();
        let shots = 0;
        const release = await this.browsers.take();
        try {
          // deleted together with its project while it waited
          if (!(await this.repo.check(projectId, id))) return;
          await this.capturer.capture(
            { login, targets: batch.map(toCaptureTarget) },
            async (o) => {
              seen.add(o.target.id);
              if (o.png) {
                shots++;
                if (!login || o.target.signedIn) reached = true;
              }
              const message = await this.keep(projectId, id, o);
              if (message) errors.push({ page: o.target.name, message });
              done++;
              await progress();
            },
          );
          emptyInARow = 0;
        } catch (e) {
          if (!(e instanceof CaptureError)) throw e;
          emptyInARow = shots ? 0 : emptyInARow + 1;
          // A refused sign-in is not tried again and again (accounts get locked), and a site that
          // gives nothing twice is down: the check ends here. Otherwise only this batch is short.
          if (
            emptyInARow > 1 ||
            (!reached && !(e instanceof CaptureTimeout)) ||
            (!done && targets.length <= BATCH_SIZE)
          )
            throw e;
          for (const t of batch.filter((x) => !seen.has(x.id))) {
            errors.push({
              page: t.name,
              message:
                e instanceof CaptureTimeout
                  ? 'Not captured: the pages before it took too long.'
                  : e.message,
            });
            done++;
          }
          await progress();
        } finally {
          release();
        }
      }
      await this.repo.updateCheck(id, {
        status: 'done',
        done,
        errors,
        finishedAt: new Date().toISOString(),
      });
      const changed = await this.repo.changedOfCheck(id);
      if (changed || errors.length)
        await this.tell(
          projectId,
          changed
            ? 'The website check found changes'
            : 'The website check could not capture some pages',
          changed ? `${changed} pages changed` : `${errors.length} pages`,
        );
    } catch (e) {
      // what a person can act on is shown as written; anything else is only logged
      const message =
        e instanceof CaptureError
          ? e.message
          : 'Something went wrong while checking the website.';
      if (!(e instanceof CaptureError))
        this.log.error(`Visual check ${id} failed`, e);
      await this.repo.updateCheck(id, {
        status: 'failed',
        done,
        errors,
        error: message,
        finishedAt: new Date().toISOString(),
      });
      await this.tell(projectId, 'The website check failed', message);
    }
  }

  private captureLogin(login: SiteLogin | undefined): CaptureLogin | null {
    return login
      ? {
          url: login.loginUrl,
          username: login.username,
          password: this.tokens.decrypt(login.passwordEncrypted),
          usernameSelector: login.usernameSelector,
          passwordSelector: login.passwordSelector,
          submitSelector: login.submitSelector,
        }
      : null;
  }

  private tell(projectId: string, title: string, body: string) {
    return this.notifications.send({
      projectId,
      roles: ['owner', 'admin', 'member'],
      kind: 'fail',
      event: 'run_failed',
      title,
      body,
      href: `/visual-regression?project=${projectId}`,
    });
  }

  /** The reason a page has no result, or null. */
  private async keep(projectId: string, checkId: string, o: CaptureOutcome) {
    if (!o.png) return o.error ?? 'The page could not be captured.';
    try {
      await this.capture.record({
        projectId,
        name: o.target.name,
        browser: 'chromium',
        data: o.png,
        source: { checkId },
      });
      return null;
    } catch (e) {
      this.log.warn(`${o.target.name} was not compared — ${String(e)}`);
      return 'The screenshot could not be compared (too large?).';
    }
  }
}
