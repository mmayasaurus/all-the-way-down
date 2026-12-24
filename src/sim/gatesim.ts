import { type Cell, type Chip, type Expr, SRAM_WORDS } from './chip.ts';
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
 * Inside the generated code only bit 0 of a value means anything, so "not" is a flip of all bits and
 * inversions can be carried along for free until something forces them out.
 */

const RAM_BASE = 0;                       // 4 banks x 2 KB
const DOUT_BASE = 4 * SRAM_WORDS * 4;     // two latched output words per bank
const NET_BASE = DOUT_BASE + 64;          // one byte per wire

/** A replacement truth table for a cell somebody has damaged. */
export interface Fault {
  cell: number;
  /** which output pin; -1 = what a flip-flop captures, whose table has the old value as an extra last input */
  pin: number;
  /** output for each input combination, index bit i = i-th input pin; 2 = keeps its previous value */
  table: Uint8Array;
}

export interface PinState {
  lcdOp: number; lcdD: number; audio: number; csN: number; sck: number; mosi: number; halted: number;
}

type Val = { local: number; inv: boolean } | { k: 0 | 1 };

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

  private constructor(chip: Chip) {
    this.chip = chip;
    const bytes = NET_BASE + chip.nets.length;
    this.memory = new WebAssembly.Memory({ initial: Math.ceil(bytes / 65536) });
    this.nets = new Uint8Array(this.memory.buffer, NET_BASE, chip.nets.length);
    this.ram = new Uint8Array(this.memory.buffer, RAM_BASE, 4 * SRAM_WORDS * 4);
    this.ram32 = new Uint32Array(this.memory.buffer, RAM_BASE, 4 * SRAM_WORDS);
    this.nets[1] = 1;
    this.dout32 = new Uint32Array(this.memory.buffer, DOUT_BASE, 8);
    chip.cells.filter((c) => c.sram).forEach((c, bank) => [c.sram!.dout0, c.sram!.dout1].forEach((port, k) => port.forEach((n, i) => { if (n > 1) this.packed.set(n, (bank * 2 + k) << 5 | i); })));
    this.keyNets = chip.ports.key.nets;
    this.rstNet = chip.ports.rst_n.nets[0];
    this.misoNet = chip.ports.cart_miso.nets[0];
    for (const c of chip.cells) {
      const ty = chip.types[c.t];
      if (!ty.ff || !c.p) continue;
      ty.pins.forEach(([, d], i) => { if (d === 'o' && c.p![i] >= 0) this.stateNets.push(c.p![i]); });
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
    const bin = generate(this.chip, faults, tap);
    const { instance } = await WebAssembly.instantiate(bin, { env: { m: this.memory } });
    this.stepFn = instance.exports.step as () => number;
    this.settleFn = instance.exports.settle as () => void;
  }

  /** One clock tick. Returns the output pins as they were just before the edge, packed like the RTL trace. */
  step(): number { return this.stepFn(); }
  /** Let every wire reach its final value for the current state, without a clock edge. */
  settle(): void { this.settleFn(); }

  /** One wire's value, without settling the rest of the chip. */
  peek(net: number): number { const d = this.packed.get(net); return d === undefined ? this.nets[net] : this.dout32[d >> 5] >>> (d & 31) & 1; }

  /** Everything there is to know about the machine right now, as one block of bytes. */
  save(): Uint8Array { return new Uint8Array(this.memory.buffer).slice(0, NET_BASE + this.nets.length); }
  restore(b: Uint8Array): void { new Uint8Array(this.memory.buffer).set(b); }

  /** The eight words the memories are currently presenting (two ports x four banks). */
  get douts(): Uint32Array { return this.dout32; }
}

