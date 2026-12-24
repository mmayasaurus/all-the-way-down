// The gates in public/chip/logic.json came back out of the finished layout. These tests ask whether they
// are still the processor in hw/rtl. The traces were recorded from the Verilog with Verilator.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from 'vitest';
import { type Chip } from '../src/sim/chip.ts';
import { Cartridge } from '../src/sim/devices.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import traces from './source-traces.json';

const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip;

function* pins(sim: GateSim, program: Uint8Array, keys: number[][], clocks: number): Generator<number> {
  const cart = Cartridge.fromProgram(program);
  for (let c = 0, k = 0; c < clocks; c++) {
    if (c === 8) sim.nets[sim.rstNet] = 1;
    while (k < keys.length && keys[k][0] <= c) {
      const v = keys[k++][1];
      sim.keyNets.forEach((n, i) => {
        sim.nets[n] = (v >> i) & 1;
      });
    }
    // All 17 outputs. A tick returns 16 of them; the last is the light that blinks once a second.
    sim.settle();
    const heart = sim.nets[chip.ports.heart.nets[0]],
      p = sim.step();
    yield p | (heart << 16);
    sim.nets[sim.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
  }
}
function fingerprint(sim: GateSim, program: Uint8Array, keys: number[][], step: number, parts: number): string[] {
  const out: string[] = [],
    buf = new Uint8Array(step * 3);
  let c = 0;
  for (const p of pins(sim, program, keys, step * parts)) {
    const at = (c % step) * 3;
    buf[at] = p;
    buf[at + 1] = p >> 8;
    buf[at + 2] = p >> 16;
    if (++c % step === 0)
      out.push(
        createHash('sha256')
          .update(buf.subarray(c === step ? 24 : 0))
          .digest('hex')
          .slice(0, 16),
      );
  }
  return out;
}

test.each(traces.games)(
  'the layout plays $game exactly as the source does, pin for pin',
  async (g) => {
    const got = fingerprint(await GateSim.create(chip), Buffer.from(g.program, 'base64'), g.keys, traces.step, g.hashes.length);
    expect(got).toEqual(g.hashes);
  },
  60_000,
);

const isa = readdirSync('hw/isa/bin').filter((f) => f.endsWith('.bin'));
test.each(isa)(
  'official RISC-V test %s',
  async (f) => {
    const sim = await GateSim.create(chip);
    let program = new Uint8Array(readFileSync(`hw/isa/bin/${f}`)),
      halted = false;
    if (program.length & 3) {
      const p = new Uint8Array((program.length + 3) & ~3);
      p.set(program);
      program = p;
    }
    for (const p of pins(sim, program, [], 2_000_000))
      if ((p >> 15) & 1) {
        halted = true;
        break;
      }
    expect(halted).toBe(true);
    sim.settle();
    // the test suite leaves 1 in register x3 when everything passed
    const x3 = Array.from({ length: 32 }, (_, i) => sim.nets[chip.nets.indexOf(`u_core.u_regs.x3[${i}]`)]);
    expect(x3.reduce((v, b, i) => v + b * 2 ** i, 0)).toBe(1);
  },
  60_000,
);

test('it does not matter what the flip-flops and memory hold when the power comes on', async () => {
  const g = traces.games[0],
    program = Buffer.from(g.program, 'base64');
  for (let seed = 1; seed <= 6; seed++) {
    const sim = await GateSim.create(chip);
    let s = seed;
    const bit = () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s >>> 9) & 1;
    };
    for (const n of sim.stateNets) sim.nets[n] = bit();
    for (let i = 0; i < sim.ram.length; i++)
      sim.ram[i] = bit() | (bit() << 1) | (bit() << 2) | (bit() << 3) | (bit() << 4) | (bit() << 5) | (bit() << 6) | (bit() << 7);
    expect(fingerprint(sim, program, g.keys, traces.step, 5), `seed ${seed}`).toEqual(g.hashes.slice(0, 5));
  }
}, 60_000);
