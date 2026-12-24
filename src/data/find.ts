import type { Chip } from '../sim/chip.ts';
import { type Layout, type Nodes, turn } from './layout.ts';

/** Answers "what is at this spot on the chip?". Positions are in layout units from the chip's lower left corner. */

const ROW = 544,
  EDGE = 38; // a cell row is 2.72 um tall; wells stick out 0.19 um each side

export interface FetSpot {
  inst: number;
  fet: number;
  p: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** current flows left to right rather than up and down */ sideways: boolean;
  g: number;
  s: number;
  d: number;
}

export class Finder {
  private readonly layout: Layout;
  private readonly rows = new Map<number, number[]>();
  private readonly chip: Chip;
  private readonly nodes: Nodes;

  constructor(layout: Layout, nodes: Nodes, chip: Chip) {
    this.layout = layout;
    this.chip = chip;
    this.nodes = nodes;
    const n = layout.get('instType').length;
    for (let i = 0; i < n; i++) {
      const b = this.cellBox(i),
        y = Math.round(((b[1] + b[3]) / 2 / ROW) * 2);
      (this.rows.get(y) ?? this.rows.set(y, []).get(y)!).push(i);
    }
  }
  /** Outline of a placed cell, without the well overhang. */
  cellBox(i: number): [number, number, number, number] {
    const L = this.layout,
      k = L.head.cells[L.get('instType')[i]],
      at = L.get('instAt'),
      r = L.get('instRot')[i];
    const a = turn(r, k.box[0] / 5 + EDGE, k.box[1] / 5 + 48),
      b = turn(r, k.box[2] / 5 - EDGE, k.box[3] / 5 - EDGE);
    return [
      at[i * 2] + Math.min(a[0], b[0]),
      at[i * 2 + 1] + Math.min(a[1], b[1]),
      at[i * 2] + Math.max(a[0], b[0]),
      at[i * 2 + 1] + Math.max(a[1], b[1]),
    ];
  }
  /** Placed cells whose outline comes within `r` of a point, nearest first. */
  cellsNear(x: number, y: number, r: number): number[] {
    const out: [number, number][] = [];
    for (let row = Math.floor(((y - r) / ROW) * 2) - 1; row <= Math.ceil(((y + r) / ROW) * 2) + 1; row++)
      for (const i of this.rows.get(row) ?? []) {
        const b = this.cellBox(i),
          dx = Math.max(b[0] - x, 0, x - b[2]),
          dy = Math.max(b[1] - y, 0, y - b[3]),
          d = Math.hypot(dx, dy);
        if (d <= r) out.push([d + (this.chipCell(i) ? 0 : 60), i]);
      }
    return out.sort((a, b) => a[0] - b[0]).map(([, i]) => i);
  }
  /** index into chip.cells for a placed cell, or undefined for filler */
  chipCell(i: number): Chip['cells'][number] | undefined {
    const c = this.layout.get('instCell')[i];
    return c >= 0 ? this.chip.cells[c] : undefined;
  }
  chipCellIndex(i: number): number {
    return this.layout.get('instCell')[i];
  }

