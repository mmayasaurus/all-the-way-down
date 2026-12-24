import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { type Chip, SRAM_WORDS, evalExpr } from '../src/sim/chip.ts';
import { Cartridge } from '../src/sim/devices.ts';
import { type Fault, GateSim } from '../src/sim/gatesim.ts';
import { compile } from '../src/lang/index.ts';

const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip,
  program = compile(readFileSync('src/games/dive.c', 'utf8')).bytes;

/** The chip again, simulated in the most plodding way possible: look every gate up in its truth table, one after another. */
class Plodder {
  readonly nets = new Uint8Array(chip.nets.length);
  private readonly ram = new Uint32Array(4 * SRAM_WORDS);
  private readonly order: number[] = [];
  private readonly tables: (Uint8Array | undefined)[][];
  private readonly faults = new Map<string, Uint8Array>();

  constructor(faults: Fault[], ram: Uint32Array) {
    this.ram.set(ram);
    this.nets[1] = 1;
    for (const f of faults) this.faults.set(`${f.cell}:${f.pin}`, f.table);
    this.tables = chip.types.map((t) =>
      t.pins.map(([p, d]) =>
        d === 'o' && p in t.out && !t.ff
          ? this.table(
              t.out[p],
              this.ins(t).map(([n]) => n),
            )
          : undefined,
      ),
    );
    const from = new Int32Array(chip.nets.length).fill(-1),
      done = new Uint8Array(chip.cells.length);
    chip.cells.forEach((c, i) => {
      if (!chip.types[c.t].ff)
        c.p?.forEach((n, k) => {
          if (n >= 0 && this.tables[c.t][k]) from[n] = i;
        });
    });
    const visit = (i: number) => {
      if (i < 0 || done[i]) return;
      done[i] = 1;
      chip.cells[i].p!.forEach((n, k) => {
        if (n >= 0 && chip.types[chip.cells[i].t].pins[k][1] === 'i') visit(from[n]);
      });
      this.order.push(i);
    };
    chip.cells.forEach((c, i) => {
      if (!chip.types[c.t].ff && !chip.types[c.t].sram && this.tables[c.t].some(Boolean)) visit(i);
    });
  }
  private ins(t: Chip['types'][number]) {
    return t.pins.flatMap(([p, d], i) => (d === 'i' && p !== t.ff?.clock ? [[p, i] as const] : []));
  }
  private table(e: Parameters<typeof evalExpr>[0], names: string[]) {
    return Uint8Array.from({ length: 1 << names.length }, (_, r) => evalExpr(e, (n) => (r >> names.indexOf(n)) & 1));
  }
  private word(ns: number[]) {
    return ns.reduce((a, n, i) => (a | (this.nets[n] << i)) >>> 0, 0);
  }

  settle() {
    const { nets } = this;
    for (const ci of this.order) {
      const c = chip.cells[ci],
        t = chip.types[c.t];
      let row = 0;
      this.ins(t).forEach(([, i], k) => {
        if (c.p![i] >= 0) row |= nets[c.p![i]] << k;
      });
      c.p!.forEach((n, i) => {
        const tab = this.faults.get(`${ci}:${i}`) ?? this.tables[c.t][i];
        if (n > 1 && tab && tab[row] !== 2) nets[n] = tab[row];
      });
    }
  }
  edge() {
    const { nets, ram } = this,
      set: [number, number][] = [];
    chip.cells.forEach((c, ci) => {
      const t = chip.types[c.t];
      let bank = 0;
      if (c.sram) {
        bank = chip.cells.slice(0, ci).filter((x) => x.sram).length;
        const s = c.sram,
          at = (ns: number[]) => bank * SRAM_WORDS + this.word(ns),
          put = (ns: number[], v: number) =>
            ns.forEach((n, i) => {
              if (n > 1) set.push([n, (v >>> i) & 1]);
            });
        if (!nets[s.csb1[0]]) put(s.dout1, ram[at(s.addr1)]);
        if (!nets[s.csb0[0]]) {
          const a = at(s.addr0);
          if (nets[s.web0[0]]) put(s.dout0, ram[a]);
          else {
            const v = this.word(s.din0);
            let m = 0;
            s.wmask0.forEach((n, i) => {
              if (nets[n]) m |= 255 << (8 * i);
            });
            ram[a] = ((ram[a] & ~m) | (v & m)) >>> 0;
          }
        }
      } else if (t.ff) {
        const ins = this.ins(t),
          out = (e: string) => {
            const i = t.pins.findIndex(([p]) => t.out[p] === e);
            return i < 0 ? -1 : c.p![i];
          },
          q = out(t.ff.q),
          qn = out(t.ff.qn),
          was = q >= 0 ? nets[q] : nets[qn] ^ 1;
        let row = was << ins.length;
        ins.forEach(([, i], k) => {
          if (c.p![i] >= 0) row |= nets[c.p![i]] << k;
        });
        const hurt = this.faults.get(`${ci}:-1`),
          v = hurt
            ? hurt[row] === 2
              ? was
              : hurt[row]
            : evalExpr(t.ff.next, (n) => (n === t.ff!.q ? was : n === t.ff!.qn ? was ^ 1 : (row >> ins.findIndex(([p]) => p === n)) & 1));
        if (q >= 0) set.push([q, v]);
        if (qn >= 0) set.push([qn, v ^ 1]);
      }
    });
    for (const [n, v] of set) nets[n] = v;
  }
}

