import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Chip } from '../src/sim/chip.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Machine } from '../src/sim/machine.ts';
import { compile } from '../src/lang/index.ts';

const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip,
  program = compile(readFileSync('src/games/dive.c', 'utf8')).bytes;

it('two copies of a console stay alike until somebody presses a button on one', async () => {
  let seed = 5;
  const one = new Machine(await GateSim.create(chip)),
    two = new Machine(await GateSim.create(chip));
  one.boot(program, () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0));
  for (let i = 0; i < 400000; i++) one.tick();
  two.copy(one);
  const apart = () => {
    one.sim.settle();
    two.sim.settle();
    let n = 0;
    one.sim.nets.forEach((v, i) => {
      if (v !== two.sim.nets[i]) n++;
    });
    one.sim.ram.forEach((v, i) => {
      if (v !== two.sim.ram[i]) n++;
    });
    return n;
  };
  for (let i = 0; i < 20000; i++) {
    one.tick();
    two.tick();
    if (i % 500 === 0) expect(apart()).toBe(0);
  }

  one.press(16);
  const first = apart();
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(6); // the wire from the button
  for (let i = 0; i < 2; i++) {
    one.tick();
    two.tick();
  }
  const caught = apart();
  expect(caught).toBeGreaterThan(first);
  expect(caught).toBeLessThan(30); // two flip-flops have seen it
  for (let i = 0; i < 40000; i++) {
    one.tick();
    two.tick();
  }
  expect(apart()).toBeGreaterThan(400); // and then the program did
  expect(one.screen.px).not.toEqual(two.screen.px);
}, 30000);

it('never shows a turtle that is half rubbed out', async () => {
  let seed = 9;
  const m = new Machine(await GateSim.create(chip));
  m.boot(program, () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0));
  for (let i = 0; i < 400000; i++) m.tick();
  const green = (px: Uint8Array) => px.reduce((n, v) => n + Number(v === 3), 0);
  let live = 0;
  for (let f = 0; f < 200; f++) {
    for (let i = 0; i < 3701; i++) m.tick();
    const n = green(m.picture);
    expect(n === 0 || n === 72, `${n} green dots`).toBe(true);
    if (green(m.screen.px) !== n) live++;
  }
  expect(live).toBeGreaterThan(10); // or the test would prove nothing
}, 30000);

it('a copy shows the same picture, whenever it is made', async () => {
  let seed = 7;
  const one = new Machine(await GateSim.create(chip)),
    two = new Machine(await GateSim.create(chip));
  one.boot(program, () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0));
  for (let i = 0; i < 400000; i++) one.tick();
  let unfinished = 0;
  for (let k = 0; k < 60; k++) {
    for (let i = 0; i < 1777; i++) one.tick();
    two.copy(one);
    expect(two.picture).toEqual(one.picture);
    if (one.picture.some((v, i) => v !== one.screen.px[i])) unfinished++;
    for (let i = 0; i < 300; i++) {
      one.tick();
      two.tick();
    }
    expect(two.picture).toEqual(one.picture);
  }
  expect(unfinished).toBeGreaterThan(3); // or the test would prove nothing
}, 30000);