  /** The transistors of a placed cell, in chip coordinates, with chip-wide node numbers. */
  fets(i: number): FetSpot[] {
    const L = this.layout,
      k = L.head.cells[L.get('instType')[i]],
      box = L.get('cellsFetBox'),
      info = L.get('cellsFet'),
      at = L.get('instAt'),
      r = L.get('instRot')[i],
      base = this.nodes.first[i],
      out: FetSpot[] = [];
    for (let f = k.fets[0], e = f + k.fets[1]; f < e; f++) {
      const a = turn(r, box[f * 4], box[f * 4 + 1]),
        b = turn(r, box[f * 4 + 2], box[f * 4 + 3]);
      out.push({
        inst: i,
        fet: f - k.fets[0],
        p: info[f * 5] === 1,
        x0: at[i * 2] + Math.min(a[0], b[0]),
        y0: at[i * 2 + 1] + Math.min(a[1], b[1]),
        x1: at[i * 2] + Math.max(a[0], b[0]),
        y1: at[i * 2 + 1] + Math.max(a[1], b[1]),
        sideways: r % 2 === 0,
        g: this.nodes.map[base + info[f * 5 + 1]],
        s: this.nodes.map[base + info[f * 5 + 2]],
        d: this.nodes.map[base + info[f * 5 + 3]],
      });
    }
    return out;
  }
  fetNear(x: number, y: number, r: number): FetSpot | undefined {
    let best: FetSpot | undefined,
      bd = r;
    for (const i of this.cellsNear(x, y, r))
      if (this.chipCell(i))
        for (const f of this.fets(i)) {
          const d = Math.hypot(Math.max(f.x0 - x, 0, x - f.x1), Math.max(f.y0 - y, 0, y - f.y1));
          if (d < bd) {
            bd = d;
            best = f;
          }
        }
    return best;
  }
  /** A transistor of the nearest gate, however far away it is, up to `r`. */
  gateNear(x: number, y: number, r: number): FetSpot | undefined {
    const i = this.cellsNear(x, y, r).find((k) => {
      const c = this.chipCell(k);
      return !!c?.p && this.layout.head.cells[this.layout.get('instType')[k]].fets[1] > 0;
    });
    if (i === undefined) return undefined;
    const off = (f: FetSpot) => Math.hypot(Math.max(f.x0 - x, 0, x - f.x1), Math.max(f.y0 - y, 0, y - f.y1));
    return this.fets(i).reduce((a, b) => (off(b) < off(a) ? b : a));
  }
  /** The topmost routed wire under a point, looking only at layers from `low` to `high`, and if there is an `only`, at the wires it approves of. */
  wireAt(x: number, y: number, low: number, high: number, only?: (net: number) => boolean): number {
    const L = this.layout,
      box = L.get('wireBox'),
      layer = L.get('wireLayer'),
      net = L.get('wireNet'),
      G = 4096;
    if (!this.wires) {
      this.wires = new Map();
      for (let i = 0; i < layer.length; i++)
        for (let gx = Math.floor(box[i * 4] / G); gx <= Math.floor(box[i * 4 + 2] / G); gx++)
          for (let gy = Math.floor(box[i * 4 + 1] / G); gy <= Math.floor(box[i * 4 + 3] / G); gy++) {
            const k = gx * 4096 + gy;
            (this.wires.get(k) ?? this.wires.set(k, []).get(k)!).push(i);
          }
    }
    let best = -1,
      top = -1;
    const slack = only ? 40 : 12;
    for (const i of this.wires.get(Math.floor(x / G) * 4096 + Math.floor(y / G)) ?? []) {
      const l = layer[i];
      if (l < low || l > high || l <= top || net[i] < 2 || net[i] === 65535 || (only && !only(net[i]))) continue;
      if (x >= box[i * 4] - slack && x <= box[i * 4 + 2] + slack && y >= box[i * 4 + 1] - slack && y <= box[i * 4 + 3] + slack) {
        top = l;
        best = net[i];
      }
    }
    return best;
  }
  private wires: Map<number, number[]> | undefined;
  /** Is there a drawing in the top metal within `r` of this point? It is the only top metal that belongs to no wire. */
  drawing(x: number, y: number, r: number): boolean {
    const L = this.layout,
      box = L.get('wireBox');
    if (!this.art) {
      const layer = L.get('wireLayer'),
        net = L.get('wireNet');
      this.art = [];
      for (let i = 0; i < layer.length; i++) if (layer[i] === 19 && net[i] === 65535) this.art.push(i);
    }
    return this.art.some((i) => x > box[i * 4] - r && x < box[i * 4 + 2] + r && y > box[i * 4 + 1] - r && y < box[i * 4 + 3] + r);
  }
  private art: number[] | undefined;
  /** The nearest memory cell to a point in a memory block: the middle of one of its transistors, and its outline. */
  bitNear(x: number, y: number): { x: number; y: number; box: [number, number, number, number]; bit: number } | undefined {
    const L = this.layout,
      bi = this.memoryAt(x, y);
    if (bi < 0) return undefined;
    const b = L.head.blocks[bi],
      back = [0, 3, 2, 1, 4, 5, 6, 7][b.rot],
      [lx, ly] = turn(back, x - b.x / 5, y - b.y / 5),
      at = L.get('sramAt'),
      rot = L.get('sramRot'),
      bits = L.get('sramBit');
    let best = -1,
      bd = Infinity;
    for (let i = 0; i < bits.length; i++)
      if (bits[i] >= 0) {
        const c = turn(rot[i], 312, 197),
          d = Math.abs(at[i * 2] + c[0] - lx) + Math.abs(at[i * 2 + 1] + c[1] - ly);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
    if (best < 0) return undefined;
    const kind = L.head.sram[L.get('sramType')[best]],
      fb = L.get('sramFetBox'),
      out = (px: number, py: number) => {
        const p = turn(rot[best], px, py),
          q = turn(b.rot, at[best * 2] + p[0], at[best * 2 + 1] + p[1]);
        return [b.x / 5 + q[0], b.y / 5 + q[1]] as const;
      };
    let spot = out(312, 197),
      near = Infinity;
    for (let f = kind.fets[0], e = f + kind.fets[1]; f < e; f++) {
      const p = out((fb[f * 4] + fb[f * 4 + 2]) / 2, (fb[f * 4 + 1] + fb[f * 4 + 3]) / 2),
        d = Math.hypot(p[0] - x, p[1] - y);
      if (d < near) {
        near = d;
        spot = p;
      }
    }
    const a = out(0, 0),
      c = out(624, 395);
    return {
      x: spot[0],
      y: spot[1],
      box: [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1])],
      bit: bits[best],
    };
  }
  /** The nearest point inside a memory block, up to `r` away. */
  memoryNear(x: number, y: number, r: number): { x: number; y: number } | undefined {
    let best: { x: number; y: number } | undefined,
      bd = r;
    for (const b of this.layout.head.blocks) {
      const c = turn(b.rot, b.w / 5, b.h / 5),
        x0 = b.x / 5 + Math.min(0, c[0]),
        y0 = b.y / 5 + Math.min(0, c[1]),
        p = { x: Math.min(x0 + Math.abs(c[0]), Math.max(x0, x)), y: Math.min(y0 + Math.abs(c[1]), Math.max(y0, y)) },
        d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }
  /** Is this point in one of the memory blocks? */
  memoryAt(x: number, y: number): number {
    return this.layout.head.blocks.findIndex((b) => {
      const c = turn(b.rot, b.w / 5, b.h / 5),
        x0 = b.x / 5 + Math.min(0, c[0]),
        y0 = b.y / 5 + Math.min(0, c[1]);
      return x >= x0 && x <= x0 + Math.abs(c[0]) && y >= y0 && y <= y0 + Math.abs(c[1]);
    });
  }
}
