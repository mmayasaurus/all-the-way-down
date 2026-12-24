import { type Cell, type Chip, type Expr, SRAM_WORDS, evalExpr } from './chip.ts';
import { type Tree, factor } from './factor.ts';
import { Code, type Func, OP, assemble } from './wasm.ts';

/**
 * Compiles the chip's netlist to WebAssembly and runs it.
 *
 * Every logic cell becomes a couple of machine instructions, in dependency order, so one call to
 * `step()` is one tick of the chip's clock: all the gates settle, then all the flip-flops and memories
 * capture. Nothing here knows what a processor is. It only knows gates.
 *
 * Two versions of the same logic are generated:
 *   step()    fast: only writes down the wires that something else will need
 *   settle()  complete: writes the value of every wire in the chip, for drawing
 *
 * Inside the generated code every value is exactly 0 or 1. Inversions are not computed but remembered,
 * and carried along until something forces them out, which is hardly ever.
 */

const RAM_BASE = 0; // 4 banks x 2 KB
const DOUT_BASE = 4 * SRAM_WORDS * 4; // two latched output words per bank
const NET_BASE = DOUT_BASE + 64; // one byte per wire

/** A replacement truth table for a cell somebody has damaged. */
export interface Fault {
  cell: number;
  /** which output pin; -1 = what a flip-flop captures, whose table has the old value as an extra last input */
  pin: number;
  /** output for each input combination, index bit i = i-th input pin; 2 = keeps its previous value */
  table: Uint8Array;
}

type Val = { local: number; inv: boolean } | { k: 0 | 1 };

/** Where a wire's value really comes from, looking back through buffers and inverters. */
interface Source {
  net: number;
  inv: boolean;
}

const healthy = new WeakMap<Chip, { module: WebAssembly.Module; tapped: Source }>();

export class GateSim {
  readonly memory: WebAssembly.Memory;
  readonly nets: Uint8Array;
  readonly ram: Uint8Array;
  readonly ram32: Uint32Array;
  private stepFn!: () => number;
  private settleFn!: () => void;
  readonly keyNets: number[];
  readonly rstNet: number;
  readonly misoNet: number;
  /** flip-flop output nets, for state snapshots */
  readonly stateNets: number[] = [];
  readonly gateCount: number;
  /** wires that carry the clock */
  readonly clockNets: Set<number>;
  readonly sramCells: number[];

  readonly chip: Chip;
  private readonly dout32: Uint32Array;
  /** memory output wire -> word and bit where the fast version keeps it */
  private readonly packed = new Map<number, number>();
  private tapped: Source = { net: 0, inv: false };

  private constructor(chip: Chip) {
    this.chip = chip;
    const bytes = NET_BASE + chip.nets.length;
    this.memory = new WebAssembly.Memory({ initial: Math.ceil(bytes / 65536) });
    this.nets = new Uint8Array(this.memory.buffer, NET_BASE, chip.nets.length);
    this.ram = new Uint8Array(this.memory.buffer, RAM_BASE, 4 * SRAM_WORDS * 4);
    this.ram32 = new Uint32Array(this.memory.buffer, RAM_BASE, 4 * SRAM_WORDS);
    this.nets[1] = 1;
    this.dout32 = new Uint32Array(this.memory.buffer, DOUT_BASE, 8);
    chip.cells
      .filter((c) => c.sram)
      .forEach((c, bank) =>
        [c.sram!.dout0, c.sram!.dout1].forEach((port, k) =>
          port.forEach((n, i) => {
            if (n > 1) this.packed.set(n, ((bank * 2 + k) << 5) | i);
          }),
        ),
      );
    this.keyNets = chip.ports.key.nets;
    this.rstNet = chip.ports.rst_n.nets[0];
    this.misoNet = chip.ports.cart_miso.nets[0];
    for (const c of chip.cells) {
      const ty = chip.types[c.t];
      if (!ty.ff || !c.p) continue;
      ty.pins.forEach(([, d], i) => {
        if (d === 'o' && c.p![i] >= 0) this.stateNets.push(c.p![i]);
      });
    }
    this.gateCount = chip.cells.length;
    this.clockNets = clockTree(chip);
    this.sramCells = chip.cells.flatMap((c, i) => (c.sram ? [i] : []));
  }

