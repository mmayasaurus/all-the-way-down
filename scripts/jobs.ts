// node scripts/jobs.ts : which broken consoles make a fair puzzle for the repair shop? Break each at three different moments, run on to
// the first mistake, and keep those where, of everything that is wrong at that moment, only the broken gate has nothing wrong going in.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Finder } from '../src/data/find.ts';
import { Layout, Nodes } from '../src/data/layout.ts';
import { EXHIBITS } from '../src/games/museum.ts';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Machine, type Moment } from '../src/sim/machine.ts';
import { Inner } from '../src/world/inner.ts';

const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip,
  file = gunzipSync(readFileSync('public/chip/layout.bin.gz'));
const layout = new Layout(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer),
  nodes = new Nodes(chip, layout),
  find = new Finder(layout, nodes, chip),
  inner = new Inner(layout, nodes, chip, find);
const ours = new Machine(await GateSim.create(chip)),
  theirs = new Machine(await GateSim.create(chip)),
  { sim } = ours,
  driver = new Map<number, number>();
chip.cells.forEach((c, i) =>
  chip.types[c.t].pins.forEach(([, d], k) => {
    if (d === 'o' && c.p && c.p[k] >= 0) driver.set(c.p[k], i);
  }),
);

/** A game in good health, at three different moments. */
const healthy = new Map<string, { program: Uint8Array; at: Moment[] }>();
async function start(cart: string) {
  let h = healthy.get(cart);
  if (h) return h;
  const program = compile(readFileSync(`src/games/${cart}.c`, 'utf8')).bytes;
  h = { program, at: [] };
  await sim.rebuild([]);
  let seed = 3;
  ours.boot(program, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0));
  for (const until of [2.5, 2.81, 3.37]) {
    while (ours.clocks < until * 245760) ours.tick();
    h.at.push(ours.save());
  }
  healthy.set(cart, h);
  return h;
}
const LIMIT = 60000;
export async function judge(cart: string, cut: [number, number]): Promise<{ fair: boolean; wires: number; ticks: number }> {
  const { program, at } = await start(cart),
    cell = find.chipCellIndex(cut[0]);
  let wires = 0,
    ticks = 0,
    fair = true;
  inner.break(...cut, 'cut');
  await sim.rebuild(inner.faults());
  inner.break(...cut, 'ok');
  for (const m of at) {
    ours.boot(program, () => 0);
    theirs.boot(program, () => 0);
    ours.load(m);
    theirs.load(m);
    const odd = new Set<number>();
    let n = 0;
    for (; ; n++) {
      sim.settle();
      theirs.sim.settle();
      for (let i = 0; i < sim.nets.length; i++) if (sim.nets[i] !== theirs.sim.nets[i]) odd.add(i);
      if (odd.size || n >= LIMIT) break;
      ours.tick();
      theirs.tick();
    }
    const roots = [...odd].filter((o) => {
      const g = driver.get(o);
      if (g === undefined) return true;
      const c = chip.cells[g];
      return !chip.types[c.t].pins.some(([, d], k) => d === 'i' && odd.has(c.p![k]));
    });
    fair &&= odd.size > 0 && roots.length > 0 && roots.every((r) => driver.get(r) === cell);
    wires = Math.max(wires, odd.size);
    ticks = Math.max(ticks, n);
  }
  return { fair, wires, ticks };
}
for (const e of EXHIBITS) {
  const r = await judge(e.cart, e.cut);
  process.stdout.write(`${r.fair ? 'fair  ' : 'unfair'} ${e.title}: up to ${r.wires} wires, ${r.ticks} ticks\n`);
}
const taken = new Set(EXHIBITS.map((e) => e.cut.join('.'))),
  good: { cut: [number, number]; wires: number }[] = [];
let seen = 0;
for (const cut of JSON.parse(readFileSync('public/chip/lively.json', 'utf8')) as [number, number][])
  if (!taken.has(cut.join('.'))) {
    seen++;
    const r = await judge('dive', cut);
    if (r.fair) good.push({ cut, wires: r.wires });
  }
good.sort((p, q) => p.wires - q.wires);
process.stdout.write(`${good.length} of ${seen} more are fair, with ${good[0].wires} to ${good[good.length - 1].wires} wires\n`);
writeFileSync('src/games/jobs.json', `${JSON.stringify(good.map((g) => g.cut)).replace(/\],\[/g, '],\n[')}\n`);
