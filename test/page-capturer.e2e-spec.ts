import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import { PlaywrightPageCapturer } from '../src/modules/visual/playwright-page-capturer';

jest.setTimeout(60_000);

const css = (s: string) =>
  `<!doctype html><style>*{box-sizing:border-box}body{margin:0}${s}</style>`;
// blocks of 200 px, the last one red: a screenshot that ends red shows everything
const blocks = (n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `<div style="height:200px;flex:none;background:${i === n - 1 ? '#f00' : i % 2 ? '#eee' : '#ccc'}"></div>`,
  ).join('');
const SHELL = `html,body{height:100%;overflow:hidden}.app{display:flex;height:100dvh;overflow:clip}
  nav{width:100px;background:#00f}.col{display:flex;flex-direction:column;flex:1;min-width:0;overflow:hidden}
  header{height:50px;flex:none;background:#0f0}main{flex:1 1 0px;min-height:0;overflow-y:auto}`;
const shell = (inner: string, more = '') =>
  `${css(SHELL + more)}<div class=app><nav></nav><div class=col><header></header><main>${inner}</main></div></div>`;

const PAGES: Record<string, string> = {
  plain: css('') + blocks(10),
  short: css('') + blocks(1),
  shell: shell(blocks(10)),
  // a list as tall as the window allows, inside a page that scrolls itself
  nested: shell(
    `<div class=list>${blocks(12)}</div>`,
    '.list{height:calc(100dvh - 100px);overflow-y:auto}',
  ),
  fixed: `${css('.app{position:fixed;inset:0;overflow-y:auto}')}<div class=app>${blocks(10)}</div>`,
  // never as tall as its content: there must be no empty stretch below
  stubborn: `${css('html,body{overflow:hidden}.a{position:absolute;top:0;left:0;width:300px;height:500px;overflow-y:auto}')}<div class=a>${blocks(10)}</div>`,
  small: `${css('.chat{height:300px;overflow-y:auto}')}<div class=chat>${blocks(10)}</div>`,
  endless: css('') + blocks(130),
};

describe('Capturing whole pages in a real browser', () => {
  const capturer = new PlaywrightPageCapturer({
    allowPrivateHosts: true,
    browserChannel: null,
    browserPath: null,
  });
  let server: Server;
  const shots = new Map<string, PNG>();
  let installed = true;

  beforeAll(async () => {
    installed = await chromium
      .launch()
      .then((b) => b.close())
      .then(() => true)
      .catch(() => false);
    if (!installed) return;
    server = createServer((req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(PAGES[(req.url ?? '').slice(1).split('?')[0]] ?? '');
    });
    await new Promise<void>((r) => server.listen(0, r));
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    const target = (name: string, path: string, fullPage: boolean) => ({
      id: name,
      name,
      url: `${base}/${path}`,
      width: 800,
      fullPage,
      waitMs: 0,
      signedIn: true,
    });
    await capturer.capture(
      {
        login: null,
        targets: [
          ...Object.keys(PAGES).map((p) => target(p, p, true)),
          target('screen', 'shell?screen', false),
        ],
      },
      (o) => {
        if (o.error) throw new Error(`${o.target.name}: ${o.error}`);
        shots.set(o.target.name, PNG.sync.read(o.png!));
        return Promise.resolve();
      },
    );
  });
  afterAll(() => server?.close());

  const pixel = (png: PNG, x: number, y: number) => [
    ...png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3),
  ];
  const RED = [255, 0, 0];
  const check = (name: string, height: number) => {
    if (!installed) return;
    const png = shots.get(name)!;
    expect([name, png.width, png.height]).toEqual([name, 800, height]);
    return png;
  };

  it('keeps ordinary pages as they were', () => {
    check('plain', 2000);
    check('short', 900);
    check('small', 900);
  });

  it('shows everything inside a scrolling panel', () => {
    const png = check('shell', 2050);
    if (!png) return;
    expect(pixel(png, 400, 2049)).toEqual(RED);
    // the menu beside it reaches the end too
    expect(pixel(png, 50, 2049)).toEqual([0, 0, 255]);
    const nested = check('nested', 2450)!;
    expect(pixel(nested, 400, 2449)).toEqual(RED);
    const fixed = check('fixed', 2000)!;
    expect(pixel(fixed, 400, 1999)).toEqual(RED);
  });

  it('adds no empty space when a panel cannot grow, and cuts endless pages', () => {
    check('stubborn', 900);
    check('endless', 16_000);
  });

  it('stops at the first screen when asked to', () => {
    check('screen', 900);
  });
});