  static async create(chip: Chip): Promise<GateSim> {
    const s = new GateSim(chip);
    await s.rebuild([]);
    return s;
  }

  /**
   * Recompile, for example after a transistor has been cut. State carries over. `tap` is a wire that
   * `peek` should be able to read after every tick, even if the fast version would not have written it down.
   */
  async rebuild(faults: Fault[], tap = -1): Promise<void> {
    // Engines spend their first seconds with a module on making it faster, so the healthy chip's is worth keeping.
    const plain = !faults.length && tap < 2,
      kept = plain ? healthy.get(this.chip) : undefined;
    const { module, tapped } =
      kept ??
      (await (async () => {
        const { bin, tapped } = generate(this.chip, faults, tap);
        return { module: await WebAssembly.compile(bin), tapped };
      })());
    if (plain) healthy.set(this.chip, { module, tapped });
    const instance = await WebAssembly.instantiate(module, { env: { m: this.memory } });
    this.stepFn = instance.exports.step as () => number;
    this.settleFn = instance.exports.settle as () => void;
    this.tapped = tapped;
  }

  /** One clock tick. Returns the output pins as they were just before the edge, packed like the RTL trace. */
  step(): number {
    return this.stepFn();
  }
  /** Let every wire reach its final value for the current state, without a clock edge. */
  settle(): void {
    this.settleFn();
  }

  /** The tapped wire's value, without settling the rest of the chip. */
  peek(): number {
    const { net, inv } = this.tapped,
      d = this.packed.get(net),
      v = d === undefined ? this.nets[net] : (this.dout32[d >> 5] >>> (d & 31)) & 1;
    return inv ? v ^ 1 : v;
  }

  /** Everything there is to know about the machine right now, as one block of bytes. */
  save(): Uint8Array {
    return new Uint8Array(this.memory.buffer).slice(0, NET_BASE + this.nets.length);
  }
  restore(b: Uint8Array): void {
    new Uint8Array(this.memory.buffer).set(b);
  }
}

/** Order combinational cells so that each comes after everything it reads. */
function levelize(chip: Chip): { order: number[]; flops: number[]; srams: number[] } {
  const driver = new Int32Array(chip.nets.length).fill(-1);
  const flops: number[] = [],
    srams: number[] = [],
    comb: number[] = [];
  chip.cells.forEach((c, i) => {
    const ty = chip.types[c.t];
    if (ty.sram) {
      srams.push(i);
      return;
    }
    if (ty.ff) {
      flops.push(i);
      return;
    }
    if (!ty.pins.some(([, d]) => d === 'o')) return; // diodes, wells, filler
    comb.push(i);
    ty.pins.forEach(([, d], pi) => {
      if (d === 'o' && c.p![pi] >= 0) driver[c.p![pi]] = i;
    });
  });
  const state = new Uint8Array(chip.cells.length),
    order: number[] = [];
  const visit = (root: number) => {
    const stack: [number, number][] = [[root, 0]];
    state[root] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1],
        c = chip.cells[top[0]],
        pins = chip.types[c.t].pins;
      let pushed = false;
      while (top[1] < pins.length) {
        const pi = top[1]++;
        if (pins[pi][1] !== 'i' || c.p![pi] < 0) continue;
        const d = driver[c.p![pi]];
        if (d < 0 || state[d] === 2) continue;
        if (state[d] === 1) throw new Error(`combinational loop through ${chip.cells[d].n}`);
        state[d] = 1;
        stack.push([d, 0]);
        pushed = true;
        break;
      }
      if (!pushed && top[1] >= pins.length) {
        state[top[0]] = 2;
        order.push(top[0]);
        stack.pop();
      }
    }
  };
  for (const i of comb) if (!state[i]) visit(i);
  return { order, flops, srams };
}

/** Which nets are just the clock, passed on through buffers. Flip-flops must all hang off this tree. */
export function clockTree(chip: Chip): Set<number> {
  const clk = new Set<number>([chip.ports.clk.nets[0]]);
  const bufs = chip.cells.filter((c) => isBuffer(chip, c));
  for (let grew = true; grew;) {
    grew = false;
    for (const c of bufs) {
      const [i, o] = bufferPins(chip, c);
      if (clk.has(i) && !clk.has(o)) {
        clk.add(o);
        grew = true;
      }
    }
  }
  return clk;
}