/** Order combinational cells so that each comes after everything it reads. */
function levelize(chip: Chip): { order: number[]; flops: number[]; srams: number[] } {
  const driver = new Int32Array(chip.nets.length).fill(-1);
  const flops: number[] = [], srams: number[] = [], comb: number[] = [];
  chip.cells.forEach((c, i) => {
    const ty = chip.types[c.t];
    if (ty.sram) { srams.push(i); return; }
    if (ty.ff) { flops.push(i); return; }
    if (!ty.pins.some(([, d]) => d === 'o')) return;      // diodes, wells, filler
    comb.push(i);
    ty.pins.forEach(([, d], pi) => { if (d === 'o' && c.p![pi] >= 0) driver[c.p![pi]] = i; });
  });
  const state = new Uint8Array(chip.cells.length), order: number[] = [];
  const visit = (root: number) => {
    const stack: [number, number][] = [[root, 0]];
    state[root] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1], c = chip.cells[top[0]], pins = chip.types[c.t].pins;
      let pushed = false;
      while (top[1] < pins.length) {
        const pi = top[1]++;
        if (pins[pi][1] !== 'i' || c.p![pi] < 0) continue;
        const d = driver[c.p![pi]];
        if (d < 0 || state[d] === 2) continue;
        if (state[d] === 1) throw new Error(`combinational loop through ${chip.cells[d].n}`);
        state[d] = 1; stack.push([d, 0]); pushed = true; break;
      }
      if (!pushed && top[1] >= pins.length) { state[top[0]] = 2; order.push(top[0]); stack.pop(); }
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
      if (clk.has(i) && !clk.has(o)) { clk.add(o); grew = true; }
    }
  }
  return clk;
}

function isBuffer(chip: Chip, c: Cell): boolean {
  const ty = chip.types[c.t], outs = Object.values(ty.out);
  return !ty.ff && !ty.sram && outs.length === 1 && typeof outs[0] === 'string';
}
function bufferPins(chip: Chip, c: Cell): [number, number] {
  const ty = chip.types[c.t];
  return [c.p![ty.pins.findIndex(([, d]) => d === 'i')], c.p![ty.pins.findIndex(([, d]) => d === 'o')]];
}

interface Gen {
  chip: Chip; order: number[]; flops: number[]; srams: number[]; clk: Set<number>; faults: Map<string, Fault>;
  /** wires that more than one generated function needs, so they must go through memory */
  shared: Uint8Array; chunks: number[][];
}

/**
 * One giant function would be simplest, and Chrome loves it, but Safari's optimiser gives up on
 * functions that size. So the logic is dealt out in slices of `CHUNK` cells.
 */
export const CHUNK = { size: 150 };

function generate(chip: Chip, faults: Fault[], tap: number): Uint8Array<ArrayBuffer> {
  const { order, flops, srams } = levelize(chip);
  const clk = clockTree(chip);
  for (const f of flops) {
    const ty = chip.types[chip.cells[f].t], ci = ty.pins.findIndex(([p]) => p === ty.ff!.clock);
    if (!clk.has(chip.cells[f].p![ci])) throw new Error(`${chip.cells[f].n} is not on the main clock`);
  }
  const chunks: number[][] = [];
  for (let i = 0; i < order.length; i += CHUNK.size) chunks.push(order.slice(i, i + CHUNK.size));

  // A buffer costs nothing in the fast version: its output is just another name for its input. Find
  // out which wires are needed outside the slice that computes them.
  const damaged = new Set(faults.map((f) => f.cell));
  const madeIn = new Int32Array(chip.nets.length).fill(-1), shared = new Uint8Array(chip.nets.length);
  chunks.forEach((ch, k) => ch.forEach((ci) => {
    const c = chip.cells[ci], pins = chip.types[c.t].pins;
    pins.forEach(([, d], pi) => { if (d === 'i' && c.p![pi] >= 0 && madeIn[c.p![pi]] >= 0 && madeIn[c.p![pi]] !== k) shared[c.p![pi]] = 1; });
    pins.forEach(([, d], pi) => { if (d === 'o' && c.p![pi] >= 0) madeIn[c.p![pi]] = k; });
  }));
  for (const fi of flops) { const c = chip.cells[fi]; chip.types[c.t].pins.forEach(([, d], pi) => { if (d === 'i' && c.p![pi] >= 0) shared[c.p![pi]] = 1; }); }
  for (const si of srams) { const s = chip.cells[si].sram!; for (const n of [...s.csb0, ...s.web0, ...s.wmask0, ...s.addr0, ...s.din0, ...s.csb1, ...s.addr1]) shared[n] = 1; }
  for (const pt of Object.values(chip.ports)) for (const n of pt.nets) shared[n] = 1;
  if (tap > 1) shared[tap] = 1;
  for (const ci of damaged) for (const n of chip.cells[ci].p ?? []) if (n >= 0) shared[n] = 1;

  const g: Gen = { chip, order, flops, srams, clk, faults: new Map(faults.map((f) => [`${f.cell}:${f.pin}`, f])), shared, chunks };
  const funcs: Func[] = [];
  chunks.forEach((ch, k) => funcs.push(emitLogic(g, ch, `f${k}`, false)));
  funcs.push(emitCommit(g));
  chunks.forEach((ch, k) => funcs.push(emitLogic(g, ch, `s${k}`, true)));
  const n = chunks.length, step = new Code(), settle = new Code();
  for (let k = 0; k <= n; k++) step.op(OP.call).u(k);
  for (let k = 0; k < n; k++) settle.op(OP.call).u(n + 1 + k);
  for (const net of clk) settle.const(0).const(1).store8(NET_BASE + net);
  funcs.push({ name: 'step', locals: 0, code: step, returns: true }, { name: 'settle', locals: 0, code: settle, returns: false });
  return assemble(funcs);
}

