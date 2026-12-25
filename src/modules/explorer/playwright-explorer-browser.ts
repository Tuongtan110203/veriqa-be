import { Inject, Injectable } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import type { BrowserContext, Frame, Page, Request } from 'playwright-core';
import { visualConfig } from '../../config/visual.config';
import {
  guardRequests,
  launchBrowser,
  NAV_TIMEOUT,
  settle,
  shortError,
  signIn,
} from '../visual/browser';
import { CaptureError } from '../visual/page-capturer';
import {
  type BrowserAction,
  type BrowserSignal,
  ExplorerBrowser,
  type ExplorerElement,
  type ExplorerOpen,
  type ExplorerPage,
  type Observation,
} from './explorer-browser';
import { redact, safeUrl, sameOrigin } from './guardrails';

const VIEWPORT = { width: 1280, height: 800 };
const ACTION_TIMEOUT = 8_000;
const SETTLE = 5_000;
/** The longest an action waits for the server's answers. */
const ANSWER_TIMEOUT = 5_000;
const MAX_ELEMENTS = 80;
const MAX_TEXT = 3_000;
/** Pictures for people who watch: small, and at most about four a second. */
const CAST = {
  format: 'jpeg',
  quality: 55,
  maxWidth: VIEWPORT.width,
  maxHeight: VIEWPORT.height,
} as const;
const CAST_GAP_MS = 250;
const ID_ATTR = 'data-veriqa-id';

/**
 * Runs inside the page (serialised by Playwright, so it must not use anything from this file):
 * marks what a person could use and describes it.
 */
