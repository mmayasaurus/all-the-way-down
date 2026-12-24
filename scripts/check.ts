// [BROWSER=webkit|firefox] node scripts/check.ts [url] [heard.f32] : use the page the way a visitor would, and complain about anything that does not happen.
import { writeFileSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';
const url = process.argv[2] ?? 'http://localhost:5199/',
  which = process.env.BROWSER ?? 'chrome';
const browser =
  which === 'webkit'
    ? await webkit.launch()
    : which === 'firefox'
      ? await firefox.launch({
          firefoxUserPrefs: { 'webgl.force-enabled': true, 'layers.acceleration.force-enabled': true, 'media.autoplay.default': 0 },
        })
      : await chromium.launch({
          channel: 'chrome',
          args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
        });
const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    ...(which === 'chrome' ? { permissions: ['clipboard-read', 'clipboard-write'] } : {}),
  }),
  page = await context.newPage();
let bad = 0;
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
const ok = (what: string, good: boolean, note = '') => {
  if (!good) bad++;
  process.stdout.write(`${good ? 'ok  ' : 'BAD '} ${what}${note ? `: ${note}` : ''}\n`);
};
interface W {
  sim(): { px: Uint8Array; clocks: number; history: number };
}
const px = () => page.evaluate(() => [...(window as unknown as W).sim().px].join(''));
const differ = (a: string, b: string) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
};
const caption = () => page.evaluate(() => document.querySelector('.caption h2')!.textContent!),
  twin = () => page.evaluate(() => !!(window as never as { sim(): { other?: unknown } }).sim().other);
const press = (name: string) => page.getByRole('button', { name, exact: true }).click({ delay: 90 });

// Listen to the loudspeaker by standing in its way.
await page.addInitScript(() => {
  const heard: number[] = [];
  (window as never as { heard: number[] }).heard = heard;
  const post = MessagePort.prototype.postMessage;
  // Only Chrome lets a test read the clipboard back, so note what goes in.
  const write = navigator.clipboard.writeText.bind(navigator.clipboard);
  navigator.clipboard.writeText = (t) => {
    (window as never as { copied: string }).copied = t;
    return write(t);
  };
  MessagePort.prototype.postMessage = function (this: MessagePort, m: unknown, ...r: unknown[]) {
    if (m instanceof Float32Array) for (const v of m) heard.push(v);
    return (post as (...a: unknown[]) => void).call(this, m, ...r);
  } as never;
});
await page.goto(url);
await page.waitForFunction(() => (window as unknown as W).sim?.(), undefined, { timeout: 60000 });
await page.waitForTimeout(2500);

const a = await px();
await page.waitForTimeout(1200);
const b = await px();
ok('the game moves by itself', differ(a, b) > 40, `${differ(a, b)} pixels changed`);
await press('Sound');
await page.keyboard.down('z');
await page.waitForTimeout(200);
await page.keyboard.up('z');
await page.waitForTimeout(3500);
const heard = await page.evaluate(() => {
  const h = (window as never as { heard: number[] }).heard,
    max = h.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  let flips = 0;
  for (let i = 1; i < h.length; i++) if (h[i] > 0.12 !== h[i - 1] > 0.12) flips++;
  return { n: h.length, max, flips, h };
});
if (process.argv[3]) writeFileSync(process.argv[3], Buffer.from(new Float32Array(heard.h).buffer));
ok(
  'sound reaches the speaker',
  heard.n > 48000 * 2 && heard.max > 0.05 && heard.flips > 200,
  `${heard.n} samples, loudest ${heard.max.toFixed(2)}, ${heard.flips} crossings`,
);
await press('Sound');

// Rewinding: write down every picture and its clock for a few seconds, hold the button, and compare.
const watchFor = (ms: number) =>
  page.evaluate(
    (ms) =>
      new Promise<[number, string][]>((done) => {
        const m = new Map<number, string>(),
          end = performance.now() + ms;
        const f = () => {
          const s = (window as unknown as W).sim();
          if (!m.has(s.clocks)) m.set(s.clocks, s.px.join(''));
          if (performance.now() < end) requestAnimationFrame(f);
          else done([...m]);
        };
        f();
      }),
    ms,
  );
const past = new Map(await watchFor(4000));
await page.keyboard.down('r');
const again = await watchFor(1600);
await page.keyboard.up('r');
const seen = again.filter(([c]) => past.has(c)),
  same = seen.filter(([c, p]) => past.get(c) === p),
  backwards = again.every(([c], i) => i < 3 || c < again[i - 1][0]);
