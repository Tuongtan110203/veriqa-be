// Can this machine start the browser that visual checks and the AI explorer use? Exit code 1 and the reason if not.
import { chromium } from 'playwright-core';

try {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent('<h1>ok</h1>');
  await page.screenshot();
  console.log(`Browser OK: Chromium ${browser.version()}`);
  await browser.close();
} catch (e) {
  console.error(`Browser does not start: ${String(e).slice(0, 800)}`);
  process.exit(1);
}