let seed = 11;
const dice = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed >>> 8) % n;
};
const logic = chip.cells.flatMap((c, i) => {
  const t = chip.types[c.t];
  return c.p && !t.sram && !t.pad && t.pins.some(([p, d], k) => d === 'o' && p in t.out && c.p![k] >= 0) ? [i] : [];
});

/** Damage a cell at random: any answer for any input, including no answer at all. */
function hurt(): Fault {
  const cell = logic[dice(logic.length)],
    c = chip.cells[cell],
    t = chip.types[c.t],
    ins = t.pins.filter(([p, d]) => d === 'i' && p !== t.ff?.clock).length;
  const outs = t.pins.flatMap(([p, d], i) => (d === 'o' && p in t.out && c.p![i] >= 0 ? [i] : []));
  return { cell, pin: t.ff ? -1 : outs[dice(outs.length)], table: Uint8Array.from({ length: 1 << (ins + (t.ff ? 1 : 0)) }, () => dice(3)) };
}

it('the compiled chip does what its gates say, whole or damaged', async () => {
  const fast = await GateSim.create(chip),
    clk = fast.clockNets;
  for (let round = 0; round < 14; round++) {
    const faults = round ? Array.from({ length: 1 + dice(4) }, hurt).filter((f, i, a) => a.findIndex((g) => g.cell === f.cell) === i) : [];
    await fast.rebuild(faults);
    fast.nets.fill(0);
    fast.nets[1] = 1;
    new Uint8Array(fast.memory.buffer, 4 * SRAM_WORDS * 4, 64).fill(0);
    for (let i = 0; i < fast.ram32.length; i++) fast.ram32[i] = Math.imul(i + 1, 0x9e3779b1);
    const slow = new Plodder(faults, fast.ram32),
      cart = Cartridge.fromProgram(program);
    for (let c = 0; c < 260; c++) {
      if (c === 8) fast.nets[fast.rstNet] = slow.nets[fast.rstNet] = 1;
      // Start in the middle of things: scramble every flip-flop once.
      if (c === 60) for (const n of fast.stateNets) if (!clk.has(n)) fast.nets[n] = slow.nets[n] = dice(2);
      const p = fast.step();
      slow.settle();
      slow.edge();
      fast.nets[fast.misoNet] = slow.nets[fast.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
      if (c % 5) continue; // leave the fast version alone most of the time
      fast.settle();
      slow.settle();
      const odd = fast.nets.findIndex((v, i) => !clk.has(i) && v !== slow.nets[i]);
      if (odd >= 0)
        throw new Error(
          `round ${round}, tick ${c}: ${chip.nets[odd]} should be ${slow.nets[odd]}, with ${faults.map((f) => `${chip.cells[f.cell].n}:${f.pin}`).join(' ') || 'no damage'}`,
        );
    }
  }
  expect(fast.gateCount).toBeGreaterThan(8000);
}, 60000);
