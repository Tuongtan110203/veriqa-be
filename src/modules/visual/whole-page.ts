import type { Page } from 'playwright-core';

/** Chromium cannot take a taller screenshot (16,384), nor does the comparison take more pixels (image.ts). */
const MAX_HEIGHT = 16_000;
const MAX_PIXELS = 30_000_000;
export const maxHeight = (width: number) =>
  Math.min(MAX_HEIGHT, Math.floor(MAX_PIXELS / width));

/** A panel this tall is the page's content; a smaller one (a chat, a code box) stays as it is. */
const MIN_PANEL = 0.4;
/** Time for charts and lazy parts to draw at the new size. */
const REDRAW_MS = 700;
const IMAGES_MS = 5_000;

/**
 * Dashboards often keep the page itself fixed and scroll a panel inside it, so a "full page" screenshot
 * ends at the first screen. Lays the page out as if it were printed on one endless sheet: every tall
 * scrolling panel gets the height of its content. The page is spoilt for use after this; it is only looked at.
 */
export async function showWholePage(page: Page, width: number) {
  if (!(await page.evaluate(expandPanels, MIN_PANEL))) return;
  await redraw(page);

  // panels sized from the window by the page itself: give them a taller window instead
  const before = await page.evaluate(hiddenBelow, MIN_PANEL);
  const view = page.viewportSize();
  if (!before || !view) return;
  const height = Math.min(view.height + before, maxHeight(width));
  await page.setViewportSize({ width: view.width, height });
  await redraw(page);
  // it did not help (a fixed height): do not leave an empty stretch behind
  if ((await page.evaluate(hiddenBelow, MIN_PANEL)) >= before) {
    await page.setViewportSize(view);
    await redraw(page);
  }
}

async function redraw(page: Page) {
  await page.waitForTimeout(REDRAW_MS);
  await page.evaluate(imagesLoaded, IMAGES_MS);
}

// ── these run inside the page: nothing from outside the function is known there ──

/** Gives every tall scrolling panel, and what holds it, the height of its content. False: there is none. */
function expandPanels(minShare: number) {
  const tall = innerHeight * minShare;
  const panels = [...document.querySelectorAll<HTMLElement>('body, body *')]
    .filter((el) => {
      if (el.clientHeight < tall || el.scrollHeight <= el.clientHeight + 1)
        return false;
      if (el.tagName === 'TEXTAREA' || el.closest('[role=dialog],dialog'))
        return false;
      return /auto|scroll|overlay/.test(getComputedStyle(el).overflowY);
    })
    // the innermost first: what holds it then grows with it
    .reverse();
  if (!panels.length) return false;

  const done = new Set<HTMLElement>();
  const chains = panels.map((panel) => {
    const chain: HTMLElement[] = [];
    for (let el: HTMLElement | null = panel; el; el = el.parentElement)
      chain.push(el);
    return chain;
  });
  // measured before anything moves, so nothing ends up shorter than it was
  const heights = new Map(
    chains.flat().map((el) => [el, el.getBoundingClientRect().height]),
  );
  for (const chain of chains) {
    // out of the page's flow, what is around it would not grow with it (see hiddenBelow)
    if (
      chain.some((el) => /absolute|fixed/.test(getComputedStyle(el).position))
    )
      continue;
    for (const el of chain) {
      if (done.has(el)) continue;
      done.add(el);
      const set = (name: string, value: string) =>
        el.style.setProperty(name, value, 'important');
      const root = el === document.body || el === document.documentElement;
      const parent = el.parentElement && getComputedStyle(el.parentElement);
      if (
        parent?.display.includes('flex') &&
        parent.flexDirection.startsWith('column')
      ) {
        set('flex-basis', 'auto');
        set('flex-shrink', '0');
      }
      set('transition', 'none');
      set('box-sizing', 'border-box');
      set('min-height', `${heights.get(el)}px`);
      set('height', 'auto');
      set('max-height', 'none');
      if (root) set('overflow', 'visible');
    }
  }
  return true;
}

/** How many pixels of the tallest scrolling panel are still out of sight. */
function hiddenBelow(minShare: number) {
  // the window may have grown meanwhile: a panel is judged by the usual screen
  const tall = Math.min(innerHeight, 900) * minShare;
  let most = 0;
  for (const el of document.querySelectorAll<HTMLElement>('body *')) {
    const hidden = el.scrollHeight - el.clientHeight;
    if (hidden <= Math.max(1, most) || el.clientHeight < tall) continue;
    if (el.tagName === 'TEXTAREA' || el.closest('[role=dialog],dialog'))
      continue;
    if (/auto|scroll|overlay/.test(getComputedStyle(el).overflowY))
      most = hidden;
  }
  return most;
}

/** Pictures that only load once they are in view. */
function imagesLoaded(timeout: number) {
  const waiting = [...document.images]
    .filter((img) => !img.complete && img.getClientRects().length)
    .map(
      (img) =>
        new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        }),
    );
  return Promise.race([
    Promise.all(waiting).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, timeout)),
  ]);
}
