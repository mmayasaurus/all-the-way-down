import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { type Chip, evalExpr } from '../src/sim/chip.ts';
import { compute, cost, factor } from '../src/sim/factor.ts';

const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip;
const rows = (n: number) => Array.from({ length: 1 << n }, (_, i) => i);

/** Two-input operations it should take, for a few whose answer is well known. */
const steps: Record<string, number> = { nand2: 1, xor2: 1, xnor2: 1, a21oi: 2, a22oi: 3, a221oi: 4, mux2: 3, mux4: 9, maj3: 5 };

it('the short form of every cell computes the same thing as the long one', () => {
  const seen = new Set<number>();
  for (const t of chip.types) {
    if (t.sram) continue;
    const ins = t.pins.filter(([p, d]) => d === 'i' && p !== t.ff?.clock).map(([p]) => p);
    if (t.ff) ins.push(t.ff.q);
    for (const e of t.ff ? [t.ff.next] : Object.values(t.out)) {
      const table = Uint8Array.from(rows(ins.length), (r) => evalExpr(e, (n) => (r >> ins.indexOf(n)) & 1)),
        tree = factor(table);
      expect(
        rows(ins.length).map((r) => compute(tree, r)),
        t.name,
      ).toEqual([...table]);
      const want = steps[t.name.replace('sky130_fd_sc_hd__', '').replace(/_\d+$/, '')];
      if (want) {
        expect(cost(tree), t.name).toBe(want);
        seen.add(want);
      }
    }
  }
  expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 9]);
});

it('so does the short form of anything a damaged cell could turn into', () => {
  let seed = 1;
  const bit = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 16) & 1;
  };
  for (let n = 1; n <= 5; n++)
    for (let k = 0; k < 60; k++) {
      const table = Uint8Array.from(rows(n), bit),
        tree = factor(table);
      expect(rows(n).map((r) => compute(tree, r))).toEqual([...table]);
    }
});
