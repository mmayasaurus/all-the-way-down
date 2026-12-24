import { along } from './dive.ts';

/** The deeper you go, the slower time runs. Ticks of the chip's clock per second, by distance in metres. */
export const FULL = 245760;
const PACE = [
  [6e-7, 0.0025],
  [2e-6, 0.009],
  [5e-6, 0.05],
  [1.2e-5, 0.35],
  [2.6e-5, 2.2],
  [5e-5, 12],
  [9e-5, 130],
  [1.7e-4, 1500],
  [3.4e-4, 24000],
  [7e-4, FULL],
].map(([d, hz]) => [d, Math.log(hz)] as const);
/** At the very bottom time picks up again, because there is a game to play down there. */
const AGAIN = [
  [0.9e-9, FULL],
  [1.3e-9, 3000],
  [2.2e-9, 1],
  [4e-9, 0.0025],
].map(([d, hz]) => [d, Math.log(hz)] as const);
export const paceAt = (dist: number): number => (dist >= 7e-4 || dist < 0.9e-9 ? FULL : Math.exp(along(dist, dist < 4e-9 ? AGAIN : PACE)));

const word = (v: number): string =>
  v >= 100
    ? String(Math.round(v))
    : v >= 10
      ? String(Math.round(v))
      : v >= 1.95
        ? String(Math.round(v * 2) / 2)
        : v >= 0.95
          ? '1'
          : v.toPrecision(1);
/** What one second of watching covers, in plain words. */
export function secondOf(hz: number): string {
  if (hz >= FULL * 0.98) return 'real time';
  if (hz <= 0) return 'stopped';
  if (hz < 3) {
    const ns = hz * 80;
    return ns >= 0.95
      ? `1 second here is ${word(ns)} ${ns < 1.5 ? 'nanosecond' : 'nanoseconds'} in there`
      : `1 second here is ${word(ns * 1000)} picoseconds in there`;
  }
  if (hz < 100) return `${word(hz)} ticks of the clock per second`;
  const x = FULL / hz;
  return `${x >= 1.95 ? Math.round(x).toLocaleString('en') : x.toFixed(1)} times slower`;
}
