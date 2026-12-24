// node scripts/gallery.ts games|sums out.mp4 : the museum as a film, twelve consoles at once, straight from the simulator. Needs ffmpeg and Chrome (for the lettering).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { Finder } from '../src/data/find.ts';
import { Layout, Nodes } from '../src/data/layout.ts';
import { type Exhibit, GAMES, SUMS } from '../src/games/museum.ts';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Machine } from '../src/sim/machine.ts';
import { Inner } from '../src/world/inner.ts';

const FPS = 60,
  TICKS = 4096,
  S = 128;
/** What each film needs: how long the consoles run before the film starts, when they are cut, how long it lasts, and how fast the chip's time goes by. */
const FILM = {
  games: {
    before: 2.2,
    cut: 3.4,
    long: 17,
    speed: 1,
    lines: [
      [0.3, 3.2, 'Twelve healthy consoles.'],
      [3.5, 7.6, 'Cut one transistor in each.'],
      [8.4, 16.6, 'There are 765,381 left.'],
    ],
  },
  sums: {
    before: 1.5,
    cut: 0.1,
    long: 15.5,
    speed: 2,
    lines: [
      [0.3, 4.6, 'Twelve chips run one program.'],
      [5.2, 9.6, 'Eleven have one bad transistor.'],
      [10.2, 15.1, 'Find the healthy one.'],
    ],
  },
} as const;

