// [BROWSER=webkit|firefox] node scripts/mischief.ts [url] [case] : do things in an awkward order, the way real people do, and complain if the page loses track of what is broken.
import { chromium, firefox, type Page, webkit } from 'playwright';
const url = process.argv[2] ?? 'http://localhost:5199/',
  only = process.argv[3],
  which = process.env.BROWSER ?? 'chrome';
const browser =
  which === 'webkit'
    ? await webkit.launch()
    : which === 'firefox'
      ? await firefox.launch({ firefoxUserPrefs: { 'webgl.force-enabled': true, 'layers.acceleration.force-enabled': true } })
      : await chromium.launch({
          channel: 'chrome',
          args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
        });
let bad = 0;
const ok = (what: string, good: boolean, note = '') => {
  if (!good) bad++;
  process.stdout.write(`${good ? 'ok  ' : 'BAD '} ${what}${note ? `: ${note}` : ''}\n`);
};
interface W {
  sim(): { px: Uint8Array; ready: boolean; halted: boolean; other?: { px: Uint8Array } };
  program: { cart: { id: string; title: string } };
  rig: { dist: number };
  copied: string;
}
const open = async (hash = '', wait = 1500) => {
  const p = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  p.on('pageerror', (e) => ok('no errors', false, e.message));
  await p.addInitScript(() => {
    navigator.clipboard.writeText = (t: string) => {
      (window as never as W).copied = t;
      return Promise.resolve();
    };
  });
  await p.goto(url + hash);
  await p.waitForFunction(() => (window as never as W).sim?.(), undefined, { timeout: 60000 });
  await p.waitForTimeout(wait);
  return p;
};
const press = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click({ delay: 90 });
const hang = async (p: Page, title: string) => {
  await press(p, 'Museum');
  await p.getByRole('button', { name: new RegExp(`^${title}`) }).click({ delay: 90 });
};
const wounds = (p: Page, n: number, ms = 20000) =>
  p
    .waitForFunction(
      (n) => {
        const w = document.querySelector('.wounds') as HTMLElement;
        return (w.hidden ? 0 : w.children.length) === n;
      },
      n,
      { timeout: ms },
    )
    .then(
      () => true,
      () => false,
    );
const state = (p: Page) =>
  p.evaluate(() => {
    const g = window as never as W,
      s = g.sim(),
      w = document.querySelector('.wounds') as HTMLElement;
    return {
      cart: g.program.cart.id,
      title: g.program.cart.title,
      cuts: w.hidden ? 0 : w.children.length,
      story: document.querySelector('.breaker h2')!.textContent!,
      hash: location.hash,
      lit: s.px.reduce((n, v) => n + (v ? 1 : 0), 0),
      halted: s.halted,
      light: [...document.querySelectorAll<HTMLElement>('.breaker .row button')].some((b) => !b.hidden && /light/i.test(b.textContent!)),
      same: s.other ? s.other.px.every((v, i) => v === s.px[i]) : undefined,
      focus: document.activeElement?.textContent ?? '',
    };
  });
/** The bytes in the chip's memory: the program, its variables, and whatever was there when the power came on. */
const memory = (p: Page) => p.evaluate(() => [...(window as never as { sim(): { ram: Uint8Array } }).sim().ram]);
const press_tour = async (p: Page) => {
  await press(p, 'Tour');
  await p.getByRole('button', { name: /What happens/ }).click({ delay: 90 });
};
const code = (s: string) => {
  const b = new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('deflate-raw')));
  return b.arrayBuffer().then((a) => `#code=${Buffer.from(a).toString('base64url')}`);
};
const mine = '// Mine\nvoid main() { while (1) { cls(5); rect(20, 20, 30, 30, 9); wait(1); } }\n';