function isBuffer(chip: Chip, c: Cell): boolean {
  const ty = chip.types[c.t],
    outs = Object.values(ty.out);
  return !ty.ff && !ty.sram && outs.length === 1 && typeof outs[0] === 'string';
}
function bufferPins(chip: Chip, c: Cell): [number, number] {
  const ty = chip.types[c.t];
  return [c.p![ty.pins.findIndex(([, d]) => d === 'i')], c.p![ty.pins.findIndex(([, d]) => d === 'o')]];
}

/** Looks through every undamaged buffer, inverter and constant cell, so that a signal has one name however often it is repeated. */
function sources(chip: Chip, order: number[], damaged: Set<number>): Source[] {
  const src: Source[] = chip.nets.map((_, net) => ({ net, inv: false }));
  for (const ci of order) {
    const c = chip.cells[ci],
      ty = chip.types[c.t];
    if (damaged.has(ci)) continue;
    ty.pins.forEach(([p, d], pi) => {
      const net = c.p![pi];
      if (d !== 'o' || net < 2 || !(p in ty.out)) return;
      const { tree, ins } = shape(chip, c, p),
        inv = tree.op === 'not',
        t = tree.op === 'not' ? tree.a : tree;
      if (t.op === 'const') src[net] = { net: t.k, inv: false };
      else if (t.op === 'in') {
        const from = ins[t.i] < 0 ? { net: 0, inv: false } : src[ins[t.i]];
        src[net] = { net: from.net, inv: from.inv !== inv };
      }
    });
  }
  return src;
}

/** The short way to compute an output (or a flip-flop's next value, for pin ''), and the wires it reads. */
function shape(chip: Chip, c: Cell, pin: string): { tree: Tree; ins: number[]; old: number } {
  const ty = chip.types[c.t],
    names = ty.pins.flatMap(([p, d]) => (d === 'i' && p !== ty.ff?.clock ? [p] : []));
  let known = shapes.get(ty);
  if (!known) shapes.set(ty, (known = new Map()));
  let tree = known.get(pin);
  if (!tree) {
    const e = pin ? ty.out[pin] : ty.ff!.next,
      vars = pin ? names : [...names, ty.ff!.q];
    known.set(
      pin,
      (tree = factor(
        Uint8Array.from({ length: 1 << vars.length }, (_, row) =>
          evalExpr(e, (n) => (n === ty.ff?.qn ? ((row >> vars.indexOf(ty.ff.q)) & 1) ^ 1 : (row >> vars.indexOf(n)) & 1)),
        ),
      )),
    );
  }
  return { tree, ins: names.map((n) => pinNet(chip, c, n)), old: names.length };
}
const shapes = new WeakMap<object, Map<string, Tree>>();

interface Gen {
  chip: Chip;
  flops: number[];
  srams: number[];
  clk: Set<number>;
  faults: Map<string, Fault>;
  src: Source[];
  /** wires that more than one generated function needs, so they must go through memory */
  shared: Uint8Array;
}

/**
 * One giant function would be simplest, and Chrome loves it, but Safari's optimiser gives up on
 * functions that size. So the logic is dealt out in slices of `CHUNK` cells.
 */
export const CHUNK = { size: 150 };
const slices = (cells: number[]) =>
  Array.from({ length: Math.ceil(cells.length / CHUNK.size) }, (_, i) => cells.slice(i * CHUNK.size, (i + 1) * CHUNK.size));