ok(
  'rewind goes back through the past',
  seen.length > 10 && same.length === seen.length && backwards,
  `${seen.length} earlier moments met again, ${same.length} exactly the same, ${((again[0][0] - again[again.length - 1][0]) / 245760).toFixed(1)} s back in 1.6 s`,
);
await page.waitForTimeout(700);
const c = await px();
await page.waitForTimeout(1000);
ok('and then carries on', differ(c, await px()) > 20);

// Share a program and open it as somebody else.
await press('Code');
await page.waitForSelector('.cm-content');
await page.waitForTimeout(600);
await page.getByRole('button', { name: 'Copy link' }).click({ delay: 90 });
await page.waitForTimeout(600);
const link = await page.evaluate(() => (window as never as { copied?: string }).copied ?? '');
ok('Copy link copies a link', link.includes('#code='), `${link.length} characters`);
const other = await context.newPage();
other.on('pageerror', (e) => errors.push(e.message));
await other.goto(link);
await other.waitForFunction(() => (window as unknown as W).sim?.(), undefined, { timeout: 60000 });
await other.waitForSelector('.cm-content', { timeout: 10000 }).catch(() => undefined);
await other.waitForTimeout(1500);
const mineText = await page.evaluate(() => document.querySelector('.cm-content')!.textContent),
  theirs = await other.evaluate(() => document.querySelector('.cm-content')?.textContent);
ok('the link opens the same program', !!theirs && theirs === mineText);
await other.close();
await press('Code');

for (const name of ['Games', 'Break', 'About']) {
  await press(name);
  await page.waitForTimeout(400);
  const open = await page.locator('.panel:not([hidden])').count();
  await press(name);
  await page.waitForTimeout(300);
  const shut = await page.locator('.panel:not([hidden])').count();
  ok(`${name} opens and closes`, open === 1 && shut === 0, `${open}, ${shut}`);
}
// Break something: from then on a healthy console runs alongside.
await press('Break');
const cut = async () => {
  await page.getByRole('button', { name: 'Cut one for me' }).click({ delay: 90 });
  await page.waitForTimeout(1600);
  return page.evaluate(() => {
    const o = (window as never as { sim(): { other?: { odd: Uint8Array } } }).sim().other;
    return o ? o.odd.reduce((n, v) => n + (v ? 1 : 0), 0) : -1;
  });
};
let worst = await cut();
for (let i = 0; i < 5 && worst < 50; i++) worst = Math.max(worst, await cut());
const toll = await page.evaluate(() => (document.querySelector('.toll') as HTMLElement).innerText);
ok('a cut spreads, compared with a healthy console', worst >= 50 && toll.includes('from a healthy console'), toll);
await page.getByRole('button', { name: 'Light up the damage' }).click({ delay: 90 });
await page.waitForTimeout(900);
const lit = await page.evaluate(() => (window as never as { die: { apart: number } }).die.apart);
await page.getByRole('button', { name: 'Mend everything' }).click({ delay: 90 });
await page.waitForTimeout(700);
ok(
  'and mending puts it away',
  lit === 1 && !(await twin()) && (await page.evaluate(() => (window as never as { die: { apart: number } }).die.apart)) === 0,
);
await press('Break');
// A piece from the museum: the right game goes in, is healthy for a moment, and is then broken.
await press('Break');
await page.getByRole('button', { name: 'Museum' }).click({ delay: 90 });
await page.waitForTimeout(400);
const hung = await page.locator('.frame').count();
await page.getByRole('button', { name: /^Butterfly/ }).click({ delay: 90 });
const broke = await page
  .waitForFunction(() => document.querySelectorAll('.wound').length === 1, undefined, { timeout: 12000 })
  .then(
    () => true,
    () => false,
  );
await page.waitForTimeout(2500);
const piece = await page
  .evaluate(
    () =>
      [
        document.querySelector('.story h2')!.textContent,
        location.hash,
        (window as never as { sim(): { other?: { px: Uint8Array }; px: Uint8Array } }).sim(),
      ] as const,
  )
  .then(
    async ([a, b]) =>
      [
        a,
        b,
        await page.evaluate(() => {
          const f = (window as never as { sim(): { other?: { px: Uint8Array }; px: Uint8Array } }).sim();
          return f.other ? f.px.reduce((n, v, i) => n + (v !== f.other!.px[i] ? 1 : 0), 0) : -1;
        }),
      ] as const,
  );
