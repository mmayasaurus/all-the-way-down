import { type Chip, evalExpr } from './chip.ts';
import type { Fault, GateSim } from './gatesim.ts';

/**
 * One tick of the clock, in slow motion.
 *
 * The fast simulator jumps from one settled state to the next. This fills in the journey: the clock
 * edge spreads through its tree of buffers, the flip-flops change, and the news ripples out through the
 * gates, each taking as long as the timing analysis of the finished layout says it takes.
 */

/** A tick lasts 80 ns at the speed the chip was designed for. Times here are in units of 10 ps. */
export const TICK = 8000;
const HALF = TICK / 2,
  MEMORY_DELAY = 45,
  PAD_DELAY = 20;

export interface Change {
  at: number;
  net: number;
  to: 0 | 1;
}

export class Ripple {
  private readonly chip: Chip;
  private readonly sim: GateSim;
  private readonly delay: Uint8Array;
  /** where each cell's pins start in `delay` */
  private readonly pin0: Int32Array;
  /** cells listening to each wire, as pairs of (cell, pin) */
  private readonly fan0: Int32Array;
  private readonly fan: Int32Array;
  private readonly tables: (Uint8Array | undefined)[][] = [];
  private readonly inputs: number[][] = [];
  private readonly clkPin: number[] = [];
  private readonly faults = new Map<number, Uint8Array>();
  private readonly buckets: number[][] = Array.from({ length: TICK + 256 }, () => []);
  private readonly cur: Uint8Array;
  private readonly due: Int32Array;
  private readonly dueTo: Uint8Array;
  private readonly after: Uint8Array;
  private readonly inputNets: number[];

  constructor(sim: GateSim, delay: Uint8Array) {
    const chip = sim.chip,
      N = chip.nets.length;
    this.chip = chip;
    this.sim = sim;
    this.delay = delay;
    this.cur = new Uint8Array(N);
    this.due = new Int32Array(N).fill(-1);
    this.dueTo = new Uint8Array(N);
    this.after = new Uint8Array(N);
    this.inputNets = Object.entries(chip.ports).flatMap(([p, v]) => (v.dir === 'input' && p !== 'clk' ? v.nets : []));
    for (const t of chip.types) {
      const ins = t.pins.flatMap(([, d], i) => (d === 'i' ? [i] : []));
      this.inputs.push(ins);
      this.clkPin.push(t.ff ? t.pins.findIndex(([p]) => p === t.ff!.clock) : -1);
      this.tables.push(
        t.pins.map(([p, d]) => {
          if (d !== 'o' || !(p in t.out) || t.ff) return undefined;
          const names = ins.map((i) => t.pins[i][0]);
          return Uint8Array.from({ length: 1 << ins.length }, (_, row) => evalExpr(t.out[p], (n) => (row >> names.indexOf(n)) & 1));
        }),
      );
    }
    this.pin0 = new Int32Array(chip.cells.length);
    const count = new Int32Array(N + 1);
    let at = 0;
    chip.cells.forEach((c, ci) => {
      this.pin0[ci] = at;
      if (!c.p) return;
      at += c.p.length;
      for (const i of this.inputs[c.t]) if (c.p[i] > 1) count[c.p[i] + 1] += 2;
    });
    if (delay.length !== at) throw new Error(`delays are for another chip: ${delay.length} pins, expected ${at}`);
    for (let i = 0; i < N; i++) count[i + 1] += count[i];
    this.fan0 = count.slice();
    this.fan = new Int32Array(count[N]);
    chip.cells.forEach((c, ci) => {
      if (c.p)
        for (const i of this.inputs[c.t])
          if (c.p[i] > 1) {
            this.fan[count[c.p[i]]++] = ci;
            this.fan[count[c.p[i]]++] = i;
          }
    });
  }

  setFaults(list: Fault[]): void {
    this.faults.clear();
    for (const f of list) this.faults.set(f.cell * 16 + f.pin, f.table);
  }

