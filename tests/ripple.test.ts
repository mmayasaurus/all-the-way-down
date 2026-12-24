import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Chip } from '../src/sim/chip.ts';
import { Cartridge } from '../src/sim/devices.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Ripple, TICK } from '../src/sim/ripple.ts';
import { compile } from '../src/lang/index.ts';

const dir = process.env.CHIP_DIR ?? 'public/chip',
  chip = JSON.parse(readFileSync(`${dir}/logic.json`, 'utf8')) as Chip;

it('slow motion ends up exactly where the fast simulator does, tick after tick', async () => {
  const sim = await GateSim.create(chip),
    rip = new Ripple(sim, new Uint8Array(readFileSync(`${dir}/delay.bin`)));
  const cart = Cartridge.fromProgram(compile(readFileSync('src/games/hello.c', 'utf8')).bytes);
  let clocks = 0;
  const tick = () => {
    if (clocks === 8) sim.nets[sim.rstNet] = 1;
    const p = sim.step();
    sim.nets[sim.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
    clocks++;
  };
  let events = 0,
    latest = 0,
    ticks = 0;
  for (const skip of [0, 5000, 60000, 60000, 60000]) {
    for (let i = 0; i < skip; i++) tick();
    for (let i = 0; i < 300; i++) {
      const c = rip.play(tick);
      events += c.length;
      ticks++;
      for (let k = 1; k < c.length; k++) if (c[k].at < c[k - 1].at) throw new Error('out of order');
      latest = Math.max(latest, c[c.length - 1].at);
      expect(rip.disagreements().map((n) => chip.nets[n])).toEqual([]);
    }
  }
  expect(latest).toBeLessThan(TICK);
  process.stdout.write(
    `${ticks} ticks, ${(events / ticks).toFixed(0)} changes per tick, the last one ${(latest / 100).toFixed(1)} ns in\n`,
  );
});
