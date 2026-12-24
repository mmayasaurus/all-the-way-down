import { expect, test } from 'vitest';
import { Sharpness } from '../src/app/sharpness.ts';

/** Run for a while on a machine that takes `cost(scale)` seconds a frame. */
function run(seconds: number, cost: (scale: number, now: number) => number) {
  const s = new Sharpness(),
    seen: number[] = [];
  for (let now = 0; now < seconds;) {
    const t = cost(s.scale, now);
    now += t;
    s.frame(t);
    seen.push(s.scale);
  }
  return { s, seen, tail: seen.slice(-Math.round(seen.length / 2)) };
}
test('a machine that keeps up is left alone', () => {
  expect(run(60, () => 1 / 60).seen.every((v) => v === 1)).toBe(true);
});
test('a slow graphics card gets fewer pixels, and that is enough', () => {
  const { s } = run(120, (k) => Math.max(1 / 60, 0.034 * k * k));
  expect(s.scale).toBeLessThan(0.85);
  expect(0.034 * s.scale ** 2).toBeLessThan(0.0235);
});
test('a screen capped at thirty frames a second stays sharp', () => {
  const { tail } = run(120, () => 1 / 30);
  expect(tail.filter((v) => v === 1).length / tail.length).toBeGreaterThan(0.9);
});
test('sharpness comes back after a busy spell', () => {
  expect(run(60, (k, now) => (now < 6 ? Math.max(1 / 60, 0.03 * k * k) : 1 / 60)).s.scale).toBe(1);
});
test('a hopeless machine is not mistaken for one that was away', () => {
  const { s, seen } = run(60, (k) => 0.5 * Math.max(0.2, k * k));
  expect(s.scale).toBeLessThan(0.4);
  expect(s.plain).toBe(true);
  expect(seen.findIndex((v) => v < 0.6)).toBeLessThan(12);
});
test('coming back from another tab changes nothing', () => {
  let n = 0;
  expect(run(60, () => (++n % 300 === 0 ? 20 : 1 / 60)).seen.every((v) => v === 1)).toBe(true);
});