  /**
   * Play one tick. `tick` must advance the fast simulator by one clock. Returns every change of every
   * wire in the order it happens, and leaves the simulator settled in its new state.
   */
  play(tick: () => void): Change[] {
    const { sim, cur, after, buckets, due } = this,
      out: Change[] = [],
      clk = this.chip.ports.clk.nets[0],
      was = this.inputNets.map((n) => sim.nets[n]);
    sim.settle();
    cur.set(sim.nets);
    for (const n of sim.clockNets) cur[n] = 0;
    tick();
    sim.settle();
    after.set(sim.nets);
    due.fill(-1);
    this.plan(0, clk, 1, 0);
    this.plan(HALF, clk, 0, -2);
    this.inputNets.forEach((n, i) => {
      if (after[n] !== was[i]) this.plan(PAD_DELAY, n, after[n] as 0 | 1, 0);
    });
    for (const ci of this.srams) {
      const s = this.chip.cells[ci].sram!;
      for (const n of [...s.dout0, ...s.dout1]) if (n > 1 && cur[n] !== after[n]) this.plan(HALF + MEMORY_DELAY, n, after[n] as 0 | 1, 0);
    }
    for (let t = 0; t < buckets.length; t++) {
      const b = buckets[t];
      for (let k = 0; k < b.length; k += 2) {
        const net = b[k],
          to = b[k + 1] as 0 | 1,
          special = b[k + 1] >= 2;
        if (special) {
          cur[net] = 0;
          out.push({ at: t, net, to: 0 });
          this.spread(t, net);
          continue;
        }
        if (due[net] !== t || this.dueTo[net] !== to) continue; // it was called off
        due[net] = -1;
        if (cur[net] === to) continue;
        cur[net] = to;
        out.push({ at: t, net, to });
        this.spread(t, net);
      }
      b.length = 0;
    }
    return out;
  }
  /** Wires that ended the last tick somewhere other than where the fast simulator says. For testing. */
  disagreements(): number[] {
    const r: number[] = [],
      clk = this.sim.clockNets;
    for (let i = 0; i < this.cur.length; i++) if (this.cur[i] !== this.after[i] && !clk.has(i)) r.push(i);
    return r;
  }
  private get srams(): number[] {
    return this.sim.sramCells;
  }

  private plan(t: number, net: number, to: 0 | 1, kind: number): void {
    const at = Math.min(t, this.buckets.length - 1);
    if (kind === -2) {
      this.buckets[at].push(net, 2);
      return;
    }
    this.due[net] = at;
    this.dueTo[net] = to;
    this.buckets[at].push(net, to);
  }

  private spread(t: number, net: number): void {
    const { chip, cur, fan, due } = this;
    for (let k = this.fan0[net]; k < this.fan0[net + 1]; k += 2) {
      const ci = fan[k],
        pi = fan[k + 1],
        c = chip.cells[ci],
        p = c.p!,
        d = this.delay[this.pin0[ci] + pi],
        ff = this.clkPin[c.t] >= 0;
      if (ff) {
        // A flip-flop only listens when its clock rises; what it will say has already been worked out.
        if (pi !== this.clkPin[c.t] || !cur[net]) continue;
        const pins = chip.types[c.t].pins;
        for (let o = 0; o < p.length; o++)
          if (pins[o][1] === 'o' && p[o] > 1 && cur[p[o]] !== this.after[p[o]]) this.plan(t + d, p[o], this.after[p[o]] as 0 | 1, 0);
        continue;
      }
      const ins = this.inputs[c.t],
        tabs = this.tables[c.t];
      let row = 0;
      for (let i = 0; i < ins.length; i++) if (p[ins[i]] >= 0 && cur[p[ins[i]]]) row |= 1 << i;
      for (let o = 0; o < p.length; o++) {
        const q = p[o];
        let tab = tabs[o];
        if (!tab || q <= 1) continue;
        if (this.faults.size) tab = this.faults.get(ci * 16 + o) ?? tab;
        let v = tab[row];
        if (v === 2) v = cur[q];
        if (due[q] >= 0) {
          if (this.dueTo[q] === v) continue;
          due[q] = -1;
        } // changed its mind before it got there
        if (v !== cur[q]) this.plan(t + d, q, v as 0 | 1, 0);
      }
    }
  }
}
