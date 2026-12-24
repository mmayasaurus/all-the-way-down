// node scripts/breaks.ts [how many] [samples] : cut transistors one at a time while Dive plays itself, see what becomes of the
// picture, and keep the cuts that spoil it without stopping it. With a second argument, only write sample pictures.
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { Finder } from '../src/data/find.ts';
import { Layout, Nodes } from '../src/data/layout.ts';
import { MemoryMap } from '../src/data/memory.ts';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { Cartridge, Screen } from '../src/sim/devices.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Inner } from '../src/world/inner.ts';

const TRIES = Number(process.argv[2]) || 1600,
  SECOND = 245760;
type Fate = 'same' | 'other' | 'mess' | 'frozen' | 'crashed';
interface Result {
  inst: number;
  fet: number;
  fate: Fate;
  /** how many of six looks were wrong */ bad: number;
  block: string;
  picture: Uint8Array;
}
/** What a healthy game looks like: the range of each measurement, and every colour it uses. */
interface Health {
  low: number[];
  high: number[];
  colours: string[];
}

/** Measurements of a picture: how much there is of each colour, and how often neighbours differ. */
function measure(px: Uint8Array): number[] {
  const m = new Array<number>(18).fill(0);
  for (let i = 0; i < 16384; i++) {
    m[px[i]]++;
    if (i & 127 && px[i] !== px[i - 1]) m[16]++;
    if (i >= 128 && px[i] !== px[i - 128]) m[17]++;
  }
  return m;
}
const well = (h: Health, px: Uint8Array, palette: Uint16Array) =>
  measure(px).every((v, i) => v >= h.low[i] * 0.8 - 40 && v <= h.high[i] * 1.2 + 40) &&
  [...new Set(px)].every((i) => h.colours.includes(`${i}:${palette[i]}`));

async function machine() {
  const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip,
    sim = await GateSim.create(chip),
    built = compile(readFileSync('src/games/dive.c', 'utf8')),
    program = built.bytes;
  const m = {
    chip,
    sim,
    scr: new Screen(),
    cart: Cartridge.fromProgram(program),
    c: 0,
    halted: false,
    run(ticks: number) {
      for (const end = m.c + ticks; m.c < end && !m.halted; m.c++) {
        if (m.c === 8) sim.nets[sim.rstNet] = 1;
        const p = sim.step();
        m.scr.step(p & 3, (p >> 2) & 255);
        m.halted = ((p >> 15) & 1) === 1;
        sim.nets[sim.misoNet] = m.cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
      }
    },
    back: () => {},
    seedAt: built.symbols.find((x) => x.name === '__seed')?.addr ?? 0,
  };
  m.run(900000);
  const mem = sim.save(),
    px = m.scr.px.slice(),
    pal = m.scr.palette.slice(),
    ss = m.scr.save(),
    cs = m.cart.save(),
    c0 = m.c;
  m.back = () => {
    sim.restore(mem);
    m.scr = new Screen();
    m.scr.px.set(px);
    m.scr.palette.set(pal);
    m.scr.restore(ss);
    m.cart = Cartridge.fromProgram(program);
    m.cart.restore(cs);
    m.c = c0;
    m.halted = false;
  };
  return m;
}
const unzip = () => {
  const f = gunzipSync(readFileSync('public/chip/layout.bin.gz'));
  return new Layout(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer);
};