function generate(chip: Chip, faults: Fault[], tap: number): { bin: Uint8Array<ArrayBuffer>; tapped: Source } {
  const { order, flops, srams } = levelize(chip);
  const clk = clockTree(chip);
  for (const f of flops) {
    const ty = chip.types[chip.cells[f].t],
      ci = ty.pins.findIndex(([p]) => p === ty.ff!.clock);
    if (!clk.has(chip.cells[f].p![ci])) throw new Error(`${chip.cells[f].n} is not on the main clock`);
  }
  const damaged = new Set(faults.map((f) => f.cell)),
    src = sources(chip, order, damaged),
    shared = new Uint8Array(chip.nets.length);
  const outs = (ci: number) => {
    const c = chip.cells[ci],
      ty = chip.types[c.t];
    return ty.pins.flatMap(([, d], pi) => (d === 'o' && c.p![pi] >= 0 ? [c.p![pi]] : []));
  };
  const ins = (ci: number) => {
    const c = chip.cells[ci],
      ty = chip.types[c.t];
    return ty.pins.flatMap(([p, d], pi) => (d === 'i' && p !== ty.ff?.clock && c.p![pi] >= 0 ? [src[c.p![pi]].net] : []));
  };
  // What the clock edge and the outside world need to know...
  for (const fi of flops) for (const n of ins(fi)) shared[n] = 1;
  for (const si of srams) {
    const s = chip.cells[si].sram!;
    for (const n of [...s.csb0, ...s.web0, ...s.wmask0, ...s.addr0, ...s.din0, ...s.csb1, ...s.addr1]) shared[src[n].net] = 1;
  }
  for (const pt of Object.values(chip.ports)) for (const n of pt.nets) shared[src[n].net] = 1;
  if (tap > 1) shared[src[tap].net] = 1;
  for (const ci of damaged) for (const n of outs(ci)) shared[n] = 1;
  // ...decides which cells matter. Buffers and cells that nothing listens to are left out of the fast version.
  const wanted = shared.slice(),
    live: number[] = [];
  for (const ci of [...order].reverse())
    if (outs(ci).some((n) => src[n].net === n && wanted[n])) {
      live.push(ci);
      for (const n of ins(ci)) wanted[n] = 1;
    }
  const fast = slices(live.reverse()),
    full = slices(order),
    madeIn = new Int32Array(chip.nets.length).fill(-1);
  fast.forEach((ch, k) => {
    for (const ci of ch) {
      for (const n of ins(ci)) if (madeIn[n] >= 0 && madeIn[n] !== k) shared[n] = 1;
      for (const n of outs(ci)) madeIn[n] = k;
    }
  });

  const g: Gen = { chip, flops, srams, clk, faults: new Map(faults.map((f) => [`${f.cell}:${f.pin}`, f])), src, shared };
  const funcs = [
    ...fast.map((ch, k) => emitLogic(g, ch, `f${k}`, false)),
    emitCommit(g),
    ...full.map((ch, k) => emitLogic(g, ch, `s${k}`, true)),
  ];
  const step = new Code(),
    settle = new Code();
  for (let k = 0; k <= fast.length; k++) step.op(OP.call).u(k);
  for (let k = 0; k < full.length; k++) settle.op(OP.call).u(fast.length + 1 + k);
  for (const net of clk)
    settle
      .const(0)
      .const(1)
      .store8(NET_BASE + net);
  funcs.push({ name: 'step', locals: 0, code: step, returns: true }, { name: 'settle', locals: 0, code: settle, returns: false });
  return { bin: assemble(funcs), tapped: src[Math.max(tap, 0)] };
}

/** Emits logic into one function, remembering which wires are already sitting in local variables. */
class Emitter {
  readonly code = new Code();
  locals = 0;
  private readonly src: Source[];
  private readonly val: (Val | undefined)[];
  /** what has been computed already, so that two gates doing the same thing cost one */
  private readonly done = new Map<string, Val>();
  private readonly douts = new Map<number, readonly [word: number, bit: number]>();
  private readonly words = new Map<number, number>();

  constructor(g: Gen) {
    this.src = g.src;
    this.val = new Array(g.chip.nets.length);
    this.val[0] = { k: 0 };
    this.val[1] = { k: 1 };
    g.srams.forEach((ci, bank) => {
      const s = g.chip.cells[ci].sram!;
      s.dout0.forEach((n, i) => {
        if (n > 1) this.douts.set(n, [bank * 2, i]);
      });
      s.dout1.forEach((n, i) => {
        if (n > 1) this.douts.set(n, [bank * 2 + 1, i]);
      });
    });
  }
  tmp() {
    return this.locals++;
  }
  define(net: number, v: Val) {
    this.val[net] = v;
  }

