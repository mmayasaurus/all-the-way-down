// node scripts/breaks.ts [how many] : cut transistors one at a time while Dive plays itself, and keep the ones that make an interesting mess.
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { Finder } from '../src/data/find.ts';
import { Layout, Nodes } from '../src/data/layout.ts';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { Cartridge, Screen } from '../src/sim/devices.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Inner } from '../src/world/inner.ts';

const TRIES = Number(process.argv[2]) || 1600;
interface Result { inst: number; fet: number; diff: number; moving: number; halted: boolean; block: string; }
if (isMainThread) {
  const n = Math.max(1, cpus().length - 3), all: Result[] = [];
  await Promise.all(Array.from({ length: n }, (_, k) => new Promise<void>((done, bad) => { const w = new Worker(new URL(import.meta.url), { workerData: { k, n, tries: TRIES } }); w.on('message', (r: Result) => all.push(r)); w.on('error', bad); w.on('exit', () => done()); })));
  const quiet = all.filter((r) => !r.halted && r.diff < 20).length, dead = all.filter((r) => r.halted).length, frozen = all.filter((r) => !r.halted && r.diff >= 20 && r.moving < 30).length;
  const good = all.filter((r) => !r.halted && r.diff >= 60 && r.moving >= 60).sort((a, b) => a.inst - b.inst);
  writeFileSync('public/chip/lively.json', JSON.stringify(good.slice(0, 400).map((r) => [r.inst, r.fet])));
  const by: Record<string, number> = {}; for (const g of good) by[g.block] = (by[g.block] ?? 0) + 1;
  process.stdout.write(`${all.length} cut: ${quiet} made no visible difference in three seconds, ${dead} crashed the processor, ${frozen} froze the picture, ${good.length} made a lively mess\n${JSON.stringify(by)}\n`);
} else {
  const { k, n, tries } = workerData as { k: number; n: number; tries: number };
  const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip, f = gunzipSync(readFileSync('public/chip/layout.bin.gz')), layout = new Layout(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer), nodes = new Nodes(chip, layout), find = new Finder(layout, nodes, chip), inner = new Inner(layout, nodes, chip, find);
  const sim = await GateSim.create(chip), program = compile(readFileSync('src/games/dive.c', 'utf8')).bytes;
  let cart = Cartridge.fromProgram(program), scr = new Screen(), c = 0, halted = false;
  const run = (ticks: number) => { for (const end = c + ticks; c < end && !halted; c++) { if (c === 8) sim.nets[sim.rstNet] = 1; const p = sim.step(); scr.step(p & 3, p >> 2 & 255); halted = (p >> 15 & 1) === 1; sim.nets[sim.misoNet] = cart.step(p >> 12 & 1, p >> 13 & 1, p >> 14 & 1); } };
  run(900000); const mem = sim.save(), px = scr.px.slice(), pal = scr.palette.slice(), ss = scr.save(), cs = cart.save(), c0 = c;
  const back = () => { sim.restore(mem); scr = new Screen(); scr.px.set(px); scr.palette.set(pal); scr.restore(ss); cart = Cartridge.fromProgram(program); cart.restore(cs); c = c0; halted = false; };
  run(740000); const want = scr.px.slice(), wantPal = scr.palette.slice();
  const logic = Array.from({ length: layout.get('instType').length }, (_, i) => i).filter((i) => { const q = find.chipCell(i); return !!q?.p && chip.types[q.t].pins.some(([, d]) => d === 'o') && inner.circuit(i).fets.length > 0; });
  let seed = 12345; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
  for (let t = 0; t < tries; t++) {
    const inst = logic[Math.floor(rnd() * logic.length)], fet = Math.floor(rnd() * inner.circuit(inst).fets.length); if (t % n !== k) continue;
    back(); inner.break(inst, fet, 'cut'); await sim.rebuild(inner.faults()); inner.break(inst, fet, 'ok');
    run(600000); const mid = scr.px.slice(); run(140000);
    let diff = 0, moving = 0; for (let i = 0; i < 16384; i++) { if (scr.palette[scr.px[i]] !== wantPal[want[i]]) diff++; if (mid[i] !== scr.px[i]) moving++; }
    parentPort!.postMessage({ inst, fet, diff, moving, halted, block: chip.modules[find.chipCell(inst)!.m] } satisfies Result);
  }
}
