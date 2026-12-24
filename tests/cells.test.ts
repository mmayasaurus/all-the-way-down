import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Layout } from '../src/data/layout.ts';
import { type Chip, evalExpr } from '../src/sim/chip.ts';
import { circuits, flopTruth, truth } from '../src/sim/switches.ts';

/** The circuit traced from the drawn shapes must do what the foundry says the cell does. */
const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip;
const file = gunzipSync(readFileSync('public/chip/layout.bin.gz'));
const layout = new Layout(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
const all = circuits(layout, chip.types),
  byName = new Map(all.map((c) => [c.name, c]));
const used = new Set(chip.cells.map((c) => c.t));

describe('every cell on the chip, simulated from its drawn transistors', () => {
  chip.types.forEach((t, i) => {
    // The constant cell is just two links of polysilicon to the supply rails: no transistors to simulate.
    if (t.sram || t.name.includes('__conb_') || !used.has(i) || !Object.keys(t.out).length) return;
    it(t.name, () => {
      const c = byName.get(t.name)!;
      expect(c.fets.length).toBeGreaterThan(0);
      if (t.ff) {
        const ins = t.pins.filter(([p, d]) => d === 'i' && p !== t.ff!.clock).map(([p]) => p),
          got = flopTruth(c, t);
        got.forEach((g, row) => {
          const want = evalExpr(t.ff!.next, (p) => (p === t.ff!.q ? (row >> ins.length) & 1 : (row >> ins.indexOf(p)) & 1));
          expect(g, `inputs ${row.toString(2)}`).toBe(want);
        });
        return;
      }
      const ins = t.pins.filter(([, d]) => d === 'i').map(([p]) => p);
      t.pins.forEach(([p, d], pin) => {
        if (d !== 'o') return;
        truth(c, t, pin).forEach((g, row) =>
          expect(g, `${p} for ${row.toString(2)}`).toBe(evalExpr(t.out[p], (n) => (row >> ins.indexOf(n)) & 1)),
        );
      });
    });
  });
});