  /** A wire's value. Memory outputs live in packed words; everything else that is not local is a byte. */
  wire(pin: number): Val {
    if (pin < 0) return { k: 0 };
    const { net, inv } = this.src[pin];
    let v = this.val[net];
    if (!v) {
      const l = this.tmp(),
        at = this.douts.get(net);
      if (at) {
        let w = this.words.get(at[0]);
        if (w === undefined) {
          w = this.tmp();
          this.words.set(at[0], w);
          this.code
            .const(0)
            .load(DOUT_BASE + at[0] * 4)
            .set(w);
        }
        this.code.get(w).const(at[1]).op(OP.i32shru).const(1).op(OP.i32and).set(l);
      } else
        this.code
          .const(0)
          .load8(NET_BASE + net)
          .set(l);
      v = this.val[net] = { local: l, inv: false };
    }
    return inv ? this.not(v) : v;
  }
  /** What the wire was at the end of the last tick, for wires that can be left floating. */
  before(net: number): Val {
    const l = this.tmp();
    this.code
      .const(0)
      .load8(NET_BASE + net)
      .set(l);
    return { local: l, inv: false };
  }
  push(v: Val) {
    if ('k' in v) {
      this.code.const(v.k);
      return;
    }
    this.code.get(v.local);
    if (v.inv) this.code.const(1).op(OP.i32xor);
  }
  store(net: number, v: Val) {
    this.code.const(0);
    this.push(v);
    this.code.store8(NET_BASE + net);
  }
  not(v: Val): Val {
    return 'k' in v ? { k: (v.k ^ 1) as 0 | 1 } : { local: v.local, inv: !v.inv };
  }
  private once(key: string, inv: boolean, emit: () => void): Val {
    let v = this.done.get(key);
    if (!v) {
      emit();
      const l = this.tmp();
      this.code.set(l);
      this.done.set(key, (v = { local: l, inv }));
    }
    return v;
  }
  and(a: Val, b: Val): Val {
    if ('k' in a) return a.k ? b : a;
    if ('k' in b) return b.k ? a : b;
    if (a.local === b.local) return a.inv === b.inv ? a : { k: 0 };
    if (a.local > b.local) [a, b] = [b, a];
    const x = a,
      y = b,
      { code } = this;
    if (x.inv && y.inv) return this.once(`${x.local}|${y.local}`, true, () => code.get(x.local).get(y.local).op(OP.i32or));
    if (!x.inv && !y.inv) return this.once(`${x.local}&${y.local}`, false, () => code.get(x.local).get(y.local).op(OP.i32and));
    // Most processors have a single instruction for this, and the compiler behind the compiler knows.
    const [p, n] = x.inv ? [y, x] : [x, y];
    return this.once(`${p.local}&~${n.local}`, false, () => code.get(p.local).get(n.local).const(-1).op(OP.i32xor, OP.i32and));
  }
  or(a: Val, b: Val): Val {
    return this.not(this.and(this.not(a), this.not(b)));
  }
  xor(a: Val, b: Val): Val {
    if ('k' in a) return a.k ? this.not(b) : b;
    if ('k' in b) return b.k ? this.not(a) : a;
    const inv = a.inv !== b.inv;
    if (a.local === b.local) return { k: inv ? 1 : 0 };
    const [x, y] = a.local < b.local ? [a.local, b.local] : [b.local, a.local],
      v = this.once(`${x}^${y}`, false, () => this.code.get(x).get(y).op(OP.i32xor));
    return inv ? this.not(v) : v;
  }
  mux(s: Val, a0: Val, a1: Val): Val {
    if ('k' in s) return s.k ? a1 : a0;
    if (s.inv) return this.mux(this.not(s), a1, a0);
    if ('k' in a0) return a0.k ? this.or(this.not(s), a1) : this.and(s, a1);
    if ('k' in a1) return a1.k ? this.or(s, a0) : this.and(this.not(s), a0);
    if (a0.local === a1.local) return a0.inv === a1.inv ? a0 : this.xor(s, a0);
    // ((a0 ^ a1) & s) ^ a0
    return this.xor(this.and(this.xor(a0, a1), s), a0);
  }
  build(t: Tree, ins: Val[]): Val {
    switch (t.op) {
      case 'const':
        return { k: t.k };
      case 'in':
        return ins[t.i];
      case 'not':
        return this.not(this.build(t.a, ins));
      case 'mux':
        return this.mux(this.build(t.s, ins), this.build(t.a0, ins), this.build(t.a1, ins));
      default:
        return this[t.op](this.build(t.a, ins), this.build(t.b, ins));
    }
  }
  /** A damaged cell's truth table, including rows where the wire is left floating and keeps what it had. */
  table(f: Fault, ins: Val[], old: () => Val): Val {
    const n = f.table.length,
      floats = f.table.includes(2);
    return floats
      ? this.build(factor(Uint8Array.from({ length: n * 2 }, (_, r) => (f.table[r % n] === 2 ? Number(r >= n) : f.table[r % n]))), [
          ...ins,
          old(),
        ])
      : this.build(factor(f.table), ins);
  }
  /** Pack wires into one integer, first wire in bit 0. */
  bits(nets: number[]) {
    nets.forEach((n, i) => {
      this.push(this.wire(n));
      if (i) this.code.const(i).op(OP.i32shl, OP.i32or);
    });
  }
  ifNot(net: number) {
    this.push(this.not(this.wire(net)));
    this.code.op(OP.if, 0x40);
  }
  ifSet(v: Val) {
    this.push(v);
    this.code.op(OP.if, 0x40);
  }
}

