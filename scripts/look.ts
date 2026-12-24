// node scripts/look.ts [chrome|webkit|firefox] [url] [WxH] [scale] [touch] : open the page in a real browser, dive through every depth, report speed and errors, save pictures.
import { mkdirSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';
const [, , which = 'chrome', url = 'http://localhost:5199/', size = '1280x800', scale = '2', touch = ''] = process.argv,
  [w, h] = size.split('x').map(Number);
const browser =
  which === 'firefox'
    ? await firefox.launch({ firefoxUserPrefs: { 'webgl.force-enabled': true, 'layers.acceleration.force-enabled': true } })
    : which === 'webkit'
      ? await webkit.launch({ executablePath: process.env.WEBKIT })
      : await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({
  viewport: { width: w, height: h },
  deviceScaleFactor: Number(scale),
  hasTouch: !!touch,
  isMobile: !!touch && which === 'chrome',
});
const dir = `tmp/look-${which}-${size}`;
mkdirSync(dir, { recursive: true });
page.on('pageerror', (e) => process.stdout.write(`PAGE ERROR ${e.message}\n`));
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') process.stdout.write(`${m.type()} ${m.text().slice(0, 300)}\n`);
});
const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => (window as never as { sim?: () => unknown }).sim?.(), undefined, { timeout: 60000 });
process.stdout.write(`first frame after ${Date.now() - t0} ms\n`);
await page.waitForTimeout(1500);
await page.evaluate(() => (window as never as { hud: { hint(t?: string): void } }).hud.hint());
for (const d of [0.42, 0.05, 0.0028, 0.0008, 0.0003, 1e-4, 3e-5, 8e-6, 1.5e-6, 3e-7, 2.5e-8, 3e-9, 6e-10]) {
  const r = await page.evaluate(async (d) => {
    const g = window as never as {
      dive: { goal: number };
      rig: { target: { x: number; y: number }; dist: number };
      die: { rects: number };
      sim: () => { hz: number };
    };
    g.dive.goal = d;
    if (d < 0.01 && d > 2e-3) {
      g.rig.target.x = 0.0001;
      g.rig.target.y = -0.013;
    }
    await new Promise((r) => setTimeout(r, 2500));
    return new Promise<string>((done) => {
      let n = 0,
        last = performance.now(),
        worst = 0;
      const start = last;
      const f = (t: number) => {
        n++;
        worst = Math.max(worst, t - last);
        last = t;
        if (t - start < 1200) requestAnimationFrame(f);
        else
          done(
            `${Math.round((n / (t - start)) * 1000)} fps, worst frame ${Math.round(worst)} ms, ${(g.die.rects / 1000).toFixed(0)}k boxes, ${Math.round(g.sim().hz)} Hz`,
          );
      };
      requestAnimationFrame(f);
    });
  }, d);
  process.stdout.write(`${d.toExponential(1)} m: ${r}\n`);
  await page.screenshot({ path: `${dir}/${d.toExponential(1)}.png` });
}
await browser.close();
