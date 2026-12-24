// node scripts/film.ts loop|dot|press|fix out.mp4 [WxH] [first second] [last second] : film the page one frame at a time, with sound.
// node scripts/film.ts loop out.png WxH 0.5,4.2,... : only the pictures at those moments, as out-0.png and so on.
// JOB=n is the console to repair (7).
// WARM=n lets n frames of the game go by first (200). PLAIN=1 leaves out the words and the ruler. SCOUT=1 films nothing and reports how long the transistor on the way down is switched on.
// The page's clock is replaced, and the simulator is told to work out exactly one frame, so nothing is ever dropped.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, openSync, writeSync } from 'node:fs';
import { chromium } from 'playwright';

const [, , scene = 'loop', out = 'tmp/loop.mp4', size = '1080x1350', from = '0', to = '1e9'] = process.argv,
  [w, h] = size.split('x').map(Number);
const FPS = 60,
  STEP = 16,
  BLEND = 14; // the fake clock hands out frames every 16 ms

/** Depths worth lingering at: [distance in metres, decades per second]. */
const SPEED: [number, number][] = [
  [0.46e-9, 0.14],
  [0.8e-9, 0.32],
  [2.4e-9, 0.24],
  [6e-9, 0.6],
  [2.5e-8, 0.36],
  [1.1e-7, 1.0],
  [5e-7, 0.3],
  [1.1e-6, 0.2],
  [3e-6, 0.55],
  [1.1e-5, 0.32],
  [4e-5, 0.62],
  [2.6e-4, 0.5],
  [2.4e-3, 0.28],
  [8e-3, 0.5],
  [0.05, 0.62],
  [0.2, 0.42],
  [0.46, 0.14],
];
const LINES: [number, number, string][] = [
  [0.46, 0.13, 'A game console.'],
  [0.075, 0.017, 'Its circuit board.'],
  [7e-3, 1.1e-3, 'Its only chip.'],
  [5e-4, 6e-5, 'Real wires, live.'],
  [2.6e-5, 5e-6, 'Logic gates.'],
  [2e-6, 3e-7, 'One transistor.'],
  [5e-8, 9e-9, 'Atoms.'],
  [3.6e-9, 1.3e-9, '…wait.'],
];

const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--use-angle=metal',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--run-all-compositor-stages-before-draw',
    '--disable-checker-imaging',
    '--disable-threaded-animation',
  ],
}); // finish painting before each picture
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
page.on('pageerror', (e) => process.stderr.write(`PAGE ERROR ${e.message}\n`));
await page.clock.install();
await page.goto(process.env.URL ?? 'http://localhost:5199/');
await page.waitForFunction(() => (window as never as { sim?: () => unknown }).sim?.(), undefined, { timeout: 60000 });
await page.waitForTimeout(2500);
await page.clock.pauseAt(Date.now() + 1500);