const cases: Record<string, () => Promise<void>> = {
  async tour() {
    const p = await open();
    await press(p, 'Break');
    await hang(p, 'Picket');
    await wounds(p, 1);
    await p.waitForTimeout(2500);
    const before = await state(p);
    await press_tour(p);
    await p.waitForTimeout(3000);
    const during = await state(p);
    await p.keyboard.press('r');
    await press(p, 'Break');
    const back = await wounds(p, 1);
    await p.waitForTimeout(2500);
    const after = await state(p);
    ok(
      'a museum piece comes back alive after a tour',
      during.cuts === 0 &&
        back &&
        after.cart === before.cart &&
        after.lit > before.lit * 0.5 &&
        !after.halted &&
        after.story === before.story,
      `${before.lit} dots, then ${after.lit}; ${after.story}`,
    );
    await p.close();
  },
  async deep() {
    const p = await open('#game=blocks&cut=38869.0', 0);
    await p.mouse.move(550, 380);
    for (let i = 0; i < 40; i++) {
      await p.mouse.wheel(0, -100);
      await p.waitForTimeout(12);
    }
    const there = await wounds(p, 1, 9000);
    await p.waitForTimeout(1800);
    const s = await state(p);
    ok(
      'diving at once does not lose the cut from a link',
      there && s.hash.includes('cut=38869.0') && s.hash.includes('game=blocks'),
      s.hash,
    );
    await p.close();
  },
  async link() {
    const p = await open();
    await press(p, 'Break');
    await hang(p, 'QAMPE');
    await wounds(p, 1);
    await p.evaluate(() => {
      location.hash = '#cut=38793.0';
    });
    await p.waitForTimeout(6500);
    const s = await state(p);
    ok(
      'a link replaces what was there',
      s.cart === 'dive' && s.cuts === 1 && s.hash === '#cut=38793.0',
      `${s.cart}, ${s.cuts} cut, ${s.hash}`,
    );
    await p.close();
  },
  async own() {
    const p = await open(await code(mine));
    await p.waitForTimeout(1500);
    await press(p, 'Break');
    await press(p, 'Cut one for me');
    await wounds(p, 1);
    await press(p, 'Copy link');
    await p.waitForTimeout(500);
    const link = await p.evaluate(() => (window as never as W).copied);
    ok('a link to a broken program has the program in it', /#code=[\w-]+&(at=[^&]+&)?cut=\d+\.\d+$/.test(link), link.slice(-60));
    await p.close();
    const q = await open(new URL(link).hash),
      there = await wounds(q, 1, 9000),
      s = await state(q);
    ok('and brings both along', there && s.title === 'Mine', `${s.title}, ${s.cuts} cut`);
    await press(q, 'Games');
    await q.getByRole('button', { name: 'Bricks', exact: true }).click({ delay: 90 });
    await q.waitForTimeout(1200);
    const away = await state(q);
    await q.getByRole('button', { name: 'Mine', exact: true }).click({ delay: 90 });
    await q.waitForTimeout(1200);
    const home = await state(q);
    ok('your own program stays on the shelf', away.cart === 'bricks' && home.title === 'Mine', `${away.title}, then ${home.title}`);
    await q.close();
  },
  async paused() {
    const p = await open();
    let alike = 0;
    for (let i = 0; i < 6; i++) {
      await p.waitForTimeout(700 + i * 37);
      await press(p, 'Pause');
      await press(p, 'Break');
      await press(p, 'Cut one for me');
      await p.waitForFunction(() => (window as never as W).sim().other, undefined, { timeout: 5000 });
      await p.waitForTimeout(200);
      if ((await state(p)).same) alike++;
      await press(p, 'Mend everything');
      await press(p, 'Break');
      await press(p, 'Play');
    }
    ok('a healthy console starts with the same picture', alike === 6, `${alike} of 6`);
    await p.close();
  },
  async light() {
    const p = await open();
    await press(p, 'Break');
    await press(p, 'Cut one for me');
    await wounds(p, 1);
    let shown = 0;
    for (let i = 0; i < 8; i++) {
      await press_tour(p);
      await p.waitForTimeout(700 + i * 90);
      await p.keyboard.press('r');
      await press(p, 'Break');
      await wounds(p, 1);
      await p.waitForTimeout(600);
      if ((await state(p)).light) shown++;
      await press(p, 'Break');
      await press(p, 'Break');
    }
    ok('the damage can be lit up after a tour', shown === 8, `${shown} of 8`);
    await p.close();
  },
  async mend() {
    const p = await open();
    await press(p, 'Break');
    await press(p, 'Cut one for me');
    await wounds(p, 1);
    await p.waitForTimeout(1500);
    await p.evaluate(() => {
      location.hash += ',38793.0';
    });
    await p.waitForTimeout(300);
    await press(p, 'Mend everything');
    await p.waitForTimeout(5000);
    const s = await state(p);
    ok('mending also stops a cut that is on its way', s.cuts === 0, `${s.cuts} cuts, ${s.story}`);
    await hang(p, 'Butterfly');
    await p.waitForTimeout(400);
    await press(p, 'Games');
    await p.getByRole('button', { name: 'Bricks', exact: true }).click({ delay: 90 });
    await p.waitForTimeout(300);
    await press(p, 'Break');
    const t = await state(p);
    ok('another game ends the story of the last', t.story === 'Break something', t.story);
    await p.close();
  },
  async again() {
    const p = await open();
    await press(p, 'Break');
    await press(p, 'Cut one for me');
    await wounds(p, 1);
    await p.waitForTimeout(1200);
    await press(p, 'Games');
    await p.getByRole('button', { name: 'Dive', exact: true }).click({ delay: 90 });
    await p.waitForTimeout(2000);
    const s = await state(p);
    ok('the address still knows what is broken', s.cuts === 1 && s.hash.includes('cut='), s.hash);
    await p.close();
  },
  async quick() {
    const p = await open();
    await press(p, 'Games');
    const bricks = async () => {
        await p.getByRole('button', { name: 'Bricks', exact: true }).click({ delay: 90 });
        await p.waitForTimeout(2500);
        return memory(p);
      },
      one = await bricks(),
      two = await bricks();
    await press(p, 'Games');
    const fixed = one.flatMap((v, i) => (v === two[i] ? [i] : [])); // what two goes at the same game have in common is the game
    await press_tour(p);
    await p.waitForTimeout(2500);
    await press(p, 'Tour');
    await press_tour(p);
    await p.waitForTimeout(60);
    await press(p, 'Tour');
    await p.waitForTimeout(3500);
    const s = await state(p),
      now = await memory(p),
      same = fixed.filter((i) => now[i] === two[i]).length / fixed.length;
    ok(
      'the game under the label is the one that runs',
      s.cart === 'bricks' && same > 0.9,
      `${s.cart}, ${Math.round(same * 100)}% of the program is there`,
    );
    await p.close();
  },
  async focus() {
    const p = await open();
    await press(p, 'Break');
    await p.getByRole('button', { name: 'Museum', exact: true }).focus();
    await p.keyboard.press('Enter');
    const piece = p.getByRole('button', { name: /^Butterfly/ });
    await piece.focus();
    await p.keyboard.press('Enter');
    await p.waitForTimeout(200);
    const s = await state(p);
    ok('the keyboard keeps its place', s.focus === 'Museum', s.focus.slice(0, 30));
    await p.close();
  },
  async fix() {
    const p = await open('#fix=2'),
      panel = () =>
        p.evaluate(() => {
          const e = document.querySelector('.repair') as HTMLElement;
          return e.hidden ? 'closed' : e.querySelector('h2')!.textContent!;
        }),
      twin = () => p.evaluate(() => !!(window as never as W).sim().other),
      stop = async () => {
        await p.getByRole('button', { name: 'Stop at the first mistake' }).click({ timeout: 20000, delay: 90 });
        await p.getByRole('button', { name: 'Show me where' }).waitFor({ timeout: 20000 });
      };
    await stop();
    const lit = await p.evaluate(() =>
      (window as never as { sim(): { other: { odd: Uint8Array } } }).sim().other.odd.reduce((n, v) => n + (v ? 1 : 0), 0),
    );
    ok('a link to a repair stops at the first mistake', lit > 0 && lit < 9, `${lit} wires`);
    const tap = async () => {
      await p.evaluate(() => {
        const g = window as never as {
            find: { cellBox(i: number): number[] };
            atlas: { place(x: number, y: number): unknown };
            dive: { visit(a: unknown, d: number): void };
          },
          b = g.find.cellBox(38869);
        g.dive.visit(g.atlas.place((b[0] + b[2]) / 2, (b[1] + b[3]) / 2), 2.2e-5);
      });
      await p.waitForTimeout(3500);
      const q = await p.evaluate(() => {
        const g = window as never as {
            find: { cellBox(i: number): number[] };
            atlas: { project(x: number, y: number): { x: number; y: number } };
          },
          b = g.find.cellBox(38869);
        return g.atlas.project((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
      });
      await p.mouse.click(q.x, q.y);
      await p.waitForTimeout(500);
    };
    await tap();
    const found = await panel();
    await press(p, 'Mend it');
    await p.waitForTimeout(1500);
    const s = await state(p);
    ok(
      'the broken gate can be found and mended',
      found === 'That is the one' &&
        (await panel()).startsWith('Mended in') &&
        s.cuts === 0 &&
        !(await twin()) &&
        s.hash === '#game=blocks',
      `${found}, ${await panel()}, ${s.hash}`,
    );
    await press(p, 'Next in line');
    await stop();
    await press_tour(p);
    await p.waitForTimeout(3000);
    const tour = await panel();
    await p.keyboard.press('r');
    await press(p, 'Tour').catch(() => {});
    await p.waitForTimeout(1200);
    const t = await state(p);
    ok('a tour puts the repair away', tour === 'closed' && t.cuts === 0 && t.hash === '', `${tour}, ${t.hash}`);
    await press(p, 'Fix');
    await p.getByRole('button', { name: /Next in line|Take the first one|Back to no/ }).click({ delay: 90 });
    await stop();
    await press(p, 'Break');
    await p.waitForTimeout(800);
    ok('so does breaking something else', (await panel()) === 'closed' && !(await twin()));
    await press(p, 'Cut one for me');
    await wounds(p, 1);
    await press(p, 'Fix');
    await p.waitForTimeout(400);
    await p.getByRole('button', { name: /Next in line|Take the first one|Back to no/ }).click({ delay: 90 });
    await stop();
    const u = await state(p);
    ok('a repair begins with a whole chip', u.cuts === 0, `${u.cuts} cuts`);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(700);
    const v = await state(p);
    const w = await wounds(p, 1);
    ok(
      'closing the shop gives the console back, with its own cut',
      (await panel()) === 'closed' && !v.hash.startsWith('#fix') && w,
      v.hash,
    );
    const clocks = () => p.evaluate(() => (window as never as { sim(): { clocks: number } }).sim().clocks),
      a = await clocks();
    await p.waitForTimeout(600);
    ok('and time goes on', (await clocks()) !== a);
    await p.close();
  },
  async bench() {
    interface G {
      repair: { state: string; n: number; middle: number; job: { cut: [number, number] }; pick: unknown };
      rig: { dist: number };
      dive: { visit(a: unknown, d: number): void };
      atlas: { place(x: number, y: number): unknown; project(x: number, y: number): { x: number; y: number } | undefined };
      find: {
        cellBox(i: number): number[];
        cellsNear(x: number, y: number, r: number): number[];
        chipCell(i: number): { p?: number[] } | undefined;
      };
      sim(): { clocks: number; px: Uint8Array; other?: { odd: Uint8Array } };
    }
    const at = (p: Page) =>
        p.evaluate(() => {
          const r = (window as never as G).repair;
          return { state: r.state, n: r.n };
        }),
      until = (p: Page, s: string) => p.waitForFunction((s) => (window as never as G).repair.state === s, s, { timeout: 20000 }),
      shown = (p: Page) =>
        p.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('.repair button')]
            .filter((b) => !b.hidden)
            .map((b) => b.textContent!)
            .join(', '),
        );
    const clocks = (p: Page) => p.evaluate(() => (window as never as G).sim().clocks),
      take = async (p: Page, name: RegExp | string) =>
        p.locator('.repair button', { hasText: name }).first().click({ delay: 90, timeout: 20000 });
    // Closed while the game is going wrong: it starts again. A twin that never left the shelf says what it should look like.
    let p = await open('#fix=5', 1000);
    await until(p, 'running');
    await p.waitForTimeout(5000);
    const before = await clocks(p);
    await press(p, 'Fix');
    await p.waitForTimeout(3000);
    const after = await clocks(p);
    ok('a console that comes back broken starts again', after < before, `${before} ticks, then ${after}`);
    await press(p, 'Fix');
    const offer = await shown(p);
    await take(p, 'Back to no. 5');
    const again = await at(p);
    ok('a repair closed by accident can be picked up again', offer === 'Back to no. 5' && again.n === 5, offer);
    await until(p, 'running');
    await p.evaluate(() => {
      location.hash = '#fix=400';
    });
    await p.waitForTimeout(500);
    const h1 = await p.evaluate(() => location.hash);
    await p.evaluate(() => {
      location.hash = '#at=900,900,1e-4';
    });
    await p.waitForTimeout(1800);
    const h2 = await p.evaluate(() => location.hash);
    ok('the address stays with the job', h1 === '#fix=5' && h2 === '#fix=5' && (await at(p)).state === 'running', `${h1}, ${h2}`);
    await p.evaluate(() => {
      location.hash = '#cut=38793.0';
    });
    await p.waitForTimeout(500);
    const c = await at(p),
      one = await wounds(p, 1);
    ok('a link to a cut puts the repair away', c.state === 'idle' && one, `${c.state}`);
    await p.close();
    // Playing with Space must not press anything.
    p = await open();
    await press(p, 'Fix');
    await take(p, 'Take the first one');
    await p.mouse.move(700, 300);
    for (let i = 0; i < 40 && (await at(p)).state !== 'running'; i++) {
      await p.keyboard.press('Space');
      await p.waitForTimeout(150);
    }
    for (let i = 0; i < 4; i++) {
      await p.keyboard.press('Space');
      await p.waitForTimeout(150);
    }
    const played = (await at(p)).state;
    ok('playing does not press the buttons', played === 'running', played);
    // Stop, and think better of it at once.
    await p.evaluate(() => {
      const b = (t: string) => [...document.querySelectorAll<HTMLElement>('button')].find((e) => e.textContent === t && !e.hidden)!;
      b('Stop at the first mistake').click();
      b('Fix').click();
    });
    await p.waitForTimeout(2500);
    const c0 = await clocks(p);
    await p.waitForTimeout(700);
    ok('time goes on after a hasty stop', (await clocks(p)) !== c0);
    // Only a keyboard: down to the guilty gate with the arrows and +, or as here, straight there, and then a button.
    await press(p, 'Fix');
    await take(p, 'Back to no. 1');
    await until(p, 'running');
    await take(p, 'Stop at the first mistake');
    await until(p, 'stopped');
    await p.waitForTimeout(3500);
    const far = await p.evaluate(() => (window as never as G).rig.dist);
    const gate = await p.evaluate(() => {
      const g = window as never as G,
        i = g.repair.job.cut[0],
        b = g.find.cellBox(i);
      g.dive.visit(g.atlas.place((b[0] + b[2]) / 2, (b[1] + b[3]) / 2), 1.5e-5);
      return i;
    });
    await p.waitForTimeout(3500);
    const mouse = await shown(p);
    await p.keyboard.press('+');
    await p.waitForTimeout(600);
    const typed = await shown(p),
      mid = await p.evaluate(() => (window as never as G).repair.middle);
    await p.locator('.repair button', { hasText: 'This one' }).focus();
    await p.keyboard.press('Enter');
    await p.waitForTimeout(400);
    const f = await at(p);
    ok(
      'the keyboard can point at a gate',
      !mouse.includes('This one') && typed.includes('This one') && mid === gate && f.state === 'found',
      `${typed}; ${f.state}`,
    );
    ok('the first view is close enough to tap', far < 7e-5, `${far}`);
    await take(p, 'Mend it');
    await p.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error('no'));
    });
    await take(p, 'Copy result');
    await p.waitForTimeout(200);
    const h3 = await p.evaluate(() => location.hash);
    ok('when copying fails, the address is there', h3 === '#fix=1' && (await shown(p)).includes('address bar'), h3);
    // Whoever comes back later goes on where they were. A console that they gave up on is still in line.
    await p.reload();
    await p.waitForFunction(() => (window as never as W).sim?.());
    await p.waitForTimeout(1800);
    if (!(await p.evaluate(() => (document.querySelector('.repair') as HTMLElement).hidden))) await press(p, 'Fix');
    await p.evaluate(() => history.replaceState(null, '', location.pathname));
    await p.reload();
    await p.waitForFunction(() => (window as never as W).sim?.());
    await p.waitForTimeout(1800);
    await press(p, 'Fix');
    const next = await shown(p),
      told = await p.evaluate(() => document.querySelector('.repair .story')!.textContent!);
    await take(p, 'Take no. 2');
    await until(p, 'running');
    await take(p, 'Give up');
    await take(p, 'Mend it');
    await p.waitForTimeout(300);
    const gone = await p.evaluate(() => `${localStorage.getItem('mended')} ${document.querySelector('.repair .story')!.textContent!}`);
    ok(
      'the shop remembers what was mended',
      next === 'Take no. 2' && told.includes('mended 1 of 158') && gone.startsWith('[1]') && gone.includes('are 156 more'),
      `${next}; ${gone}`,
    );
    await p.close();
    // Their own game, and their own cut, come back.
    p = await open('#game=blocks');
    await p.waitForTimeout(2500);
    await press(p, 'Break');
    await press(p, 'Cut one for me');
    await wounds(p, 1);
    const own = (await state(p)).hash;
    await press(p, 'Fix');
    await take(p, 'Take the first one');
    await until(p, 'running');
    const none = await wounds(p, 0, 500);
    await press(p, 'Fix');
    const back = await wounds(p, 1),
      s = await state(p);
    ok('the console comes back as it was left', none && back && s.cart === 'blocks', `${s.cart}, ${s.cuts} cuts, ${own}`);
    await p.close();
    // So does a program of their own, and its address.
    const link = await code(mine);
    p = await open(link);
    await press(p, 'Fix');
    await take(p, 'Take the first one');
    await until(p, 'running');
    await press(p, 'Fix');
    await p.waitForTimeout(1500);
    const program = await state(p);
    ok(
      'and so does their own program',
      program.title === 'Mine' && program.hash === link,
      `${program.title}, ${program.hash.slice(0, 20)}`,
    );
    await p.close();
    // Damage that was lit before the job is not lit during it.
    p = await open();
    await press(p, 'Break');
    await press(p, 'Cosmic ray');
    await p.waitForTimeout(400);
    await press(p, 'Light up the damage').catch(() => {});
    await press(p, 'Fix');
    await take(p, 'Take the first one');
    await until(p, 'running');
    const lit = await p.evaluate(() => (window as never as { breaker: { lit: boolean } }).breaker.lit);
    ok('nothing is lit before the first mistake', !lit);
    await p.close();
    // The label under the pointer names the gate that a tap would judge.
    p = await open('#fix=1');
    await until(p, 'running');
    await take(p, 'Stop at the first mistake');
    await until(p, 'stopped');
    await p.waitForTimeout(2500);
    let same = 0,
      seen = 0;
    const odd: string[] = [];
    for (let i = 0; i < 40 && seen < 14; i++) {
      await p.mouse.move(520 + ((i * 137) % 480), 150 + ((i * 91) % 430));
      await p.waitForTimeout(160);
      const label = await p.evaluate(() => {
        const e = document.querySelector<HTMLElement>('.tag');
        return e?.classList.contains('on') ? (e.querySelector('b')?.textContent ?? '') : '';
      });
      if (!label || /^[01]$|clock/i.test(label)) continue;
      await p.mouse.down();
      await p.waitForTimeout(60);
      await p.mouse.up();
      await p.waitForTimeout(120);
      if ((await at(p)).state !== 'stopped') break;
      const v = await p.evaluate(() => document.querySelector('.repair .verdict')!.textContent!);
      seen++;
      if (v.toLowerCase().includes(label.toLowerCase().replace(/^an? /, ''))) same++;
      else odd.push(`${label} / ${v.slice(0, 60)}`);
    }
    ok('the label and the verdict agree', seen > 3 && same === seen, `${same} of ${seen} ${odd.slice(0, 2).join('; ')}`);
    await p.close();
  },
  async steer() {
    interface G {
      rig: { dist: number; target: { x: number; y: number }; hit(nx: number, ny: number, z: number): { x: number; y: number } | undefined };
      dive: { under(nx: number, ny: number): { x: number; y: number }; heart: { x: number; y: number } };
    }
    const where = (p: Page) =>
        p.evaluate(() => {
          const g = window as never as G;
          return { d: g.rig.dist, x: g.rig.target.x, y: g.rig.target.y, hx: g.dive.heart.x, hy: g.dive.heart.y };
        }),
      under = (p: Page, x: number, y: number) =>
        p.evaluate(
          ([x, y]) => {
            const h = (window as never as G).dive.under((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2);
            return { x: h.x, y: h.y };
          },
          [x, y],
        );
    const fall = async (p: Page, to: number) => {
      for (let i = 0; i < 200 && (await where(p)).d > to; i++) {
        await p.mouse.wheel(0, -60);
        await p.waitForTimeout(45);
      }
      await p.waitForTimeout(900);
    };
    for (const [name, x, y, first] of [
      ['pointing works after the gauge', 700, 600, false],
      ['and at a place that was pointed at before', 700, 600, true],
      ['and close to the middle', 610, 450, false],
    ] as const) {
      const p = await open();
      if (first) {
        await p.mouse.move(x, y);
        for (let i = 0; i < 3; i++) {
          await p.mouse.wheel(0, -60);
          await p.waitForTimeout(80);
        }
      }
      await p.getByRole('button', { name: /1 mm/ }).first().click({ delay: 90 });
      await p.waitForTimeout(3500);
      await p.mouse.move(x, y);
      const goal = await under(p, x, y);
      await fall(p, 2e-6);
      const e = await where(p),
        off = Math.hypot(e.x - goal.x, e.y - goal.y) * 1e6;
      ok(name, off < 25, `${off.toFixed(1)} µm off`);
      await p.close();
    }
    for (const [x, y] of [
      [820, 200],
      [640, 300],
      [550, 380],
      [250, 620],
    ] as const) {
      const p = await open();
      await p.mouse.move(x, y);
      await p.evaluate(() => {
        const g = window as never as G & { worst: number },
          r = g.rig;
        let last = { x: r.target.x, y: r.target.y, t: performance.now() };
        g.worst = 0;
        const look = () => {
          const t = performance.now();
          if (t - last.t > 90) {
            if (r.dist < 0.03 && r.dist > 1e-3)
              g.worst = Math.max(g.worst, (Math.hypot(r.target.x - last.x, r.target.y - last.y) / (r.dist * 0.73)) * (100 / (t - last.t)));
            last = { x: r.target.x, y: r.target.y, t };
          }
          requestAnimationFrame(look);
        };
        look();
      });
      await fall(p, 1e-6);
      const e = await where(p),
        worst = await p.evaluate(() => (window as never as { worst: number }).worst);
      ok(
        `a careless fall from ${x}, ${y} ends among the gates`,
        Math.hypot(e.x - e.hx, e.y - e.hy) < 3e-5 && worst < 1.5,
        `${(Math.hypot(e.x - e.hx, e.y - e.hy) * 1e6).toFixed(1)} µm from the heart, at most ${worst.toFixed(2)} screens in a tenth of a second`,
      );
      await p.close();
    }
  },
  async guest() {
    const p = await open(),
      h = await code(mine);
    await press_tour(p);
    await p.waitForTimeout(3000);
    await p.evaluate((h) => {
      location.hash = h;
    }, h);
    await p.waitForTimeout(3000);
    const s = await state(p);
    ok('a program link beats a tour', s.title === 'Mine', s.title);
    await p.close();
  },
};
for (const [name, run] of Object.entries(cases))
  if (!only || only === name)
    await run().catch((e: unknown) => ok(name, false, (e instanceof Error ? e.message : String(e)).split('\n').slice(0, 4).join(' ')));
await browser.close();
process.exitCode = bad ? 1 : 0;
