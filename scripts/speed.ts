// How fast do the gates run once the engine has warmed up?
import { readFileSync } from 'node:fs';
import type { Chip } from '../src/sim/chip.ts';
import { Cartridge } from '../src/sim/devices.ts';
import { CHUNK, GateSim } from '../src/sim/gatesim.ts';
const chip = JSON.parse(readFileSync(process.env.CHIP ?? 'public/chip/logic.json', 'utf8')) as Chip;
CHUNK.size = Number(process.argv[2] ?? CHUNK.size);
const sim = await GateSim.create(chip);
// addi x1,x1,1 ; add x2,x2,x1 ; xor x3,x3,x2 ; sw x3,1024(x0) ; lw x4,1024(x0) ; slli x5,x4,3 ; j -24
const prog = new Uint32Array([0x00108093, 0x00110133, 0x0021c1b3, 0x40302023, 0x40002203, 0x00321293, 0xfe9ff06f]);
const cart = Cartridge.fromProgram(new Uint8Array(prog.buffer));
for (let c = 0; c < 1000; c++) {
  if (c === 8) sim.nets[sim.rstNet] = 1;
  const p = sim.step();
  sim.nets[sim.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
}
for (let r = 0; r < 8; r++) {
  const t = performance.now();
  let n = 0;
  while (performance.now() - t < 500) {
    for (let i = 0; i < 500; i++) sim.step();
    n += 500;
  }
  process.stdout.write(`${(n / (performance.now() - t)).toFixed(0)} kHz  `);
}
process.stdout.write('\n');
