import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { Finder } from '../src/data/find.ts';
import { Layout, Nodes } from '../src/data/layout.ts';
import { CARTS } from '../src/games/index.ts';
import { EXHIBITS } from '../src/games/museum.ts';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Machine } from '../src/sim/machine.ts';
import { truth } from '../src/sim/switches.ts';
import { Inner } from '../src/world/inner.ts';

const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip,
  file = gunzipSync(readFileSync('public/chip/layout.bin.gz'));
const layout = new Layout(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer),
  nodes = new Nodes(chip, layout),
  find = new Finder(layout, nodes, chip),
  inner = new Inner(layout, nodes, chip, find);

test('every piece in the museum is a real cut in a real gate', () => {
  expect(new Set(EXHIBITS.map((e) => e.title)).size).toBe(EXHIBITS.length);
  expect(new Set(EXHIBITS.map((e) => e.cut.join('.'))).size).toBe(EXHIBITS.length);
  for (const e of EXHIBITS) {
    expect(
      CARTS.some((c) => c.id === e.cart),
      e.title,
    ).toBe(true);
    const c = find.chipCell(e.cut[0]),
      type = c && chip.types[c.t],
      fets = inner.circuit(e.cut[0]).fets;
    expect(type && fets[e.cut[1]], e.title).toBeTruthy();
    const out = type!.pins.findIndex(([p, d]) => d === 'o' && p in type!.out);
    if (type!.ff || out < 0) continue;
    const good = truth(inner.circuit(e.cut[0]), type!, out),
      bad = truth(inner.circuit(e.cut[0]), type!, out, (k) => (k === e.cut[1] ? 'cut' : 'ok'));
    expect([...bad], e.title).not.toEqual([...good]);
  }
});

const COLOURS = (m: Machine) => Array.from(m.picture, (v) => m.screen.palette[v]);
test('and it can be seen on the screen', async () => {
  const sim = await GateSim.create(chip),
    m = new Machine(sim),
    run = (n: number) => {
      for (; n > 0 && !m.halted; n--) m.tick();
    };
  for (const title of ['Totem poles', 'QAMPE', 'Butterfly', 'Dust']) {
    const e = EXHIBITS.find((x) => x.title === title)!,
      seen: number[][] = [];
    for (const how of ['ok', 'cut'] as const) {
      let seed = 3;
      await sim.rebuild([]);
      m.boot(compile(CARTS.find((c) => c.id === e.cart)!.source).bytes, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0));
      run(e.wait * 245760);
      inner.break(...e.cut, how);
      await sim.rebuild(inner.faults());
      inner.break(...e.cut, 'ok');
      run(4 * 245760);
      seen.push(COLOURS(m));
    }
    expect(seen[0].filter((v, i) => v !== seen[1][i]).length, title).toBeGreaterThan(80);
  }
}, 60000);