/* eslint-disable @typescript-eslint/no-explicit-any */
await page.evaluate(
  ({ scene, SPEED, LINES, plain }) => {
    const g = window as any,
      { rig, dive, atlas, tour, hud, stage } = g;
    hud.hint();
    dispatchEvent(new KeyboardEvent('keydown', { key: 'F13' })); // no idle swaying
    const css = document.createElement('style');
    document.head.append(css);
    const zoom = innerWidth / (innerWidth < innerHeight ? 560 : 1180);
    css.textContent = `.tools, ${scene === 'press' || scene === 'fix' ? '' : '.mini, '}.hint, .tag, .names, .name { display: none !important } .hud, .film { zoom: ${zoom} } .gauge .like { display: none } .gauge .turtle { will-change: auto !important; filter: none !important }
    .film { position: fixed; left: 26px; right: 26px; bottom: 34px; font-size: 40px; font-weight: 830; line-height: 1.05; letter-spacing: -0.02em; font-variation-settings: "CASL" 1, "CRSV" 1, "slnt" -6; color: var(--ink); text-shadow: 0 1px 18px rgb(0 0 0 / calc(0.55 * (1 - var(--ink-day-share)))); }
    ${scene === 'fix' ? '.panel, .caption, .shade { display: none !important } .film { top: 28px; bottom: auto; text-align: center; text-wrap: balance; font-size: 36px } .mini { left: 30px !important; right: auto !important; bottom: 26px !important; zoom: 0.84 }' : scene === 'loop' ? '.caption, .shade { display: none !important }' : '.caption .pace button { display: none } .caption { width: 24rem }'}`;
    if (plain === true) css.textContent += '.film, .hud { display: none !important }';
    const line = document.createElement('div');
    line.className = 'film';
    document.body.append(line);
    const heard: number[] = [];
    g.speaker.play = (v: Float32Array) => {
      for (const x of v) heard.push(x);
    };
    g.listen = () => heard.splice(0);
    g.send({ t: 'sound', on: true });
    const yieldTo = () =>
      new Promise<void>((r) => {
        const c = new MessageChannel();
        c.port1.onmessage = () => {
          c.port1.close();
          r();
        };
        c.port2.postMessage(0);
      });
    /** One frame of the chip, and everything the style sheet is animating. */
    g.advance = async (dt: number) => {
      const was = g.sim();
      g.send({ t: 'advance', dt });
      while (g.sim() === was) await yieldTo();
      for (const a of document.getAnimations()) {
        if (a.playState === 'running') a.pause();
        a.currentTime = Number(a.currentTime ?? 0) + dt * 1000;
        if (Number(a.currentTime) >= Number(a.effect?.getComputedTiming().endTime ?? 0)) a.finish();
      }
    };
    if (scene === 'fix') {
      // The way back to the broken gate: from the wrong wire furthest from it, always through an input that is wrong already.
      const { repair, chip, layout, find } = g,
        from = new Map<number, number>();
      chip.cells.forEach(
        (c: any, k: number) =>
          c.p &&
          chip.types[c.t].pins.forEach(([, d]: any, i: number) => {
            if (d === 'o') from.set(c.p[i], k);
          }),
      );
      const trail = () => {
        const odd = g.sim().other.odd as Uint8Array,
          up = (k: number, seen: number[]): number[] => {
            let best: number[] = [];
            chip.types[chip.cells[k].t].pins.forEach(([, d]: any, i: number) => {
              const n = chip.cells[k].p[i],
                q = from.get(n);
              if (d === 'i' && odd[n] > 127 && q !== undefined && !seen.includes(q)) {
                const t = up(q, [...seen, q]);
                if (t.length > best.length) best = t;
              }
            });
            return [k, ...best];
          };
        const all = [...odd].flatMap((v, i) => (v > 127 && from.has(i) ? [up(from.get(i)!, [from.get(i)!])] : []));
        return all.sort((a, b) => b.length - a.length)[0].map((k) => layout.get('instCell').indexOf(k) as number);
      };
      const press = (id: string) => repair.buttons.get(id).click(),
        count = (n: number) =>
          n === 1
            ? 'One wire is wrong.'
            : `${['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][n - 2] ?? n} wires are wrong.`,
        look = (inst: number) => {
          const b = find.cellBox(inst);
          dive.visit(atlas.place((b[0] + b[2]) / 2, (b[1] + b[3]) / 2), inst === way[way.length - 1] ? 2.2e-5 : 3.2e-5);
        };
      let way: number[] = [],
        at = 0,
        since = 0,
        text = '',
        shown = 0;
      type Step = { say?: string | (() => string); go?: () => void; until?: () => boolean; wait: number };
      const steps: Step[] = [
        { say: () => `“${document.querySelector('.repair h2')!.textContent!.replace(/[“”]/g, '')}”`, wait: 3.6 },
        { say: 'One of its 765,382 transistors is cut.', wait: 3 },
        { say: 'Stop time at the first mistake.', go: () => press('stop'), until: () => repair.state === 'stopped', wait: 2.6 },
        {
          say: () => count(repair.lands.length),
          go: () => {
            way = trail();
          },
          wait: 2.2,
        },
        {
          say: 'Follow them back, gate by gate.',
          go: () => {
            steps.splice(
              at + 1,
              0,
              ...way.slice(1, -1).map((i) => ({ go: () => look(i), wait: Math.max(0.85, Math.min(1.7, 10 / way.length)) })),
            );
            look(way[0]);
          },
          wait: 2.5,
        },
        { say: 'What goes in is right. What comes out is wrong.', go: () => look(way[way.length - 1]), wait: 3.8 },
        { say: 'Found it.', go: () => repair.pick(way[way.length - 1], g.sim()), wait: 4 },
        {
          say: 'Mended.',
          go: () => {
            press('mend');
            back();
          },
          wait: 4.6,
        },
      ];
      const back = () => {
        dive.goal = 0.5;
        dive.aim({ x: 0, y: -0.003 });
      };
      hud.click('fix');
      repair.take(plain);
      back();
      css.textContent += `.wounds { zoom: ${1 / zoom} } .wound svg { scale: 2.4 }`;
      /** Called before every frame. False when it is over. */
      g.direct = (dt: number) => {
        if (repair.state === 'arriving') return true;
        const s = steps[at];
        if (!s) return false;
        if (!since) {
          s.go?.();
          if (s.say) {
            text = typeof s.say === 'string' ? s.say : s.say();
            shown = 0;
          }
        }
        since += dt;
        shown += dt;
        line.textContent = text;
        line.style.opacity = String(Math.min(1, shown * 4));
        if (since >= s.wait && (s.until?.() ?? true)) {
          at++;
          since = 0;
        }
        return true;
      };
      g.arrived = () => repair.state !== 'arriving';
      return;
    }
    if (scene !== 'loop') return;
    // Fall in a dead straight line towards one atom under one transistor.
    g.toy.paint = () => {};
    const T = tour.target(),
      f = atlas.place(T.x, T.y),
      P = { ...f, z: dive.site.z },
      L0 = Math.log10(0.46),
      N = 9,
      table: number[] = [0];
    let s = 0;
    const speed = (l: number) => {
      for (let i = 1; i < SPEED.length; i++) {
        const a = Math.log10(SPEED[i - 1][0]),
          b = Math.log10(SPEED[i][0]);
        if (l <= b) {
          const t = Math.max(0, (l - a) / (b - a)),
            k = t * t * (3 - 2 * t);
          return SPEED[i - 1][1] + (SPEED[i][1] - SPEED[i - 1][1]) * k;
        }
      }
      return SPEED[SPEED.length - 1][1];
    };
    while (s < N + 1.2) {
      s += speed(((L0 - s + N * 10 - Math.log10(0.46e-9)) % N) + Math.log10(0.46e-9)) / 1000;
      table.push(s);
    }
    g.length = table.findIndex((v) => v >= N) / 1000;
    let t = 0;
    dive.pilot = () => {
      const d = 0.46 * 10 ** -table[Math.min(table.length - 1, Math.round(t * 1000))],
        k = Math.max(0, d - 6e-6) / 0.46; // straight above it well before the slice is cut
      rig.target.x = P.x * (1 - k);
      rig.target.y = P.y * (1 - k);
      rig.target.z = P.z * (1 - k);
      rig.dist = d;
      dive.goal = d;
      dive.turnBy = 0.5 * Math.sin(Math.PI * Math.min(1, Math.max(0, (Math.log10(d) + 5.7) / 4.4))) ** 2;
      const say = LINES.find(([a, b]) => d <= a * 1.02 && d >= b) ?? (d < 0.48e-9 ? LINES[0] : undefined);
      if (say) {
        const e = Math.min(1, say === LINES[0] ? 1 : Math.log10(say[0] / d) * 9, Math.log10(d / say[1]) * 9 * (d < 0.48e-9 ? 1e9 : 1));
        line.textContent = say[2];
        line.style.opacity = String(Math.max(0, e));
      } else line.style.opacity = '0';
      return true;
    };
    g.at = (v: number) => {
      t = v;
    };
    stage.resize(innerWidth, innerHeight, 2, rig.camera);
  },
  { scene, SPEED, LINES, plain: scene === 'fix' ? Number(process.env.JOB ?? 7) : !!process.env.PLAIN },
);

