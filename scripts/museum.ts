// node scripts/museum.ts : run every exhibit in the museum and photograph it, six to a row, into public/museum.png. Needs ffmpeg.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { Finder } from '../src/data/find.ts';
import { Layout, Nodes } from '../src/data/layout.ts';
import { EXHIBITS } from '../src/games/museum.ts';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Machine } from '../src/sim/machine.ts';
import { Inner } from '../src/world/inner.ts';

const SECOND = 245760,
  ACROSS = 6,
  S = 128;
if (isMainThread) {
  const n = Math.min(EXHIBITS.length, Math.max(1, cpus().length - 3)),
    pictures: Uint8Array[] = [];
  await Promise.all(
    Array.from(
      { length: n },
      (_, k) =>
        new Promise<void>((done, bad) => {
          const w = new Worker(new URL(import.meta.url), { workerData: { k, n } });
          w.on('message', ([i, p]: [number, Uint8Array]) => {
            pictures[i] = p;
          });
          w.on('error', bad);
          w.on('exit', () => done());
        }),
    ),
  );
  const W = ACROSS * S,
    H = Math.ceil(EXHIBITS.length / ACROSS) * S,
    all = Buffer.alloc(W * H * 3);
  pictures.forEach((p, i) => {
    const x = (i % ACROSS) * S,
      y = Math.floor(i / ACROSS) * S;
    for (let r = 0; r < S; r++) all.set(p.subarray(r * S * 3, (r + 1) * S * 3), ((y + r) * W + x) * 3);
  });
  mkdirSync('tmp', { recursive: true });
  writeFileSync('tmp/museum.ppm', Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`), all]));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', 'tmp/museum.ppm', '-compression_level', '9', '-pred', 'mixed', 'public/museum.png']);
  process.stdout.write(`${EXHIBITS.length} pictures, ${W} by ${H}\n`);
} else {
  const { k, n } = workerData as { k: number; n: number },
    chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip,
    file = gunzipSync(readFileSync('public/chip/layout.bin.gz'));
  const layout = new Layout(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer),
    nodes = new Nodes(chip, layout),
    find = new Finder(layout, nodes, chip),
    inner = new Inner(layout, nodes, chip, find),
    sim = await GateSim.create(chip),
    m = new Machine(sim);
  for (let i = k; i < EXHIBITS.length; i += n) {
    const e = EXHIBITS[i],
      run = (seconds: number) => {
        for (let t = seconds * SECOND; t > 0 && !m.halted; t--) m.tick();
      };
    let seed = 7;
    await sim.rebuild([]);
    m.boot(compile(readFileSync(`src/games/${e.cart}.c`, 'utf8')).bytes, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0));
    run(e.wait);
    inner.break(...e.cut, 'cut');
    await sim.rebuild(inner.faults());
    inner.break(...e.cut, 'ok');
    run(e.shot);
    const out = new Uint8Array(S * S * 3),
      px = m.picture;
    for (let j = 0; j < S * S; j++) {
      const c = m.screen.palette[px[j]];
      out.set([((c >> 8) & 15) * 17, ((c >> 4) & 15) * 17, (c & 15) * 17], j * 3);
    }
    parentPort!.postMessage([i, out]);
  }
}
