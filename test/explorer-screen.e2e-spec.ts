import { chromium } from 'playwright-core';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PlaywrightExplorerBrowser } from '../src/modules/explorer/playwright-explorer-browser';

jest.setTimeout(60_000);

const HIDDEN = 'position:absolute;pointer-events:none;opacity:0';
const PAGE = `<!doctype html><title>Sign in</title>
  <button role=checkbox aria-label="Keep me signed in" style="width:20px;height:20px"></button>
  <input type=checkbox aria-hidden=true tabindex=-1 style="${HIDDEN}">
  <div aria-hidden=true><button style="width:20px;height:20px"></button></div>
  <button>Sign in</button>`;
const FORM = `<!doctype html><title>Form</title><p id=out></p>
  <button onclick="out.textContent='Sending';fetch('/slow').then(r=>r.text()).then(x=>out.textContent=x)">Send</button>
  <button onclick="fetch('/never')">Wait</button><button>Nothing</button>`;

describe('What the explorer sees in a real browser', () => {
  let server: Server;
  let installed = true;
  let unnamedButton = false;

  beforeAll(async () => {
    installed = await chromium
      .launch()
      .then((b) => b.close())
      .then(() => true)
      .catch(() => false);
    server = createServer((req, res) => {
      if (req.url === '/never') return;
      if (req.url === '/slow') {
        setTimeout(() => res.end('Wrong password'), 1500);
        return;
      }
      res.setHeader('content-type', 'text/html');
      if (req.url === '/form') return void res.end(FORM);
      res.end(
        PAGE + (unnamedButton ? '<button style="width:20px"></button>' : ''),
      );
    });
    await new Promise<void>((r) => server.listen(0, r));
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  const open = (path: string) =>
    new PlaywrightExplorerBrowser({
      allowPrivateHosts: true,
      browserChannel: null,
      browserPath: null,
    }).open({
      url: `http://localhost:${(server.address() as AddressInfo).port}${path}`,
      login: null,
    });
  const observe = async () => {
    const page = await open('/login');
    try {
      return await page.observe();
    } finally {
      await page.close();
    }
  };

  it('does not report the invisible twin of a styled checkbox', async () => {
    if (!installed) return;
    const seen = await observe();
    expect(seen.signals).toEqual([]);
    // hidden from screen readers but visible: still there to be used
    expect(seen.elements.map((e) => [e.role, e.name])).toEqual([
      ['checkbox', 'Keep me signed in'],
      ['button', ''],
      ['button', 'Sign in'],
    ]);
  });

  it('still reports a real control without a name', async () => {
    if (!installed) return;
    unnamedButton = true;
    const seen = await observe();
    expect(seen.signals.map((s) => s.title)).toEqual([
      'Controls without an accessible name on /login',
    ]);
  });

  it('looks again only after the server answered, but not forever', async () => {
    if (!installed) return;
    const page = await open('/form');
    try {
      const press = async (name: string) => {
        const seen = await page.observe();
        const element = seen.elements.find((e) => e.name === name)!.id;
        const from = Date.now();
        await page.act({ type: 'click', element });
        return { ms: Date.now() - from, text: (await page.observe()).text };
      };
      expect((await press('Send')).text).toContain('Wrong password');
      // a call that never ends holds up its own action only
      const stuck = await press('Wait');
      expect(stuck.ms).toBeGreaterThan(4000);
      expect(stuck.ms).toBeLessThan(9000);
      expect((await press('Nothing')).ms).toBeLessThan(3000);
    } finally {
      await page.close();
    }
  });
});
