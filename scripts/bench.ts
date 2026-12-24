import { readFileSync, readdirSync } from 'node:fs';
import type { Chip } from '../src/sim/chip.ts';
import { Cartridge } from '../src/sim/devices.ts';
import { GateSim } from '../src/sim/gatesim.ts';

const chip = JSON.parse(readFileSync(process.env.CHIP ?? 'public/chip/logic.json', 'utf8')) as Chip;
const t0 = performance.now();
const probe = await GateSim.create(chip);
process.stdout.write(`compiled ${probe.gateCount} cells in ${(performance.now() - t0).toFixed(0)} ms\n`);
let pass = 0;
const bad: string[] = [];
let cycles = 0,
  ms = 0;
for (const f of readdirSync('hw/isa/bin')) {
  const sim = await GateSim.create(chip);
  const cart = Cartridge.fromProgram(new Uint8Array(readFileSync(`hw/isa/bin/${f}`)));
  const t = performance.now();
  let c = 0;
  for (; c < 400000; c++) {
    if (c === 8) sim.nets[sim.rstNet] = 1;
    const p = sim.step();
    if ((p >> 15) & 1) break;
    sim.nets[sim.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
  }
  ms += performance.now() - t;
  cycles += c;
  const x3 = [...Array(32).keys()].reduce((a, i) => a + sim.nets[chip.nets.indexOf(`u_core.u_regs.x3[${i}]`)] * 2 ** i, 0);
  if (x3 === 1) pass++;
  else bad.push(`${f}: gp=${x3} after ${c}`);
}
process.stdout.write(
  `gates: ${pass} official tests passed, failed: ${bad.join('; ') || 'none'}\n${cycles} clocks, ${(cycles / ms).toFixed(1)} kHz\n`,
);