if (isMainThread) {
  const which = process.argv[2] as keyof typeof FILM,
    out = process.argv[3],
    film = FILM[which],
    n = Math.min(12, cpus().length - 3),
    frames = Math.round(film.long * FPS),
    dir = `${out}.parts`;
  // The healthy one hides in the middle of the wall.
  const list: (Exhibit | undefined)[] = which === 'games' ? GAMES : [...SUMS.slice(0, 7), undefined, ...SUMS.slice(7, 11)];
  mkdirSync(dir, { recursive: true });
  await Promise.all(
    Array.from(
      { length: n },
      (_, k) =>
        new Promise<void>((done, bad) => {
          const w = new Worker(new URL(import.meta.url), {
            workerData: { which, jobs: list.map((e, i) => ({ e, i })).filter((_, i) => i % n === k), frames, dir },
          });
          w.on('error', bad);
          w.on('exit', () => done());
        }),
    ),
  );
  process.stdout.write('simulated\n');
  // Lettering, in the page's own typeface.
  const K = 3 * S,
    GAP = 24,
    TOP = 170,
    W = 3 * K + 4 * GAP,
    H = TOP + 4 * (K + GAP);
  const { chromium } = await import('playwright'),
    browser = await chromium.launch({ channel: 'chrome' }),
    page = await browser.newPage({ viewport: { width: W, height: TOP } });
  const font = readFileSync('node_modules/@fontsource-variable/recursive/files/recursive-latin-full-normal.woff2').toString('base64');
  for (const [i, [, , text]] of film.lines.entries()) {
    await page.setContent(
      `<style>@font-face{font-family:R;src:url(data:font/woff2;base64,${font});font-weight:300 1000}*{margin:0}body{background:transparent;display:grid;place-items:end start;height:${TOP}px;padding:0 0 30px ${GAP + 2}px;box-sizing:border-box}h1{font:840 68px/1 R;letter-spacing:-0.025em;font-variation-settings:"CASL" 1,"CRSV" 1,"slnt" -7;color:#e8f2ec}</style><h1>${text}</h1>`,
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${dir}/line-${i}.png`, omitBackground: true });
  }
  await page.setViewportSize({ width: 200, height: 200 });
  await page.setContent(
    '<style>*{margin:0}body{background:transparent}</style><svg viewBox="-8 -8 16 16" width="200" height="200"><path d="M-5 -5L5 5M5 -5L-5 5" stroke="#2c0d08" stroke-width="4.4" stroke-linecap="round"/><path d="M-5 -5L5 5M5 -5L-5 5" stroke="#ff7d68" stroke-width="2.6" stroke-linecap="round"/></svg>',
  );
  await page.screenshot({ path: `${dir}/cross.png`, omitBackground: true });
  await browser.close();
  const inputs = list.flatMap((_, i) => [
      '-f',
      'rawvideo',
      '-pixel_format',
      'rgb24',
      '-video_size',
      `${S}x${S}`,
      '-framerate',
      String(FPS),
      '-i',
      `${dir}/${i}.rgb`,
    ]),
    letters = film.lines.flatMap((_, i) => [
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      String(film.long),
      '-i',
      `${dir}/line-${i}.png`,
    ]),
    cross = ['-loop', '1', '-framerate', String(FPS), '-t', String(film.long), '-i', `${dir}/cross.png`];
  let graph = `color=c=0x0a1a20:s=${W}x${H}:r=${FPS}:d=${film.long}[b];`,
    on = 'b';
  list.forEach((_, i) => {
    graph += `[${i}:v]scale=${K}:${K}:flags=neighbor[s${i}];[${on}][s${i}]overlay=${GAP + (i % 3) * (K + GAP)}:${TOP + Math.floor(i / 3) * (K + GAP)}[o${i}];`;
    on = `o${i}`;
  });
  if (which === 'games') {
    // a cross on every screen at the moment of the cut
    graph += `[${list.length + film.lines.length}:v]format=rgba,fade=t=in:st=${film.cut - 0.12}:d=0.12:alpha=1,fade=t=out:st=${film.cut + 0.55}:d=0.3:alpha=1,split=${list.length}${list.map((_, i) => `[x${i}]`).join('')};`;
    list.forEach((_, i) => {
      graph += `[${on}][x${i}]overlay=${GAP + (i % 3) * (K + GAP) + (K - 200) / 2}:${TOP + Math.floor(i / 3) * (K + GAP) + (K - 200) / 2}[c${i}];`;
      on = `c${i}`;
    });
  }
  film.lines.forEach(([a, b], i) => {
    graph += `[${list.length + i}:v]format=rgba,fade=t=in:st=${a}:d=0.35:alpha=1,fade=t=out:st=${b}:d=0.35:alpha=1[t${i}];[${on}][t${i}]overlay=0:0:shortest=0[l${i}];`;
    on = `l${i}`;
  });
  const ff = spawn(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      ...inputs,
      ...letters,
      ...cross,
      '-filter_complex',
      graph.slice(0, -1),
      '-map',
      `[${on}]`,
      '-t',
      String(film.long),
      '-c:v',
      'libx264',
      '-preset',
      'slow',
      '-crf',
      '14',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      out,
    ],
    { stdio: 'inherit' },
  );
  await new Promise<void>((done, bad) => ff.on('close', (c) => (c ? bad(new Error(`ffmpeg ${c}`)) : done())));
  rmSync(dir, { recursive: true });
  process.stdout.write(`${out}: ${frames} frames, ${W} by ${H}\n`);
} else {
  const { which, jobs, frames, dir } = workerData as {
      which: keyof typeof FILM;
      jobs: { e?: Exhibit; i: number }[];
      frames: number;
      dir: string;
    },
    film = FILM[which];
  const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip,
    file = gunzipSync(readFileSync('public/chip/layout.bin.gz')),
    layout = new Layout(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  const nodes = new Nodes(chip, layout),
    find = new Finder(layout, nodes, chip),
    inner = new Inner(layout, nodes, chip, find),
    sim = await GateSim.create(chip),
    m = new Machine(sim);
  for (const { e, i } of jobs) {
    let seed = 7 + i * 31;
    await sim.rebuild([]);
    m.boot(
      compile(readFileSync(`src/games/${e?.cart ?? 'fractal'}.c`, 'utf8')).bytes,
      () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0),
    );
    const run = (ticks: number) => {
        for (; ticks > 0 && !m.halted; ticks--) m.tick();
      },
      all = Buffer.alloc(frames * S * S * 3);
    run(film.before * FPS * TICKS);
    for (let f = 0; f < frames; f++) {
      if (e && f === Math.round(film.cut * FPS)) {
        inner.break(...e.cut, 'cut');
        await sim.rebuild(inner.faults());
        inner.break(...e.cut, 'ok');
      }
      run(TICKS * film.speed);
      const px = m.picture,
        pal = m.screen.palette,
        o = f * S * S * 3;
      for (let j = 0; j < S * S; j++) {
        const c = pal[px[j]];
        all[o + j * 3] = ((c >> 8) & 15) * 17;
        all[o + j * 3 + 1] = ((c >> 4) & 15) * 17;
        all[o + j * 3 + 2] = (c & 15) * 17;
      }
    }
    writeFileSync(`${dir}/${i}.rgb`, all);
  }
  parentPort!.postMessage('done');
}
