import type { CellType } from './chip.ts';
import type { Layout } from '../data/layout.ts';

/**
 * Simulates a cell from its transistors alone. An n-type transistor connects its two ends when its gate
 * is high, a p-type when its gate is low. Work out what is connected to what, see which nodes end up
 * joined to the power rail or to ground, repeat until nothing changes. That is all a logic gate is.
 */

export interface Fet {
  p: boolean;
  g: number;
  s: number;
  d: number;
  /** width in units */ w: number;
  /** length in units */ l: number;
}
/** What has been done to a transistor: nothing, cut (never conducts), or shorted (always conducts). */
export type Damage = 'ok' | 'cut' | 'short';

/** Holes are slower than electrons: a p-type transistor carries about this much of what an n-type does. */
const P_STRENGTH = 0.38;

export class Circuit {
  readonly name: string;
  readonly nodes: string[];
  readonly fets: Fet[];
  /** rail each node is tied to: 1 power, 0 ground, -1 neither */
  readonly rail: Int8Array;
  readonly pins: number;

  constructor(name: string, nodes: string[], fets: Fet[], pins: number) {
    this.name = name;
    this.nodes = nodes;
    this.fets = fets;
    this.pins = pins;
    this.rail = Int8Array.from(nodes, (n) =>
      n === 'VPWR' || n === 'VPB' || n === 'vdd' ? 1 : n === 'VGND' || n === 'VNB' || n === 'gnd' ? 0 : -1,
    );
  }

  /**
   * Settle the cell. `v` holds a voltage 0..1 for every node and is updated in place; `held` marks nodes
   * driven from outside. Nodes connected to nothing keep whatever charge they had.
   */
  settle(v: Float32Array, held: (node: number) => boolean, damage?: (fet: number) => Damage): void {
    const { fets, rail, nodes } = this,
      n = nodes.length,
      parent = new Int16Array(n);
    const find = (x: number): number => {
      while (parent[x] !== x) x = parent[x] = parent[parent[x]];
      return x;
    };
    for (let i = 0; i < n; i++) if (rail[i] >= 0) v[i] = rail[i];
    for (let round = 0; round < 24; round++) {
      const on: number[] = [];
      for (let i = 0; i < n; i++) parent[i] = i;
      fets.forEach((f, i) => {
        const d = damage?.(i) ?? 'ok',
          hi = v[f.g] > 0.5;
        if (d === 'cut' || (d === 'ok' && hi === f.p)) return;
        on.push(i);
        // Rails and outside drivers are walls: current stops there, so islands do not merge through them.
        if (!this.wall(f.s, held) && !this.wall(f.d, held)) {
          const a = find(f.s),
            b = find(f.d);
          if (a !== b) parent[a] = b;
        }
      });
      // For each island, is it joined to something high, something low, or both?
      const up = new Uint8Array(n),
        down = new Uint8Array(n);
      for (const i of on)
        for (const [a, b] of [
          [fets[i].s, fets[i].d],
          [fets[i].d, fets[i].s],
        ])
          if (this.wall(a, held) && !this.wall(b, held)) {
            if (v[a] > 0.5) up[find(b)] = 1;
            else down[find(b)] = 1;
          }
      let changed = false,
        fight = false;
      for (let i = 0; i < n; i++) {
        if (this.wall(i, held)) continue;
        const r = find(i);
        if (up[r] && down[r]) {
          fight = true;
          continue;
        }
        const want = up[r] ? 1 : down[r] ? 0 : -1;
        if (want >= 0 && v[i] !== want) {
          v[i] = want;
          changed = true;
        }
      }
      if (fight) {
        // A short circuit: the two sides pull against each other like a pair of resistors.
        const next = v.slice();
        for (let it = 0; it < 60; it++)
          for (let i = 0; i < n; i++) {
            if (this.wall(i, held)) continue;
            const r = find(i);
            if (!(up[r] && down[r])) continue;
            let g = 0,
              sum = 0;
            for (const k of on) {
              const f = fets[k];
              if (f.s !== i && f.d !== i) continue;
              const o = f.s === i ? f.d : f.s,
                c = (f.w / f.l) * (f.p ? P_STRENGTH : 1);
              g += c;
              sum += c * next[o];
            }
            if (g) next[i] = sum / g;
          }
        for (let i = 0; i < n; i++)
          if (Math.abs(next[i] - v[i]) > 0.02) {
            v[i] = next[i];
            changed = true;
          }
      }
      if (!changed) return;
    }
  }
  private wall(i: number, held: (node: number) => boolean): boolean {
    return this.rail[i] >= 0 || held(i);
  }
}

