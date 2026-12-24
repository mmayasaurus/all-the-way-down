// node scripts/run.ts program.c [cycles] [--asm] : compile, run on the gates, show the screen.
import { readFileSync, writeFileSync } from 'node:fs';
import { compile } from '../src/lang/index.ts';
import { disasm } from '../src/lang/disasm.ts';
import type { Chip } from '../src/sim/chip.ts';
import { Cartridge, Screen } from '../src/sim/devices.ts';
import { GateSim } from '../src/sim/gatesim.ts';
const src = readFileSync(process.argv[2], 'utf8'),
  out = compile(src);
process.stdout.write(`${JSON.stringify(out.used)}\n`);
if (process.argv.includes('--asm'))
  for (let i = out.codeStart / 4; i < out.words.length; i++) {
    const l = out.lines[i],
      fn = [...out.fnStart].find(([, a]) => a === i * 4);
    if (fn) process.stdout.write(`\n${fn[0]}:\n`);
    process.stdout.write(`${(i * 4).toString(16).padStart(5)}  ${disasm(out.words[i], i * 4).padEnd(28)} ${l.lib ? 'lib' : ''}${l.line}\n`);
  }
const sim = await GateSim.create(JSON.parse(readFileSync(process.env.CHIP ?? 'public/chip/logic.json', 'utf8')) as Chip),
  cart = Cartridge.fromProgram(out.bytes),
  scr = new Screen();
const max = Number(process.argv[3]) || 1000000;
let c = 0;
for (; c < max; c++) {
  if (c === 8) sim.nets[sim.rstNet] = 1;
  const p = sim.step();
  scr.step(p & 3, (p >> 2) & 255);
  if ((p >> 15) & 1) break;
  sim.nets[sim.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
}
process.stdout.write(`${c} clocks, ${scr.drawn} pixels\n`);
const ppm = Buffer.alloc(128 * 128 * 3);
scr.px.forEach((v, i) => {
  const q = scr.palette[v];
  ppm[i * 3] = (q >> 8) * 17;
  ppm[i * 3 + 1] = ((q >> 4) & 15) * 17;
  ppm[i * 3 + 2] = (q & 15) * 17;
});
writeFileSync('tmp/screen.ppm', Buffer.concat([Buffer.from('P6 128 128 255\n'), ppm]));
