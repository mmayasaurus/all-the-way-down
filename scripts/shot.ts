// node scripts/shot.ts "js to run" out.png [seconds to wait] [WxH] [scale] [touch] : open the page in Chrome, run something, take a picture.
import { chromium } from 'playwright';
const [, , js, out, wait = '3', size = '1280x800', scale = '1', touch = ''] = process.argv,
  [w, h] = size.split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({
  viewport: { width: w, height: h },
  deviceScaleFactor: Number(scale),
  hasTouch: !!touch,
  isMobile: !!touch,
});
page.on('pageerror', (e) => process.stdout.write(`PAGE ERROR ${e.message}\n`));
page.on('console', (m) => {
  if (m.type() === 'error') process.stdout.write(`error ${m.text().slice(0, 400)}\n`);
});
await page.goto(process.env.URL ?? 'http://localhost:5199/');
await page.waitForFunction(() => (window as never as { sim?: () => unknown }).sim?.(), undefined, { timeout: 60000 });
await page.waitForTimeout(900);
await page.evaluate(() => (window as never as { hud: { hint(t?: string): void } }).hud.hint());
const steps = js.split(';;'),
  files = out.split(','),
  waits = wait.split(',').map(Number);
for (let i = 0; i < steps.length; i++) {
  const r: unknown = await page.evaluate(steps[i]);
  if (r !== undefined && r !== null) process.stdout.write(`${typeof r === 'string' ? r : JSON.stringify(r)}\n`);
  await page.waitForTimeout((waits[i] ?? waits[waits.length - 1]) * 1000);
  if (files[i] && files[i] !== '-') await page.screenshot({ path: files[i] });
}
await browser.close();
