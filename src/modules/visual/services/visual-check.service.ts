import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { TokenService } from '../../security/token.service';
import type { Membership } from '../../workspaces/roles';
import {
  CaptureError,
  type CaptureOutcome,
  PageCapturer,
} from '../page-capturer';
import { VisualSiteRepository } from '../repositories/visual-site.repository';
import { VisualErrors } from '../visual.errors';
import { VisualCaptureService } from './visual-capture.service';
import { VisualSiteService } from './visual-site.service';
import { VisualService } from './visual.service';

/** Checks running at once on this server; a browser is heavy. */
const MAX_PARALLEL = 2;

type PageError = { page: string; message: string };

/** "Check now": open the website, capture every watched page, compare each with its baseline. */
@Injectable()
export class VisualCheckService implements OnApplicationBootstrap {
  private readonly log = new Logger(VisualCheckService.name);
  private running = 0;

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
    if (await this.repo.runningCheck(projectId))
      throw VisualErrors.checkRunning();
    if (this.running >= MAX_PARALLEL) throw VisualErrors.busy();
    // an address that became invalid since it was saved (DNS changed) is refused before a browser starts
    if (login) await this.site.assertUrl(login.loginUrl);
    for (const t of targets) await this.site.assertUrl(t.url);

    const id = await this.repo.createCheck({
      projectId,
      total: targets.length,
      triggeredBy: m.userId,
    });
    this.running++;
    void this.run(id, projectId).finally(() => this.running--);
    return this.get(projectId, id);
  }

  /** Tries only the sign-in, so a wrong password shows up in seconds instead of after a whole check. */
  async testLogin(projectId: string) {
    const login = await this.repo.login(projectId);
    if (!login) throw VisualErrors.noLogin();
    await this.site.assertUrl(login.loginUrl);
    if (this.running >= MAX_PARALLEL) throw VisualErrors.busy();
    this.running++;
    try {
      await this.capturer.capture(
        {
          login: {
            url: login.loginUrl,
            username: login.username,
            password: this.tokens.decrypt(login.passwordEncrypted),
            usernameSelector: login.usernameSelector,
            passwordSelector: login.passwordSelector,
            submitSelector: login.submitSelector,
          },
          targets: [],
        },
        () => Promise.resolve(),
      );
      return { ok: true };
    } catch (e) {
      if (e instanceof CaptureError) throw VisualErrors.loginFailed(e.message);
      throw e;
    } finally {
      this.running--;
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

  private async run(id: string, projectId: string) {
    const errors: PageError[] = [];
    let done = 0;
    try {
      const [targets, login] = await Promise.all([
        this.repo.targets(projectId),
        this.repo.login(projectId),
      ]);
      await this.capturer.capture(
        {
          login: login && {
            url: login.loginUrl,
            username: login.username,
            password: this.tokens.decrypt(login.passwordEncrypted),
            usernameSelector: login.usernameSelector,
            passwordSelector: login.passwordSelector,
            submitSelector: login.submitSelector,
          },
          targets: targets.map((t) => ({
            id: t.id,
            name: t.name,
            url: t.url,
            width: t.width,
            fullPage: t.fullPage,
            signedIn: t.signedIn,
            waitMs: t.waitMs,
          })),
        },
        async (o) => {
          done++;
          const message = await this.keep(projectId, id, o);
          if (message) errors.push({ page: o.target.name, message });
          await this.repo.updateCheck(id, { done, errors });
        },
      );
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