ok(
  'the museum breaks a console on demand',
  hung === 24 && broke && piece[0] === 'Butterfly' && piece[1] === '#game=fractal&cut=234.1' && piece[2] > 1000,
  piece.join(' ').slice(0, 120),
);
await page.getByRole('button', { name: 'Mend everything' }).click({ delay: 90 });
await press('Break');
// Pick a cartridge with the mouse and play it straight away with the keyboard.
await press('Games');
await page.getByRole('button', { name: 'Bricks', exact: true }).click({ delay: 90 });
await page.waitForTimeout(1500);
const keysNow = () =>
  page.evaluate(() => {
    const g = window as never as { chip: { ports: { key: { nets: number[] } } }; sim(): { level: Uint8Array } };
    return g.chip.ports.key.nets.map((n) => (g.sim().level[n] > 127 ? 1 : 0)).join('');
  });
await page.keyboard.down('ArrowLeft');
await page.waitForTimeout(250);
const held = await keysNow();
await page.keyboard.up('ArrowLeft');
ok('keys work after picking a cartridge', held === '10000000', held);
await page.keyboard.down('z');
await page.keyboard.down('Shift');
await page.keyboard.up('Z');
await page.waitForTimeout(250);
const shift = await keysNow();
await page.keyboard.up('Shift');
await page.waitForTimeout(250);
const none = await keysNow();
ok('no key sticks', shift === '00000001' && none === '00000000', `${shift} ${none}`);
await page.keyboard.down('a');
await page.waitForTimeout(250);
const asA = await keysNow();
await page.keyboard.up('a');
await page.waitForTimeout(250);
ok('A on the keyboard is A on the console', asA === '00001000', asA);
await press('Games');

// The two tours: start each, see that it is under way, and take the wheel.
await press('Tour');
const choice = await page.locator('.trips button').count();
await page.getByRole('button', { name: /What happens/ }).click({ delay: 90 });
const parted = await page
  .waitForFunction(() => (document.querySelector('.tally') as HTMLElement).innerText.startsWith('1 wire differs'), undefined, {
    timeout: 20000,
  })
  .then(
    () => true,
    () => false,
  );
await page.waitForTimeout(500);
ok(
  'the button tour starts a second console',
  choice === 2 && parted && (await twin()) && (await caption()) === 'One finger',
  await caption(),
);
await page.mouse.move(700, 300);
await page.mouse.wheel(0, 200);
await page.waitForTimeout(700);
ok('scrolling ends a tour', !(await twin()) && (await page.locator('.tools [aria-pressed=true]').count()) === 0);
// It borrowed the console for Dive. Afterwards the visitor's own cartridge is back, and so is their damage.
await press('Code');
await page.waitForSelector('.cm-content');
await page.waitForTimeout(900);
const after = await page.evaluate(() => document.querySelector('.cm-content')!.textContent!.slice(0, 40));
await press('Code');
ok('the button tour puts the cartridge back', after.startsWith('// Bricks'), after);
await press('Break');
await cut();
await press('Break');
const marks = () =>
  page.evaluate(() =>
    [document.querySelectorAll('.wound').length, (document.querySelector('.wounds') as HTMLElement).hidden ? 1 : 0].join(),
  );
await press('Tour');
await page.getByRole('button', { name: /What happens/ }).click({ delay: 90 });
await page.keyboard.down('z');
await page.waitForTimeout(9000);
const during = await marks(),
  tally = await page.evaluate(() => (document.querySelector('.tally') as HTMLElement).innerText);
await page.keyboard.up('z');
await page.keyboard.press('r');
await page.waitForTimeout(4200);
const mended = await marks();
ok('it uses a sound chip and ignores other fingers', during === '1,1' && tally.startsWith('1 wire differs'), `${during} ${tally}`);
ok('rewinding ends it, and the cut is back', mended === '1,0' && (await page.locator('.tools [aria-pressed=true]').count()) === 0, mended);
await press('Break');
await page.getByRole('button', { name: 'Mend everything' }).click({ delay: 90 });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
ok('Escape puts a tool away', (await page.locator('.panel:not([hidden])').count()) === 0);
await press('Tour');
await page.getByRole('button', { name: /Where does a dot/ }).click({ delay: 90 });
await page.waitForTimeout(3000);
const dot = await caption();
await press('Tour');
await page.waitForTimeout(700);
ok('the dot tour asks about a dot', dot.startsWith('Why is this dot'), dot);
await page.evaluate(() => (document.querySelector('.gauge .mark') as HTMLElement).click());
await page.waitForTimeout(2500);

