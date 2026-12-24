import type { Chip } from '../sim/chip.ts';
import { type Layout, type Nodes, turn } from './layout.ts';

/** Answers "what is at this spot on the chip?". Positions are in layout units from the chip's lower left corner. */

const ROW = 544, EDGE = 38;                      // a cell row is 2.72 um tall; wells stick out 0.19 um each side

export interface FetSpot { inst: number; fet: number; p: boolean; x0: number; y0: number; x1: number; y1: number; /** current flows left to right rather than up and down */ sideways: boolean; g: number; s: number; d: number; }

export class Finder {
  private readonly layout: Layout;
  private readonly rows = new Map<number, number[]>();
  private readonly chip: Chip;
  private readonly nodes: Nodes;

  constructor(layout: Layout, nodes: Nodes, chip: Chip) {
    this.layout = layout; this.chip = chip; this.nodes = nodes;
    const n = layout.get('instType').length;
    for (let i = 0; i < n; i++) { const b = this.cellBox(i), y = Math.round((b[1] + b[3]) / 2 / ROW * 2); (this.rows.get(y) ?? this.rows.set(y, []).get(y)!).push(i); }
  }
  /** Outline of a placed cell, without the well overhang. */
  cellBox(i: number): [number, number, number, number] {
    const L = this.layout, k = L.head.cells[L.get('instType')[i]], at = L.get('instAt'), r = L.get('instRot')[i];
    const a = turn(r, k.box[0] / 5 + EDGE, k.box[1] / 5 + 48), b = turn(r, k.box[2] / 5 - EDGE, k.box[3] / 5 - EDGE);
    return [at[i * 2] + Math.min(a[0], b[0]), at[i * 2 + 1] + Math.min(a[1], b[1]), at[i * 2] + Math.max(a[0], b[0]), at[i * 2 + 1] + Math.max(a[1], b[1])];
  }
  /** Placed cells whose outline comes within `r` of a point, nearest first. */
  cellsNear(x: number, y: number, r: number): number[] {
    const out: [number, number][] = [];
    for (let row = Math.floor((y - r) / ROW * 2) - 1; row <= Math.ceil((y + r) / ROW * 2) + 1; row++) for (const i of this.rows.get(row) ?? []) {
      const b = this.cellBox(i), dx = Math.max(b[0] - x, 0, x - b[2]), dy = Math.max(b[1] - y, 0, y - b[3]), d = Math.hypot(dx, dy);
      if (d <= r) out.push([d + (this.chipCell(i) ? 0 : 60), i]);
    }
    return out.sort((a, b) => a[0] - b[0]).map(([, i]) => i);
  }
  /** index into chip.cells for a placed cell, or undefined for filler */
  chipCell(i: number): Chip['cells'][number] | undefined { const c = this.layout.get('instCell')[i]; return c >= 0 ? this.chip.cells[c] : undefined; }
  chipCellIndex(i: number): number { return this.layout.get('instCell')[i]; }

  /** The transistors of a placed cell, in chip coordinates, with chip-wide node numbers. */
  fets(i: number): FetSpot[] {
    const L = this.layout, k = L.head.cells[L.get('instType')[i]], box = L.get('cellsFetBox'), info = L.get('cellsFet'), at = L.get('instAt'), r = L.get('instRot')[i], base = this.nodes.first[i], out: FetSpot[] = [];
    for (let f = k.fets[0], e = f + k.fets[1]; f < e; f++) {
      const a = turn(r, box[f * 4], box[f * 4 + 1]), b = turn(r, box[f * 4 + 2], box[f * 4 + 3]);
      out.push({ inst: i, fet: f - k.fets[0], p: info[f * 5] === 1, x0: at[i * 2] + Math.min(a[0], b[0]), y0: at[i * 2 + 1] + Math.min(a[1], b[1]), x1: at[i * 2] + Math.max(a[0], b[0]), y1: at[i * 2 + 1] + Math.max(a[1], b[1]),
        sideways: r % 2 === 0, g: this.nodes.map[base + info[f * 5 + 1]], s: this.nodes.map[base + info[f * 5 + 2]], d: this.nodes.map[base + info[f * 5 + 3]] });
    }
    return out;
  }
  fetNear(x: number, y: number, r: number): FetSpot | undefined {
    let best: FetSpot | undefined, bd = r;
    for (const i of this.cellsNear(x, y, r)) if (this.chipCell(i)) for (const f of this.fets(i)) { const d = Math.hypot(Math.max(f.x0 - x, 0, x - f.x1), Math.max(f.y0 - y, 0, y - f.y1)); if (d < bd) { bd = d; best = f; } }
    return best;
  }
  /** Is this point in one of the memory blocks? */
  memoryAt(x: number, y: number): number {
    return this.layout.head.blocks.findIndex((b) => { const c = turn(b.rot, b.w / 5, b.h / 5), x0 = b.x / 5 + Math.min(0, c[0]), y0 = b.y / 5 + Math.min(0, c[1]); return x >= x0 && x <= x0 + Math.abs(c[0]) && y >= y0 && y <= y0 + Math.abs(c[1]); });
  }
}