const pinNet = (chip: Chip, c: Cell, name: string) => c.p![chip.types[c.t].pins.findIndex(([p]) => p === name)];

function emitLogic(g: Gen, cells: number[], name: string, full: boolean): Func {
  const { chip } = g,
    e = new Emitter(g);
  for (const ci of cells) {
    const c = chip.cells[ci],
      ty = chip.types[c.t];
    if (isBuffer(chip, c) && g.clk.has(bufferPins(chip, c)[0])) continue;
    ty.pins.forEach(([p, d], pi) => {
      const net = c.p![pi];
      if (d !== 'o' || net < 0 || !(p in ty.out)) return;
      if (g.src[net].net !== net) {
        if (full) e.store(net, e.wire(net));
        return;
      }
      const fault = g.faults.get(`${ci}:${pi}`),
        { tree, ins } = shape(chip, c, p),
        vals = ins.map((n) => e.wire(n));
      const v = fault ? e.table(fault, vals, () => e.before(net)) : e.build(tree, vals);
      e.define(net, v);
      if (full || g.shared[net]) e.store(net, v);
    });
  }
  if (full && name === 's0') {
    // Memory outputs are kept packed; spread them out so the drawing code can see them.
    for (const ci of g.srams) {
      const s = chip.cells[ci].sram!;
      for (const n of [...s.dout0, ...s.dout1]) if (n > 1) e.store(n, e.wire(n));
    }
  }
  return { name, locals: e.locals, code: e.code, returns: false };
}