function collect({ attr, max }: { attr: string; max: number }) {
  const found: ExplorerElement[] = [];
  const unnamed: string[] = [];
  document
    .querySelectorAll(`[${attr}]`)
    .forEach((e) => e.removeAttribute(attr));
  const clean = (s: string | null | undefined) =>
    (s ?? '').replace(/\s+/g, ' ').trim();
  const nodes = document.querySelectorAll<HTMLElement>(
    'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=option],[onclick]',
  );
  for (const el of Array.from(nodes)) {
    if (found.length >= max) break;
    const input = el as HTMLInputElement;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    if (tag === 'input' && (type === 'hidden' || type === 'file')) continue;
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (!box.width || !box.height || style.visibility === 'hidden') continue;
    // the invisible twin of a styled checkbox, or the page behind an open dialog: nobody can use it
    const ariaHidden = !!el.closest('[aria-hidden=true]');
    if (ariaHidden && (style.pointerEvents === 'none' || style.opacity === '0'))
      continue;

    const labelledBy = clean(
      (el.getAttribute('aria-labelledby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' '),
    );
    const isField = ['input', 'select', 'textarea'].includes(tag);
    const isButtonInput = ['button', 'submit', 'reset'].includes(type);
    const name =
      clean(el.getAttribute('aria-label')) ||
      labelledBy ||
      clean(
        Array.from(input.labels ?? [])
          .map((l) => l.innerText)
          .join(' '),
      ) ||
      (isField ? '' : clean(el.innerText)) ||
      clean(el.getAttribute('placeholder')) ||
      clean(el.getAttribute('title')) ||
      clean(el.querySelector('img')?.getAttribute('alt')) ||
      clean(el.querySelector('svg title')?.textContent) ||
      (isButtonInput ? clean(input.value) : '') ||
      clean(el.getAttribute('name'));

    const role =
      el.getAttribute('role') ??
      (tag === 'a'
        ? 'link'
        : tag === 'button' || isButtonInput || tag === 'summary'
          ? 'button'
          : tag === 'select'
            ? 'select'
            : tag === 'textarea'
              ? 'textbox'
              : tag === 'input'
                ? ['checkbox', 'radio', 'password'].includes(type)
                  ? type
                  : 'textbox'
                : 'button');

    const id = found.length + 1;
    el.setAttribute(attr, String(id));
    if (!name && !ariaHidden && unnamed.length < 5)
      unnamed.push(el.outerHTML.replace(/\s+/g, ' ').slice(0, 160));
    found.push({
      id,
      role,
      name: name.slice(0, 120),
      ...(isField && type !== 'password' && !isButtonInput && input.value
        ? { value: clean(input.value).slice(0, 60) }
        : {}),
      ...(tag === 'a' ? { href: (el as HTMLAnchorElement).href } : {}),
      ...(tag === 'select'
        ? {
            options: Array.from((el as unknown as HTMLSelectElement).options)
              .slice(0, 15)
              .map((o) => clean(o.text)),
          }
        : {}),
      ...(input.disabled ? { disabled: true } : {}),
    });
  }
  const images = Array.from(document.images)
    .filter((i) => !i.hasAttribute('alt') && i.width > 24 && i.height > 24)
    .slice(0, 5)
    .map((i) => i.currentSrc || i.src);
  return {
    elements: found,
    unnamed,
    images,
    text: (document.body?.innerText ?? '').replace(/\n{2,}/g, '\n').trim(),
  };
}

class Session implements ExplorerPage {
  private signals: BrowserSignal[] = [];
  private blocked: string | null = null;
  /** calls to a server that the last action started and that are not answered yet */
  private readonly waiting = new Set<Request>();

  constructor(
    private readonly page: Page,
    private readonly target: string,
    private readonly done: () => Promise<void>,
  ) {}

  /** Starts listening once signed in: errors of the sign-in itself are not findings. */
  async watch(context: BrowserContext) {
    const report = (s: Omit<BrowserSignal, 'page'>) => {
      if (this.signals.length < 30)
        this.signals.push({ ...s, page: safeUrl(this.page.url()) });
    };
    // Registered after the private-network guard, so it runs first and falls back to it.
    await context.route('**/*', async (route) => {
      try {
        const request = route.request();
        if (request.method() === 'DELETE') {
          this.blocked =
            'Veriqa does not let the explorer send DELETE requests.';
          // an answer rather than a broken connection, which the page would report as its own error
          return await route.fulfill({ status: 403, body: 'Blocked' });
        }
        if (
          request.isNavigationRequest() &&
          /^https?:/.test(request.url()) &&
          // a popup's first request has no frame yet: asking for it throws
          this.opensElsewhere(request)
        )
          // "no content": the browser stays on the page it is on
          return await route.fulfill({ status: 204 });
        return await route.fallback();
      } catch {
        // an error thrown here would take the whole server down
        return route.abort('failed').catch(() => undefined);
      }
    });
    this.page.on('request', (r) => {
      if (['xhr', 'fetch'].includes(r.resourceType())) this.waiting.add(r);
    });
    this.page.on('requestfinished', (r) => this.waiting.delete(r));
    this.page.on('requestfailed', (r) => this.waiting.delete(r));
    // "Are you sure?" is always answered with no
    this.page.on('dialog', (d) => void d.dismiss().catch(() => undefined));
    context.on('page', (p) => {
      if (p !== this.page) void p.close().catch(() => undefined);
    });
    this.page.on('pageerror', (e) =>
      report({
        kind: 'bug',
        severity: 'high',
        title: redact(
          `Script error: ${e.message.split('\n')[0]}`.slice(0, 200),
        ),
        evidence: redact((e.stack ?? e.message).slice(0, 1500)),
      }),
    );
    this.page.on('console', (m) => {
      // failed requests are reported from the response, with the address
      if (m.type() !== 'error' || /Failed to load resource/.test(m.text()))
        return;
      report({
        kind: 'console_error',
        severity: 'medium',
        title: redact(
          `Console error: ${m.text().split('\n')[0]}`.slice(0, 200),
        ),
        evidence: redact(m.text().slice(0, 1500)),
      });
    });
    this.page.on('response', (r) => {
      const request = r.request();
      const status = r.status();
      const broken =
        status >= 500 || (status === 404 && request.isNavigationRequest());
      if (!broken || !sameOrigin(r.url(), this.target)) return;
      const path = new URL(r.url()).pathname;
      report({
        kind: 'bug',
        severity: status >= 500 ? 'high' : 'medium',
        title: `${request.method()} ${path} answered ${status}`.slice(0, 200),
        evidence: `${request.method()} ${safeUrl(r.url())} → HTTP ${status}`,
      });
    });
  }

  /** Without this the AI sees "Signing in…", takes it for a button that hangs and sends the form again. */
  private async answered() {
    const until = Date.now() + ANSWER_TIMEOUT;
    while (Date.now() < until) {
      if (this.waiting.size) await this.page.waitForTimeout(100);
      else {
        // the page shows the answer, or asks for more because of it
        await this.page.waitForTimeout(200);
        if (!this.waiting.size) return;
      }
    }
  }

  /** True for a new tab, and for the main page leaving the website. */
  private opensElsewhere(request: Request) {
    let frame: Frame;
    try {
      frame = request.frame();
    } catch {
      this.blocked = 'The link opens a new tab: not followed.';
      return true;
    }
    if (frame.page() !== this.page) return true;
    if (
      frame !== this.page.mainFrame() ||
      sameOrigin(request.url(), this.target)
    )
      return false;
    this.blocked = `Left the website (${new URL(request.url()).host}): not followed.`;
    return true;
  }

  async observe(): Promise<Observation> {
    await settle(this.page, SETTLE);
    const seen = await this.page
      .evaluate(collect, { attr: ID_ATTR, max: MAX_ELEMENTS })
      // the page navigated while we were reading it: read it again once it is there
      .catch(async () => {
        await settle(this.page, SETTLE);
        return this.page.evaluate(collect, {
          attr: ID_ATTR,
          max: MAX_ELEMENTS,
        });
      });
    const url = safeUrl(this.page.url());
    const signals = this.signals.splice(0);
    if (seen.unnamed.length)
      signals.push({
        kind: 'bug',
        severity: 'medium',
        title: `Controls without an accessible name on ${new URL(this.page.url()).pathname}`,
        page: url,
        evidence: redact(seen.unnamed.join('\n')),
      });
    if (seen.images.length)
      signals.push({
        kind: 'bug',
        severity: 'medium',
        title: `Images without alternative text on ${new URL(this.page.url()).pathname}`,
        page: url,
        evidence: seen.images.map(safeUrl).join('\n'),
      });
    return {
      url,
      title: await this.page.title(),
      text: redact(seen.text.slice(0, MAX_TEXT)),
      elements: seen.elements.map((e) =>
        e.href ? { ...e, href: safeUrl(e.href) } : e,
      ),
      signals,
    };
  }

  async shot(element?: number) {
    let point: { x: number; y: number } | null = null;
    if (element !== undefined) {
      const el = this.locate(element);
      await el
        .scrollIntoViewIfNeeded({ timeout: 2_000 })
        .catch(() => undefined);
      const box = await el.boundingBox({ timeout: 2_000 }).catch(() => null);
      if (box)
        point = {
          x: Math.min(1, Math.max(0, (box.x + box.width / 2) / VIEWPORT.width)),
          y: Math.min(
            1,
            Math.max(0, (box.y + box.height / 2) / VIEWPORT.height),
          ),
        };
    }
    const png = await this.page.screenshot({
      type: 'png',
      animations: 'disabled',
      caret: 'hide',
      timeout: 15_000,
    });
    return { png, point };
  }

  async act(action: BrowserAction) {
    this.blocked = null;
    // what the page was already waiting for (a poll that stays open) is not about this action
    this.waiting.clear();
    let problem: string | null = null;
    try {
      const timeout = ACTION_TIMEOUT;
      if (action.type === 'click')
        await this.locate(action.element).click({ timeout });
      else if (action.type === 'fill')
        await this.locate(action.element).fill(action.value, { timeout });
      else if (action.type === 'select')
        await this.locate(action.element).selectOption(
          { label: action.value },
          { timeout },
        );
      else if (action.type === 'goto') {
        const response = await this.page.goto(action.url, {
          waitUntil: 'domcontentloaded',
        });
        if (response && response.status() >= 400)
          problem = `The page answered with status ${response.status()}.`;
      } else await this.page.goBack({ waitUntil: 'domcontentloaded' });
      // let a click that navigates or calls the server finish before looking again
      await this.page.waitForTimeout(400);
      await settle(this.page, SETTLE);
      await this.answered();
    } catch (e) {
      problem = shortError(e);
    }
    return { problem: this.blocked ?? problem };
  }

  async cast(onFrame: (jpeg: string) => void) {
    const cdp = await this.page.context().newCDPSession(this.page);
    cdp.on('Page.screencastFrame', (e) => {
      onFrame(e.data);
      // the next picture only comes after this answer
      setTimeout(
        () =>
          void cdp
            .send('Page.screencastFrameAck', { sessionId: e.sessionId })
            .catch(() => undefined),
        CAST_GAP_MS,
      );
    });
    await cdp.send('Page.startScreencast', CAST);
    return () => cdp.detach();
  }

  close() {
    return this.done();
  }

  private locate(id: number) {
    return this.page.locator(`[${ID_ATTR}="${Number(id)}"]`).first();
  }
}

@Injectable()
export class PlaywrightExplorerBrowser extends ExplorerBrowser {
  constructor(
    @Inject(visualConfig.KEY)
    private readonly config: ConfigType<typeof visualConfig>,
  ) {
    super();
  }

  async open(input: ExplorerOpen): Promise<ExplorerPage> {
    const browser = await launchBrowser(this.config);
    try {
      const context = await browser.newContext({
        viewport: VIEWPORT,
        acceptDownloads: false,
        serviceWorkers: 'block',
        permissions: [],
      });
      await guardRequests(context, this.config.allowPrivateHosts);
      const page = await context.newPage();
      page.setDefaultTimeout(NAV_TIMEOUT);
      if (input.login)
        await signIn(
          page,
          {
            ...input.login,
            usernameSelector: null,
            passwordSelector: null,
            submitSelector: null,
          },
          'input[type=password]',
        );
      const session = new Session(page, input.url, async () => {
        await browser.close().catch(() => undefined);
      });
      await session.watch(context);
      const response = await page.goto(input.url, {
        waitUntil: 'domcontentloaded',
      });
      if (response && response.status() >= 400)
        throw new CaptureError(
          `The start page answered with status ${response.status()}.`,
        );
      return session;
    } catch (e) {
      await browser.close().catch(() => undefined);
      if (e instanceof CaptureError) throw e;
      throw new CaptureError(`Could not open the website (${shortError(e)}).`);
    }
  }
}
