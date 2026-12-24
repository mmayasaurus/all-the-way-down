// node scripts/touch.ts [url] : use the page with fingers on a phone-sized screen (touch events sent through Chrome's own input).
import { chromium } from 'playwright';
const url = process.argv[2] ?? 'http://localhost:5199/',
  browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }),
  cdp = await page.context().newCDPSession(page);
let bad = 0;
page.on('pageerror', (e) => {
  bad++;
  process.stdout.write(`PAGE ERROR ${e.message}\n`);
});
const ok = (what: string, good: boolean, note = '') => {
  if (!good) bad++;
  process.stdout.write(`${good ? 'ok  ' : 'BAD '} ${what}${note ? `: ${note}` : ''}\n`);
};
const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
const get = <T>(f: string) => page.evaluate(f) as Promise<T>;
await page.goto(url);
await page.waitForFunction(() => (window as never as { sim?: () => unknown }).sim?.(), undefined, { timeout: 60000 });
await page.waitForTimeout(2500);
const keys = () => get<string>('chip.ports.key.nets.map((n) => (sim().level[n] > 127 ? 1 : 0)).join("")');
/** Where a point on the front of the console, in millimetres, is on the screen: feel about for it. */
const find = (mx: number, my: number) =>
  get<[number, number]>(
    `(() => { let best = [0, 0], d = 1e9; for (let y = 0; y < innerHeight; y += 3) for (let x = 0; x < innerWidth; x += 3) { const h = rig.hit(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2, 0.0096); if (!h) continue; const q = Math.hypot(h.x * 1000 - ${mx}, h.y * 1000 - ${my}); if (q < d) { d = q; best = [x, y]; } } return best; })()`,
  );
const KEYS = await page.evaluate(async () => {
  const m = (await import(/* @vite-ignore */ new URL('src/world/places.ts', location.href).href)) as {
    KEYS: [number, number, number, number][];
  };
  return m.KEYS;
});
for (const [bit, mx, my] of KEYS) {
  const at = await find(mx, my);
  await touch('touchStart', [at]);
  await page.waitForTimeout(180);
  const k = await keys();
  await touch('touchEnd', []);
  await page.waitForTimeout(120);
  ok(`button ${bit} under a finger`, k[bit] === '1' && [...k].filter((c) => c === '1').length === 1, `${at} ${k}`);
}
ok('buttons let go', (await keys()) === '00000000');
const d0 = await get<number>('rig.dist');
await touch('touchStart', [
  [150, 300],
  [250, 300],
]);
for (let i = 1; i <= 12; i++) {
  await touch('touchMove', [
    [150 - i * 9, 300],
    [250 + i * 9, 300],
  ]);
  await page.waitForTimeout(16);
}
await touch('touchEnd', []);
await page.waitForTimeout(700);
const d1 = await get<number>('rig.dist');
ok('spreading two fingers goes in', d1 < d0 * 0.6, `${d0.toFixed(3)} to ${d1.toFixed(3)} m`);
await get('dive.visit(atlas.place(1000 * 200, 850 * 200), 1.2e-4)');
await page.waitForTimeout(6000);
const h0 = await get<number[]>('atlas.here.slice()');
await touch('touchStart', [[200, 400]]);
for (let i = 1; i <= 10; i++) {
  await touch('touchMove', [[200 + i * 8, 400]]);
  await page.waitForTimeout(16);
}
const label = await get<string>(
  'document.querySelector(".tag").classList.contains("on") ? document.querySelector(".tag").textContent : ""',
);
await touch('touchEnd', []);
await page.waitForTimeout(500);
const h1 = await get<number[]>('atlas.here.slice()');
ok('one finger slides the chip', Math.hypot(h1[0] - h0[0], h1[1] - h0[1]) > 1000);
ok('a finger on a wire says what it is', label.length > 5, label);
await touch('touchStart', [[200, 400]]);
await page.waitForTimeout(60);
await touch('touchEnd', []);
await page.waitForTimeout(900);
ok('a tap goes closer', (await get<number>('rig.dist')) < 1.0e-4);
await browser.close();
process.exitCode = bad ? 1 : 0;