/** The clock edge: every flip-flop and memory captures at once. Returns the output pins. */
function emitCommit(g: Gen): Func {
  const { chip } = g,
    e = new Emitter(g),
    { code } = e;
  type Flop = { q: number; qInv: number; next: Val; de?: Val };
  const free: Flop[] = [],
    gated = new Map<string, Flop[]>();
  // Work out every next value first, then commit, so that they all see the same instant.
  for (const fi of g.flops) {
    const c = chip.cells[fi],
      ty = chip.types[c.t],
      ff = ty.ff!;
    const outs = ty.pins.flatMap(([p, d], i) => (d === 'o' && c.p![i] >= 0 ? [[p, c.p![i]] as const] : []));
    const q = outs.find(([p]) => ty.out[p] === ff.q)?.[1] ?? -1;
    const qInv = outs.find(([p]) => ty.out[p] !== ff.q)?.[1] ?? -1;
    const fault = g.faults.get(`${fi}:-1`),
      was = () => (q >= 0 ? e.wire(q) : e.not(e.wire(qInv))),
      { tree, ins } = shape(chip, c, ''),
      m = asMux(ff.next);
    if (fault) free.push({ q, qInv, next: e.table(fault, [...ins.map((n) => e.wire(n)), was()], was) });
    else if (m && m.a0 === ff.q && typeof m.a1 === 'string') {
      const de = e.wire(pinNet(chip, c, m.s)),
        key = JSON.stringify(de),
        f = { q, qInv, next: e.wire(pinNet(chip, c, m.a1)), de };
      (gated.get(key) ?? gated.set(key, []).get(key)!).push(f);
    } else free.push({ q, qInv, next: e.build(tree, [...ins.map((n) => e.wire(n)), was()]) });
  }
  const pt = chip.ports,
    pins = e.tmp();
  e.bits([
    ...pt.lcd_op.nets,
    ...pt.lcd_d.nets,
    ...pt.audio.nets,
    ...pt.cart_cs_n.nets,
    ...pt.cart_sck.nets,
    ...pt.cart_mosi.nets,
    ...pt.halted.nets,
  ]);
  code.set(pins);

  const at = e.tmp(),
    mask = e.tmp();
  g.srams.forEach((ci, bank) => {
    const s = chip.cells[ci].sram!,
      base = RAM_BASE + bank * SRAM_WORDS * 4;
    // make sure everything used inside the branches is loaded before them
    for (const n of [...s.addr0, ...s.din0, ...s.wmask0, ...s.web0, ...s.addr1, ...s.csb0, ...s.csb1]) e.wire(n);
    e.ifNot(s.csb1[0]);
    code.const(0);
    e.bits(s.addr1);
    code
      .const(2)
      .op(OP.i32shl)
      .load(base)
      .store(DOUT_BASE + (bank * 2 + 1) * 4)
      .op(OP.end);
    e.ifNot(s.csb0[0]);
    e.bits(s.addr0);
    code.const(2).op(OP.i32shl).set(at);
    e.ifSet(e.wire(s.web0[0]));
    code
      .const(0)
      .get(at)
      .load(base)
      .store(DOUT_BASE + bank * 2 * 4);
    code.op(OP.else); // write the enabled bytes
    s.wmask0.forEach((n, i) => {
      code.const(0);
      e.push(e.wire(n));
      code
        .op(OP.i32sub)
        .const(0xff << (8 * i))
        .op(OP.i32and);
      if (i) code.op(OP.i32or);
    });
    code.set(mask).get(at).get(at).load(base).get(mask).const(-1).op(OP.i32xor, OP.i32and);
    e.bits(s.din0);
    code.get(mask).op(OP.i32and, OP.i32or).store(base).op(OP.end, OP.end);
  });

  const save = (f: Flop) => {
    if (f.q >= 0) e.store(f.q, f.next);
    if (f.qInv >= 0) e.store(f.qInv, e.not(f.next));
  };
  free.forEach(save);
  // Flip-flops that share an enable wire are skipped together when it is off.
  for (const fs of gated.values()) {
    e.ifSet(fs[0].de!);
    fs.forEach(save);
    code.op(OP.end);
  }
  code.get(pins);
  return { name: 'commit', locals: e.locals, code, returns: true };
}

/** Recognise (a0 & !s) | (a1 & s) in either order. */
function asMux(e: Expr): { s: string; a0: Expr; a1: Expr } | undefined {
  if (!Array.isArray(e) || e[0] !== 'or' || e.length !== 3) return undefined;
  const [, x, y] = e as [string, Expr, Expr];
  if (!Array.isArray(x) || !Array.isArray(y) || x[0] !== 'and' || y[0] !== 'and' || x.length !== 3 || y.length !== 3) return undefined;
  const inv = (t: Expr) => (Array.isArray(t) && t[0] === 'not' && typeof t[1] === 'string' ? t[1] : undefined);
  for (const [p, q] of [
    [x, y],
    [y, x],
  ] as const) {
    for (const i of [1, 2]) {
      const s = inv(p[i] as Expr);
      if (!s) continue;
      for (const j of [1, 2]) if (q[j] === s) return { s, a0: p[3 - i] as Expr, a1: q[3 - j] as Expr };
    }
  }
  return undefined;
}