/** Emits logic into one function, remembering which wires are already sitting in local variables. */
class Emitter {
  readonly code = new Code();
  locals = 0;
  private readonly val: (Val | undefined)[];
  private readonly douts = new Map<number, readonly [word: number, bit: number]>();
  private readonly words = new Map<number, number>();

  constructor(g: Gen) {
    this.val = new Array(g.chip.nets.length);
    this.val[0] = { k: 0 }; this.val[1] = { k: 1 };
    g.srams.forEach((ci, bank) => {
      const s = g.chip.cells[ci].sram!;
      s.dout0.forEach((n, i) => { if (n > 1) this.douts.set(n, [bank * 2, i]); });
      s.dout1.forEach((n, i) => { if (n > 1) this.douts.set(n, [bank * 2 + 1, i]); });
    });
  }
  tmp() { return this.locals++; }
  define(net: number, v: Val) { this.val[net] = v; }

  /** A wire's value. Memory outputs live in packed words; everything else that is not local is a byte. */
  wire(net: number): Val {
    if (net < 0) return { k: 0 };
    let v = this.val[net];
    if (v) return v;
    const l = this.tmp(), at = this.douts.get(net);
    if (at) {
      let w = this.words.get(at[0]);
      if (w === undefined) { w = this.tmp(); this.words.set(at[0], w); this.code.const(0).load(DOUT_BASE + at[0] * 4).set(w); }
      this.code.get(w).const(at[1]).op(OP.i32shru).set(l);
    } else this.code.const(0).load8(NET_BASE + net).set(l);
    v = this.val[net] = { local: l, inv: false };
    return v;
  }
  /** Push `v` with its true polarity (only bit 0 is meaningful). */
  push(v: Val) {
    if ('k' in v) { this.code.const(v.k); return; }
    this.code.get(v.local); if (v.inv) this.code.const(-1).op(OP.i32xor);
  }
  store(net: number, v: Val) { this.code.const(0); this.push(v); this.code.const(1).op(OP.i32and).store8(NET_BASE + net); }
  not(v: Val): Val { return 'k' in v ? { k: (v.k ^ 1) as 0 | 1 } : { local: v.local, inv: !v.inv }; }
  private keep(inv: boolean): Val { const l = this.tmp(); this.code.set(l); return { local: l, inv }; }