// Fall without steering, from a corner of the window: the way down should lead to a transistor that is on. Then point at a memory on the way.
const fall = async (to: number) => {
  for (let i = 0; i < 90 && (await page.evaluate(() => (window as never as { dive: { goal: number } }).dive.goal)) > to; i++) {
    await page.mouse.wheel(0, -100);
    await page.waitForTimeout(50);
  }
  await page.waitForTimeout(1500);
};
await page.mouse.move(60, 200);
await fall(6e-7);
const landed = await page.evaluate(() => document.querySelector('.caption')!.textContent!);
ok('a fall that nobody steers ends at a transistor', landed.startsWith('A switch with no moving parts'), landed.slice(0, 60));
await page.evaluate(() => (document.querySelector('.gauge .mark') as HTMLElement).click());
await page.waitForTimeout(2500);
await page.mouse.move(640, 400);
await fall(2.2e-3);
await page.mouse.move(900, 190);
await fall(1.6e-5);
const chosen = await caption();
ok('pointing at a memory goes there', chosen === 'One bit, held in a loop', chosen);
await page.evaluate(() => (document.querySelector('.gauge .mark') as HTMLElement).click());
await page.waitForTimeout(2500);
await page.mouse.move(640, 400);
await fall(0.06);
await page.mouse.down();
await page.mouse.move(640, 700, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(600);
await fall(4e-3);
const slid = await page.evaluate(() => {
  const t = (window as never as { rig: { target: { x: number; y: number } } }).rig.target;
  return Math.hypot(t.x, t.y + 0.013) * 1000;
});
ok('sliding the board aside is respected', slid > 15, `${slid.toFixed(0)} mm from the chip`);
await page.evaluate(() => (document.querySelector('.gauge .mark') as HTMLElement).click());
await page.waitForTimeout(2500);

// Changing your mind in the middle of a flight.
interface G {
  atlas: { place(x: number, y: number): { x: number; y: number }; here: number[] };
  dive: { visit(p: unknown, d: number): void };
  rig: { dist: number; target: { x: number; y: number } };
}
await page.evaluate(() => {
  const g = window as never as G;
  g.dive.visit(g.atlas.place(300000, 200000), 2e-6);
});
await page.waitForTimeout(1200);
await page.evaluate(() => {
  location.hash = '';
  (document.querySelector('.gauge .mark') as HTMLElement).click();
});
await page.waitForTimeout(4000);
const back = await page.evaluate(() => {
  const g = window as never as G;
  return [g.rig.dist, Math.hypot(g.rig.target.x, g.rig.target.y)];
});
ok('a flight can be called off', back[0] > 0.1 && back[1] < 1e-4, back.map((v) => v.toPrecision(2)).join(', '));

// A link to a place with a cut transistor, followed in the same tab; then one with a program that ends.
await page.evaluate(() => {
  location.hash = '#at=1050,850,0.00001&cut=16.2';
});
await page.waitForTimeout(6000);
const there = await page.evaluate(() => {
  const g = window as never as G;
  return [g.atlas.here[0] / 200, g.atlas.here[1] / 200, g.rig.dist, document.querySelectorAll('.wound').length];
});
ok(
  'a link to a place goes there',
  Math.abs(there[0] - 1050) < 0.5 && Math.abs(there[1] - 850) < 0.5 && there[3] === 1,
  there.map((v) => v.toPrecision(4)).join(', '),
);
await page.evaluate(async () => {
  const s = new Response(new Blob(['// Short\nvoid main() { cls(9); }\n']).stream().pipeThrough(new CompressionStream('deflate-raw'))),
    b = new Uint8Array(await s.arrayBuffer());
  (document.querySelector('.gauge .mark') as HTMLElement).click();
  location.hash = `#code=${btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')}`;
});
await page.waitForTimeout(4500);
const over = await page.evaluate(() => [
  document.querySelector('.cm-content')?.textContent ?? '',
  document.querySelector('.caption h2')!.textContent!,
]);
ok('a program link works in an open tab', over[0].includes('Short'));
ok('a program that ends is not called broken', over[1] === 'The program is over', over[1]);
await press('Code');
await page.waitForTimeout(400);
await press('Pause');
await page.waitForTimeout(500);
const p1 = await page.evaluate(() => (window as unknown as W).sim().clocks);
await page.waitForTimeout(500);
const p2 = await page.evaluate(() => (window as unknown as W).sim().clocks);
ok('Pause stops the clock', p1 === p2, `${p2 - p1} ticks went by`);
ok('no errors', !errors.length, errors.join(' | ').slice(0, 400));
await browser.close();
process.exitCode = bad ? 1 : 0;
