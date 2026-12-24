// node scripts/shop.ts [url] [first] [last] : mend the consoles in the repair shop through the page, the way a visitor would:
// stop time, tap a gate, follow the hints back, tap the one where it begins. All 158 take about forty minutes.
import { chromium, type Page } from 'playwright';

interface Repair {
  state: string;
  n: number;
  lands: number[];
  trail: number;
  placed: Map<number, number>;
  source: ([number, number] | undefined)[];
}
interface Game {
  repair: Repair;
  sim(): unknown;
  focusCell(): number;
  find: { cellBox(i: number): number[] };
  atlas: { place(x: number, y: number): unknown; project(x: number, y: number): { x: number; y: number } | undefined };
  dive: { visit(at: unknown, dist: number): void };
}
const url = process.argv[2] ?? 'http://localhost:5199/',
  first = Number(process.argv[3] ?? 1),
  last = Number(process.argv[4] ?? 158);
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--js-flags=--expose-gc'],
});
const page: Page = await browser.newPage({ viewport: { width: 1100, height: 760 } }),
  say = (text: string) => process.stdout.write(`${text}\n`);
let errors = 0,
  done = 0,
  most = 0;
const lost: number[] = [];
page.on('pageerror', (e) => {
  errors++;
  say(`page error: ${e.message}`);
});

const click = (name: string) => page.locator('.repair button', { hasText: name }).first().click({ delay: 60, timeout: 25000 });
const state = () => page.evaluate(() => (window as never as Game).repair.state);
const until = (...states: string[]) =>
  page.waitForFunction((s) => s.includes((window as never as Game).repair.state), states, { timeout: 30000 });
/** Go to a gate, and tap it. */
async function tap(gate: number): Promise<void> {
  await page.evaluate((i) => {
    const g = window as never as Game,
      b = g.find.cellBox(i);
    g.dive.visit(g.atlas.place((b[0] + b[2]) / 2, (b[1] + b[3]) / 2), 1.6e-5);
  }, gate);
  await page.waitForTimeout(2600);
  const at = await page.evaluate((i) => {
    const g = window as never as Game,
      b = g.find.cellBox(i);
    return g.atlas.project((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
  }, gate);
  if (!at) throw new Error(`gate ${gate} is not in view`);
  await page.mouse.click(at.x, at.y, { delay: 60 });
  await page.waitForTimeout(250);
}
/** Mend console number `n`. Returns how many hints it took. */
async function mend(n: number): Promise<number> {
  await page.evaluate((n) => {
    location.hash = `#fix=${n}`;
  }, n);
  await page.waitForFunction(
    (n) => {
      const r = (window as never as Game).repair;
      return r.state === 'running' && r.n === n;
    },
    n,
    { timeout: 30000 },
  );
  for (let i = 0; i < 4 && (await state()) === 'running'; i++) {
    await page.waitForTimeout(1500);
    await click('Stop at the first mistake');
    await until('stopped', 'running');
  } // it may not have made one yet
  await page.waitForTimeout(1200);
  await tap(
    await page.evaluate(() => {
      const { lands, placed, source } = (window as never as Game).repair;
      return lands.map((w) => placed.get(source[w]?.[0] ?? -1)).find((i) => i !== undefined)!;
    }),
  );
  let hints = 0;
  const wrong = () => page.evaluate(() => (window as never as Game).repair.trail >= 0);
  while ((await state()) === 'stopped' && hints < 40) {
    if (!(await wrong())) {
      await tap(await page.evaluate(() => (window as never as Game).focusCell()));
      break;
    }
    await click('Follow it back');
    hints++;
    await page.waitForTimeout(2300);
  }
  if ((await state()) !== 'found') throw new Error(`not found after ${hints} hints`);
  await click('Mend it');
  await page.waitForTimeout(900);
  return hints;
}

try {
  await page.goto(url);
  await page.waitForFunction(() => (window as never as Game).sim?.(), undefined, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.locator('.tools button', { hasText: 'Fix' }).first().click();
  for (let n = first; n <= last; n++) {
    try {
      most = Math.max(most, await mend(n));
      done++;
    } catch (e) {
      lost.push(n);
      say(`no. ${n}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
    }
    if (n % 10 === 0) say(`${done} mended so far`);
  }
} finally {
  await browser.close();
}
say(`${done} mended, with ${most} hints at most. ${lost.length ? `Not mended: ${lost.join(', ')}. ` : ''}${errors} page errors.`);
process.exitCode = lost.length || errors ? 1 : 0;