  andOr(args: Val[], isAnd: boolean): Val {
    const live: { local: number; inv: boolean }[] = [];
    for (const a of args) {
      if ('k' in a) { if ((a.k === 1) === isAnd) continue; return a; }
      live.push(a);
    }
    if (!live.length) return { k: isAnd ? 1 : 0 };
    if (live.length === 1) return live[0];
    // De Morgan: if most inputs are inverted, compute the opposite gate and invert the answer instead.
    const flip = live.filter((v) => v.inv).length * 2 > live.length;
    live.sort((a, b) => Number(a.inv !== flip) - Number(b.inv !== flip));
    live.forEach((v, i) => {
      this.push({ local: v.local, inv: v.inv !== flip });
      if (i) this.code.op(isAnd !== flip ? OP.i32and : OP.i32or);
    });
    return this.keep(flip);
  }
  xor(args: Val[]): Val {
    let inv = false, n = 0;
    for (const a of args) {
      if ('k' in a) { inv = inv !== (a.k === 1); continue; }
      inv = inv !== a.inv; this.code.get(a.local); if (n++) this.code.op(OP.i32xor);
    }
    return n ? this.keep(inv) : { k: inv ? 1 : 0 };
  }
  mux(s: Val, a0: Val, a1: Val): Val {
    if ('k' in s) return s.k ? a1 : a0;
    if ('k' in a0 || 'k' in a1) return this.andOr([this.andOr([this.not(s), a0], true), this.andOr([s, a1], true)], false);
    if (s.inv) return this.mux(this.not(s), a1, a0);
    // ((a0 ^ a1) & s) ^ a0, folding inversions
    this.code.get(a0.local).get(a1.local).op(OP.i32xor);
    if (a0.inv !== a1.inv) this.code.const(-1).op(OP.i32xor);
    this.code.get(s.local).op(OP.i32and).get(a0.local).op(OP.i32xor);
    return this.keep(a0.inv);
  }
  formula(e: Expr, pin: (p: string) => Val): Val {
    if (typeof e === 'string') return pin(e);
    if (typeof e === 'number') return { k: e };
    if (e[0] === 'not') return this.not(this.formula(e[1] as Expr, pin));
    const m = asMux(e);
    if (m) return this.mux(pin(m.s), this.formula(m.a0, pin), this.formula(m.a1, pin));
    const args = (e.slice(1) as Expr[]).map((x) => this.formula(x, pin));
    return e[0] === 'xor' ? this.xor(args) : this.andOr(args, e[0] === 'and');
  }
  /** Sum of products over a damaged cell's truth table, including rows where the wire is left floating. */
  table(f: Fault, ins: Val[], net: number): Val {
    const l = this.tmp(), old: Val = { local: l, inv: false };
    this.code.const(0).load8(NET_BASE + net).set(l);
    const terms: Val[] = [];
    f.table.forEach((out, row) => {
      if (out === 0) return;
      const lits = ins.map((v, i) => ((row >> i) & 1 ? v : this.not(v)));
      if (out === 2) lits.push(old);
      terms.push(this.andOr(lits, true));
    });
    return this.andOr(terms, false);
  }
  /** Pack wires into one integer, first wire in bit 0. */
  bits(nets: number[]) {
    nets.forEach((n, i) => { this.push(this.wire(n)); this.code.const(1).op(OP.i32and); if (i) this.code.const(i).op(OP.i32shl, OP.i32or); });
  }
  ifNot(net: number) { this.push(this.wire(net)); this.code.const(1).op(OP.i32and, OP.i32eqz, OP.if, 0x40); }
  ifSet(v: Val) { this.push(v); this.code.const(1).op(OP.i32and, OP.if, 0x40); }
}

const pinNet = (chip: Chip, c: Cell, name: string) => c.p![chip.types[c.t].pins.findIndex(([p]) => p === name)];

function emitLogic(g: Gen, cells: number[], name: string, full: boolean): Func {
  const { chip } = g, e = new Emitter(g);
  for (const ci of cells) {
    const c = chip.cells[ci], ty = chip.types[c.t];
    if (isBuffer(chip, c) && g.clk.has(bufferPins(chip, c)[0])) continue;
    ty.pins.forEach(([p, d], pi) => {
      if (d !== 'o' || c.p![pi] < 0 || !(p in ty.out)) return;
      const net = c.p![pi], fault = g.faults.get(`${ci}:${pi}`);
      const v = fault
        ? e.table(fault, ty.pins.flatMap(([, dd], i) => (dd === 'i' ? [e.wire(c.p![i])] : [])), net)
        : e.formula(ty.out[p], (n) => e.wire(pinNet(chip, c, n)));
      e.define(net, v);
      if (full || fault || g.shared[net]) e.store(net, v);
    });
  }
  if (full && name === 's0') {
    // Memory outputs are kept packed; spread them out so the drawing code can see them.
    for (const ci of g.srams) { const s = chip.cells[ci].sram!; for (const n of [...s.dout0, ...s.dout1]) if (n > 1) e.store(n, e.wire(n)); }
  }
  return { name, locals: e.locals, code: e.code, returns: false };
}