/** Every distinct cell in the layout, as the circuit that was traced out of its shapes. */
export function circuits(layout: Layout, types: CellType[]): Circuit[] {
  const box = layout.get('cellsFetBox'),
    info = layout.get('cellsFet'),
    pinsOf = new Map(types.map((t) => [t.name, t.pins.length]));
  return layout.head.cells.map((c) => {
    const fets: Fet[] = [];
    for (let i = c.fets[0], e = i + c.fets[1]; i < e; i++) {
      const dx = box[i * 4 + 2] - box[i * 4],
        dy = box[i * 4 + 3] - box[i * 4 + 1];
      fets.push({ p: info[i * 5] === 1, g: info[i * 5 + 1], s: info[i * 5 + 2], d: info[i * 5 + 3], l: dx, w: dy });
    }
    return new Circuit(c.name, c.nets, fets, pinsOf.get(c.name) ?? 0);
  });
}

/** What a combinational output does for every combination of inputs. 2 = left floating, keeps its old value. */
export function truth(c: Circuit, type: CellType, pin: number, damage?: (fet: number) => Damage): Uint8Array {
  const ins = type.pins.flatMap(([, d], i) => (d === 'i' ? [i] : [])),
    out = new Uint8Array(1 << ins.length),
    held = (n: number) => ins.includes(n);
  for (let row = 0; row < out.length; row++) {
    // Start it once charged high and once charged low; if the answer depends on that, nothing is driving it.
    const got = [0, 1].map((start) => {
      const v = new Float32Array(c.nodes.length).fill(start);
      ins.forEach((p, k) => {
        v[p] = (row >> k) & 1;
      });
      c.settle(v, held, damage);
      return v[pin] > 0.5 ? 1 : 0;
    });
    out[row] = got[0] === got[1] ? got[0] : 2;
  }
  return out;
}

/**
 * What a flip-flop holds after a whole clock pulse, for every combination of its other inputs and the
 * value it held before (the last input of the table). Found by actually clocking the transistors.
 */
export function flopTruth(c: Circuit, type: CellType, damage?: (fet: number) => Damage): Uint8Array {
  const clk = type.pins.findIndex(([p]) => p === type.ff!.clock),
    q = type.pins.findIndex(([p, d]) => d === 'o' && type.out[p] === type.ff!.q);
  const ins = type.pins.flatMap(([, d], i) => (d === 'i' && i !== clk ? [i] : [])),
    out = new Uint8Array(1 << (ins.length + 1)),
    held = (n: number) => n === clk || ins.includes(n);
  const pulse = (v: Float32Array) => {
    for (const k of [0, 1, 0]) {
      v[clk] = k;
      c.settle(v, held, damage);
    }
  };
  // Get it into each starting state the honest way: clock that value in (through an undamaged copy).
  const de = type.pins.findIndex(([p]) => p === 'DE'),
    d = type.pins.findIndex(([p]) => p === 'D');
  for (const was of [0, 1]) {
    const start = new Float32Array(c.nodes.length);
    start[d] = was;
    if (de >= 0) start[de] = 1;
    for (const k of [0, 1, 0]) {
      start[clk] = k;
      c.settle(start, held);
    }
    for (let row = 0; row < 1 << ins.length; row++) {
      const v = start.slice();
      ins.forEach((p, k) => {
        v[p] = (row >> k) & 1;
      });
      pulse(v);
      out[row | (was << ins.length)] = v[q] > 0.5 ? 1 : 0;
    }
  }
  return out;
}
