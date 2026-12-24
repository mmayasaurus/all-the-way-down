// node scripts/play.ts game.c "seconds:keys,seconds:keys" [cols] : play a game on the gates with scripted buttons and save a contact sheet.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { Cartridge, Screen } from '../src/sim/devices.ts';
import { GateSim } from '../src/sim/gatesim.ts';
const [, , file, script = '1:', colsArg] = process.argv,
  out = compile(readFileSync(file, 'utf8'));
const sim = await GateSim.create(JSON.parse(readFileSync(process.env.CHIP ?? 'public/chip/logic.json', 'utf8')) as Chip),
  cart = Cartridge.fromProgram(out.bytes),
  scr = new Screen();
const BITS: Record<string, number> = { L: 1, R: 2, U: 4, D: 8, A: 16, B: 32, S: 64, E: 128 };
const steps = script.split(',').map((s) => {
  const [t, k = ''] = s.split(':');
  return { t: Number(t), keys: [...k].reduce((a, c) => a | (BITS[c] ?? 0), 0) };
});
const cols = Number(colsArg) || Math.min(6, steps.length),
  rows = Math.ceil(steps.length / cols),
  W = cols * 132 - 4,
  H = rows * 132 - 4,
  img = Buffer.alloc(W * H * 3, 60);
let c = 0,
  halted = false,
  sound = 0,
  was = 0;
steps.forEach((s, n) => {
  sim.keyNets.forEach((net, i) => {
    sim.nets[net] = (s.keys >> i) & 1;
  });
  for (const end = c + Math.round(s.t * 245760); c < end && !halted; c++) {
    if (c === 8) sim.nets[sim.rstNet] = 1;
    const p = sim.step();
    scr.step(p & 3, (p >> 2) & 255);
    halted = ((p >> 15) & 1) === 1;
    const a = (p >> 10) & 3;
    if (a !== was) {
      sound++;
      was = a;
    }
    sim.nets[sim.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
  }
  const ox = (n % cols) * 132,
    oy = Math.floor(n / cols) * 132;
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 128; x++) {
      const q = scr.palette[scr.px[y * 128 + x]],
        o = ((oy + y) * W + ox + x) * 3;
      img[o] = (q >> 8) * 17;
      img[o + 1] = ((q >> 4) & 15) * 17;
      img[o + 2] = (q & 15) * 17;
    }
});
writeFileSync('tmp/sheet.ppm', Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`), img]));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', 'tmp/sheet.ppm', '-vf', 'scale=iw*2:ih*2:flags=neighbor', 'tmp/sheet.png']);
process.stdout.write(
  `${out.bytes.length} bytes, ${JSON.stringify(out.used)}, ${(c / 245760).toFixed(1)} s, ${scr.drawn} dots, ${sound} speaker flips${halted ? ', HALTED' : ''}\n`,
);