/** The clock edge: every flip-flop and memory captures at once. Returns the output pins. */
function emitCommit(g: Gen): Func {
  const { chip } = g, e = new Emitter(g), { code } = e;
  type Flop = { q: number; qInv: number; next: Val; de?: Val };
  const free: Flop[] = [], gated = new Map<string, Flop[]>();
  // Work out every next value first, then commit, so that they all see the same instant.
  for (const fi of g.flops) {
    const c = chip.cells[fi], ty = chip.types[c.t], ff = ty.ff!;
    const outs = ty.pins.flatMap(([p, d], i) => (d === 'o' && c.p![i] >= 0 ? [[p, c.p![i]] as const] : []));
    const q = outs.find(([p]) => ty.out[p] === ff.q)?.[1] ?? -1;
    const qInv = outs.find(([p]) => ty.out[p] !== ff.q)?.[1] ?? -1;
    const fault = g.faults.get(`${fi}:-1`), was = (): Val => (q >= 0 ? e.wire(q) : e.not(e.wire(qInv)));
    if (fault) {
      const ins = ty.pins.flatMap(([p, d], i) => (d === 'i' && p !== ff.clock ? [e.wire(c.p![i])] : []));
      free.push({ q, qInv, next: e.table(fault, [...ins, was()], q >= 0 ? q : qInv) }); continue;
    }
    const m = asMux(ff.next);
    if (m && m.a0 === ff.q && typeof m.a1 === 'string') {
      const de = e.wire(pinNet(chip, c, m.s)), key = JSON.stringify(de);
      const f = { q, qInv, next: e.wire(pinNet(chip, c, m.a1)), de };
      (gated.get(key) ?? gated.set(key, []).get(key)!).push(f);
    } else {
      free.push({ q, qInv, next: e.formula(ff.next, (p) => (p === ff.q ? was() : p === ff.qn ? e.not(was()) : e.wire(pinNet(chip, c, p)))) });
    }
  }
  const pt = chip.ports, pins = e.tmp();
  e.bits([...pt.lcd_op.nets, ...pt.lcd_d.nets, ...pt.audio.nets, ...pt.cart_cs_n.nets, ...pt.cart_sck.nets, ...pt.cart_mosi.nets, ...pt.halted.nets]);
  code.set(pins);

  const at = e.tmp(), mask = e.tmp();
  g.srams.forEach((ci, bank) => {
    const s = chip.cells[ci].sram!, base = RAM_BASE + bank * SRAM_WORDS * 4;
    // make sure everything used inside the branches is loaded before them
    for (const n of [...s.addr0, ...s.din0, ...s.wmask0, ...s.web0, ...s.addr1, ...s.csb0, ...s.csb1]) e.wire(n);
    e.ifNot(s.csb1[0]);
    code.const(0); e.bits(s.addr1); code.const(2).op(OP.i32shl).load(base).store(DOUT_BASE + (bank * 2 + 1) * 4).op(OP.end);
    e.ifNot(s.csb0[0]);
    e.bits(s.addr0); code.const(2).op(OP.i32shl).set(at);
    e.ifSet(e.wire(s.web0[0]));
    code.const(0).get(at).load(base).store(DOUT_BASE + bank * 2 * 4);
    code.op(OP.else); // write the enabled bytes
    s.wmask0.forEach((n, i) => { code.const(0); e.push(e.wire(n)); code.const(1).op(OP.i32and, OP.i32sub).const(0xff << (8 * i)).op(OP.i32and); if (i) code.op(OP.i32or); });
    code.set(mask).get(at).get(at).load(base).get(mask).const(-1).op(OP.i32xor, OP.i32and);
    e.bits(s.din0); code.get(mask).op(OP.i32and, OP.i32or).store(base).op(OP.end, OP.end);
  });

  const save = (f: Flop) => { if (f.q >= 0) e.store(f.q, f.next); if (f.qInv >= 0) e.store(f.qInv, e.not(f.next)); };
  free.forEach(save);
  // Flip-flops that share an enable wire are skipped together when it is off.
  for (const fs of gated.values()) { e.ifSet(fs[0].de!); fs.forEach(save); code.op(OP.end); }
  code.get(pins);
  return { name: 'commit', locals: e.locals, code, returns: true };
}

/** Recognise (a0 & !s) | (a1 & s) in either order. */
function asMux(e: Expr): { s: string; a0: Expr; a1: Expr } | undefined {
  if (!Array.isArray(e) || e[0] !== 'or' || e.length !== 3) return undefined;
  const [, x, y] = e as [string, Expr, Expr];
  if (!Array.isArray(x) || !Array.isArray(y) || x[0] !== 'and' || y[0] !== 'and' || x.length !== 3 || y.length !== 3) return undefined;
  const inv = (t: Expr) => (Array.isArray(t) && t[0] === 'not' && typeof t[1] === 'string' ? t[1] : undefined);
  for (const [p, q] of [[x, y], [y, x]] as const) {
    for (const i of [1, 2]) {
      const s = inv(p[i] as Expr);
      if (!s) continue;
      for (const j of [1, 2]) if (q[j] === s) return { s, a0: p[3 - i] as Expr, a1: q[3 - j] as Expr };
    }
  }
  return undefined;
}
