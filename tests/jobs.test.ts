import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { Finder } from '../src/data/find.ts';
import { Layout, Nodes } from '../src/data/layout.ts';
import { CARTS } from '../src/games/index.ts';
import { JOBS, WAIT } from '../src/games/jobs.ts';
import { compile } from '../src/lang/index.ts';
import { type Chip, drivers } from '../src/sim/chip.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Machine } from '../src/sim/machine.ts';
import { Inner } from '../src/world/inner.ts';

const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip,
  file = gunzipSync(readFileSync('public/chip/layout.bin.gz'));
const layout = new Layout(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer),
  nodes = new Nodes(chip, layout),
  find = new Finder(layout, nodes, chip),
  inner = new Inner(layout, nodes, chip, find);

test('every console in the repair shop has a real transistor to find, and no two are the same', () => {
  expect(JOBS.length).toBeGreaterThan(150);
  expect(new Set(JOBS.map((j) => j.cut.join('.'))).size).toBe(JOBS.length);
  for (const j of JOBS) {
    expect(
      CARTS.some((c) => c.id === j.cart),
      j.says,
    ).toBe(true);
    expect(find.chipCell(j.cut[0])?.p && inner.circuit(j.cut[0]).fets[j.cut[1]], `${j.cut}`).toBeTruthy();
  }
});

test('the light begins at the broken gate, and at no other', async () => {
  const ours = new Machine(await GateSim.create(chip)),
    theirs = new Machine(await GateSim.create(chip)),
    from = drivers(chip);
  for (const n of [1, 2, 7, 11, 60, 120, JOBS.length]) {
    const { cart, cut } = JOBS[n - 1];
    let seed = n;
    await ours.sim.rebuild([]);
    ours.boot(compile(CARTS.find((c) => c.id === cart)!.source).bytes, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0));
    for (let i = 0; i < WAIT * 245760; i++) ours.tick();
    theirs.copy(ours);
    inner.break(...cut, 'cut');
    await ours.sim.rebuild(inner.faults());
    inner.break(...cut, 'ok');
    const odd = new Set<number>();
    for (let k = 0; k < 60000 && !odd.size; k++) {
      ours.sim.settle();
      theirs.sim.settle();
      ours.sim.nets.forEach((v, i) => {
        if (v !== theirs.sim.nets[i]) odd.add(i);
      });
      if (!odd.size) {
        ours.tick();
        theirs.tick();
      }
    }
    const starts = new Set(
      [...odd]
        .map((w) => from[w]?.[0])
        .filter((g) => g !== undefined && !chip.types[chip.cells[g].t].pins.some(([, d], k) => d === 'i' && odd.has(chip.cells[g].p![k]))),
    );
    expect([...starts], `console ${n}`).toEqual([find.chipCellIndex(cut[0])]);
  }
}, 60000);