if (isMainThread) {
  // Healthy games that go differently: the same moment, with other dice.
  const m = await machine(),
    map = new MemoryMap(m.chip, unzip()),
    h: Health = { low: new Array(18).fill(1e9), high: new Array(18).fill(0), colours: [] },
    colours = new Set<string>();
  for (let game = 0; game < 10; game++) {
    m.back();
    if (game) for (let i = 0; i < 4; i++) m.sim.ram[map.simByte(m.seedAt + i)] ^= ((game * 0x9e3779b1) >>> (i * 8)) & 255;
    for (let i = 0; i < 70; i++) {
      m.run(SECOND / 10);
      measure(m.scr.px).forEach((v, k) => {
        h.low[k] = Math.min(h.low[k], v);
        h.high[k] = Math.max(h.high[k], v);
      });
      for (const c of new Set(m.scr.px)) colours.add(`${c}:${m.scr.palette[c]}`);
    }
  }
  h.colours = [...colours];
  const n = Math.max(1, cpus().length - 3),
    all: Result[] = [];
  await Promise.all(
    Array.from(
      { length: n },
      (_, k) =>
        new Promise<void>((done, bad) => {
          const w = new Worker(new URL(import.meta.url), { workerData: { k, n, tries: TRIES, h } });
          w.on('message', (r: Result) => all.push(r));
          w.on('error', bad);
          w.on('exit', () => done());
        }),
    ),
  );
  all.sort((a, b) => a.inst - b.inst || a.fet - b.fet);
  const count = (f: Fate) => all.filter((r) => r.fate === f).length,
    good = all.filter((r) => r.fate === 'mess'),
    sure = good.filter((r) => r.bad === 6),
    step = Math.max(1, sure.length / 400);
  if (!process.argv[3])
    writeFileSync(
      'public/chip/lively.json',
      JSON.stringify(
        sure
          .filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step))
          .slice(0, 400)
          .map((r) => [r.inst, r.fet]),
      ),
    );
  else
    for (const f of ['mess', 'other', 'frozen'] as const) {
      // samples to look at, in shades of grey
      const some = all.filter((r) => r.fate === f).slice(0, 24),
        W = 8 * 132,
        H = 3 * 132,
        img = Buffer.alloc(W * H, 255);
      some.forEach((r, i) => {
        for (let y = 0; y < 128; y++)
          for (let x = 0; x < 128; x++) img[(Math.floor(i / 8) * 132 + y) * W + (i % 8) * 132 + x] = r.picture[y * 128 + x] * 17;
      });
      writeFileSync(`${process.argv[3]}-${f}.pgm`, Buffer.concat([Buffer.from(`P5 ${W} ${H} 255\n`), img]));
    }
  process.stdout.write(
    `${all.length} transistors cut, one at a time, three seconds each: ${count('same')} changed nothing, ${count('other')} made the game go differently but look normal, ${good.length} visibly corrupted a moving picture, ${count('frozen')} froze it, ${count('crashed')} crashed the processor\n`,
  );
} else {
  const { k, n, tries, h } = workerData as { k: number; n: number; tries: number; h: Health },
    m = await machine(),
    { chip, sim } = m,
    layout = unzip(),
    nodes = new Nodes(chip, layout),
    find = new Finder(layout, nodes, chip),
    inner = new Inner(layout, nodes, chip, find);
  m.run(3 * SECOND);
  const want = m.scr.px.slice(),
    wantPal = m.scr.palette.slice();
  const logic = Array.from({ length: layout.get('instType').length }, (_, i) => i).filter((i) => {
    const q = find.chipCell(i);
    return !!q?.p && chip.types[q.t].pins.some(([, d]) => d === 'o') && inner.circuit(i).fets.length > 0;
  });
  let seed = 12345;
  const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
  for (let t = 0; t < tries; t++) {
    const inst = logic[Math.floor(rnd() * logic.length)],
      fet = Math.floor(rnd() * inner.circuit(inst).fets.length);
    if (t % n !== k) continue;
    m.back();
    inner.break(inst, fet, 'cut');
    await sim.rebuild(inner.faults());
    inner.break(inst, fet, 'ok');
    m.run(2 * SECOND);
    let bad = 0,
      moving = 0;
    for (let i = 0; i < 6; i++) {
      const was = m.scr.px.slice();
      m.run(SECOND / 6);
      if (!well(h, m.scr.px, m.scr.palette)) bad++;
      for (let j = 0; j < 16384; j++) if (was[j] !== m.scr.px[j]) moving++;
    }
    let diff = 0;
    for (let i = 0; i < 16384; i++) if (m.scr.palette[m.scr.px[i]] !== wantPal[want[i]]) diff++;
    const fate: Fate = m.halted ? 'crashed' : diff < 20 && !bad ? 'same' : moving < 60 ? 'frozen' : bad >= 3 ? 'mess' : 'other';
    parentPort!.postMessage({
      inst,
      fet,
      fate,
      bad,
      block: chip.modules[find.chipCell(inst)!.m],
      picture: m.scr.px.slice(),
    } satisfies Result);
  }
}