if (scene === 'dot' || scene === 'press')
  await page.evaluate((scene) => {
    (window as any).hud.click('tour');
    (document.querySelector(`[data-trip=${scene}]`) as HTMLElement).click();
  }, scene);
const total = scene === 'loop' ? Math.round((await page.evaluate(() => (window as any).length)) * FPS) : Infinity,
  first = Math.round((Number(from) || 0) * FPS),
  end = Math.min(total, Math.round(Number(to) * FPS));
process.stdout.write(`${scene}: ${total} frames\n`);
const warm = async (n: number) => {
  for (let k = 0; k < n; k++) {
    await page.evaluate((dt) => (window as any).advance(dt), STEP / 1000);
    await page.clock.runFor(STEP);
  }
};
// From the first frame on, the chip's time is ours. Then begin at the beginning, so that it does not matter how long the page took to load.
await warm(1);
if (scene !== 'fix')
  await page.evaluate(() => {
    const g = window as any;
    g.send({ t: 'cart', program: g.program.built.bytes });
  });
await warm(Number(process.env.WARM ?? 200));
if (process.env.SCOUT) {
  let line = '';
  for (let i = 0; i < 1010; i++) {
    await page.evaluate((t) => (window as any).at(t), i / FPS);
    await warm(1);
    if (i < 770 || i % 12) continue;
    line += await page.evaluate(() => {
      const g = window as any,
        r = g.deep.at((g.rig.target.x - g.deep.anchor.x) / 1e-9);
      return !r ? '?' : g.die.volts[r.net] > 127 ? '#' : '.';
    });
  }
  process.stdout.write(`WARM=${process.env.WARM}: ${line} at tick ${await page.evaluate(() => (window as any).sim().clocks)}\n`);
  await browser.close();
  process.exit(0);
}
if (out.endsWith('.png')) {
  for (const [i, t] of from.split(',').map(Number).entries()) {
    for (let k = 90; k >= 0; k--) {
      await page.evaluate((t) => (window as any).at(t), Math.max(0, t - k / FPS));
      await page.evaluate((dt) => (window as any).advance(dt), STEP / 1000);
      await page.clock.runFor(STEP);
    }
    await new Promise((r) => setTimeout(r, 300));
    await page.screenshot({ path: out.replace('.png', `-${i}.png`) });
  }
  await browser.close();
  process.exit(0);
}
// Picture and sound are written down separately and put together at the end.
const RAW = `${out}.raw.mp4`,
  PCM = `${out}.f32`,
  pcm = openSync(PCM, 'w');
