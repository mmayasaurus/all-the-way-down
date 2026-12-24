import type { Finder } from '../data/find.ts';
import type { Layout, Nodes } from '../data/layout.ts';
import type { Chip } from '../sim/chip.ts';
import type { Fault } from '../sim/gatesim.ts';
import { type Circuit, type Damage, circuits, flopTruth, truth } from '../sim/switches.ts';

/**
 * The parts of the chip the gate simulator does not know about: the little wires inside each cell, and
 * transistors that somebody has broken.
 */
export class Inner {
  private readonly kinds: Circuit[];
  private readonly layout: Layout;
  private readonly nodes: Nodes;
  private readonly chip: Chip;
  private readonly find: Finder;
  private readonly held = new Map<number, Float32Array>();
  private readonly seen = new Map<number, string>();
  /** broken transistors: placed cell -> transistor -> how */
  readonly broken = new Map<number, Map<number, Damage>>();

  constructor(layout: Layout, nodes: Nodes, chip: Chip, find: Finder) {
    this.layout = layout;
    this.nodes = nodes;
    this.chip = chip;
    this.find = find;
    this.kinds = circuits(layout, chip.types);
  }

  circuit(inst: number): Circuit {
    return this.kinds[this.layout.get('instType')[inst]];
  }
  private damageOf(inst: number) {
    const d = this.broken.get(inst);
    return d ? (f: number) => d.get(f) ?? 'ok' : undefined;
  }

  /** Work out the voltages inside these cells from the voltages on their pins. */
  solve(insts: number[], volts: Uint8Array, set: (node: number, v: number) => void): void {
    for (const i of insts) {
      const c = this.circuit(i),
        base = this.nodes.first[i],
        map = this.nodes.map,
        cell = this.find.chipCell(i);
      if (!c.fets.length || !cell?.p) continue;
      const type = this.chip.types[cell.t];
      let key = '';
      for (let k = 0; k < c.pins; k++) key += volts[map[base + k]] > 127 ? '1' : '0';
      if (this.seen.get(i) === key) continue;
      this.seen.set(i, key);
      const v = this.held.get(i) ?? this.held.set(i, new Float32Array(c.nodes.length)).get(i)!,
        broken = this.broken.has(i);
      const inputs = (n: number) => n < c.pins && (type.pins[n][1] === 'i' || (!!type.ff && !broken));
      for (let k = 0; k < c.pins; k++) {
        const net = map[base + k];
        if (net < volts.length) v[k] = volts[net] / 255;
      }
      c.settle(v, inputs, this.damageOf(i));
      for (let k = c.pins; k < c.nodes.length; k++) if (c.rail[k] < 0) set(map[base + k], v[k] * 255);
      if (broken) for (let k = 0; k < c.pins; k++) if (type.pins[k][1] === 'o') set(map[base + k], v[k] * 255);
    }
  }

  break(inst: number, fet: number, how: Damage): void {
    const d = this.broken.get(inst) ?? this.broken.set(inst, new Map()).get(inst)!;
    if (how === 'ok') {
      d.delete(fet);
      if (!d.size) this.broken.delete(inst);
    } else d.set(fet, how);
    this.seen.delete(inst);
  }
  get count(): number {
    let n = 0;
    for (const d of this.broken.values()) n += d.size;
    return n;
  }

  /** What the damage does to the logic: a new truth table for each output of each broken cell. */
  faults(): Fault[] {
    const out: Fault[] = [];
    for (const [i] of this.broken) {
      const ci = this.find.chipCellIndex(i);
      if (ci < 0) continue;
      const type = this.chip.types[this.chip.cells[ci].t],
        c = this.circuit(i),
        dmg = this.damageOf(i);
      if (type.ff) out.push({ cell: ci, pin: -1, table: flopTruth(c, type, dmg) });
      else
        type.pins.forEach(([p, d], pin) => {
          if (d === 'o' && p in type.out) out.push({ cell: ci, pin, table: truth(c, type, pin, dmg) });
        });
    }
    return out;
  }
}