const ff = spawn(
  'ffmpeg',
  [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'image2pipe',
    '-framerate',
    String(FPS),
    '-c:v',
    'mjpeg',
    '-i',
    '-',
    '-vf',
    `scale=${w}:${h}:flags=lanczos`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '8',
    '-pix_fmt',
    'yuv420p',
    RAW,
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
const t0 = Date.now(),
  whole = scene === 'loop' && end === total;
let n = 0,
  started = false,
  ended = 0,
  samples = 0;
for (let i = scene === 'loop' ? Math.max(0, first - 40) : 0; i < end + (whole ? BLEND : 0); i++) {
  if (scene === 'loop') await page.evaluate((t) => (window as any).at(t), i / FPS);
  await page.evaluate((dt) => (window as any).advance(dt), STEP / 1000);
  await page.clock.runFor(STEP);
  const heard = await page.evaluate(() => (window as any).listen() as number[]);
  if (scene === 'fix') {
    if (!(await page.evaluate((dt) => (window as any).direct(dt), 1 / FPS))) break;
    if (!started) {
      started = await page.evaluate(() => (window as any).arrived());
      continue;
    }
  } else if (scene !== 'loop') {
    const on = await page.evaluate((s) => (window as any)[s === 'dot' ? 'tour' : 'press'].on as boolean, scene);
    if (on) started = true;
    else if (started && ++ended > 150) break;
    if (!started) {
      if (i % 10 === 0) await page.clock.runFor(130 - STEP);
      continue;
    }
  }
  if (i < first) continue;
  await new Promise((r) => setTimeout(r, 45)); // or the lettering may be caught half painted
  const jpg = await page.screenshot({ type: 'jpeg', quality: 96 });
  if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once('drain', r));
  n++;
  writeSync(pcm, Buffer.from(new Float32Array(heard).buffer));
  samples += heard.length;
  if (n % 200 === 0) process.stdout.write(`${n} frames, ${((Date.now() - t0) / n).toFixed(0)} ms each\n`);
}
const sharp = await page.evaluate(() => {
  const s = (window as any).sharpness;
  return s.scale === 1 && !s.plain;
});
ff.stdin.end();
await new Promise((r) => ff.on('close', r));
closeSync(pcm);
await browser.close();
if (!sharp) throw new Error('the page gave up some of its sharpness along the way; do not use this film');

// The same small speaker in a plastic box as on the page. The camera's second is not quite the chip's, hence the odd sample rate.
const rate = Math.round(samples / (n / FPS)),
  box = 'highpass=f=110,equalizer=f=1300:t=q:w=0.8:g=4,lowpass=f=6800,volume=0.5,aresample=48000,alimiter=limit=0.8',
  fade = BLEND / FPS,
  last = (n - BLEND) / FPS;
// The loop was filmed a little past its end. Fade that into its beginning, and there is no seam.
const join = `[0:v]split=3[a][b][c];[a]trim=start=${last},setpts=PTS-STARTPTS,format=yuv420p[tail];[b]trim=end=${fade},setpts=PTS-STARTPTS,format=yuv420p[head];[tail][head]xfade=transition=fade:duration=${fade - 1 / FPS}:offset=0[mix];[c]trim=start=${fade}:end=${last},setpts=PTS-STARTPTS[rest];[mix][rest]concat=n=2:v=1[v];[1:a]${box},asplit=2[x][y];[x]atrim=end=${last},asetpts=PTS-STARTPTS,afade=t=in:d=${fade}[p];[y]atrim=start=${last},asetpts=PTS-STARTPTS,afade=t=out:d=${fade}[q];[p][q]amix=inputs=2:normalize=0:duration=first[s]`;
execFileSync(
  'ffmpeg',
  [
    '-y',
    '-loglevel',
    'error',
    '-i',
    RAW,
    '-f',
    'f32le',
    '-ar',
    String(rate),
    '-ac',
    '1',
    '-i',
    PCM,
    '-filter_complex',
    whole ? join : `[0:v]null[v];[1:a]${box}[s]`,
    '-map',
    '[v]',
    '-map',
    '[s]',
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    process.env.CRF ?? '17',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-movflags',
    '+faststart',
    out,
  ],
  { stdio: 'inherit' },
);
process.stdout.write(`${out}: ${n} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s, sound at ${rate} Hz\n`);
