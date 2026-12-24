import type { Chip } from './chip.ts';
import { Cartridge, Screen } from './devices.ts';
import { type Fault, GateSim } from './gatesim.ts';

/** Runs the chip on its own thread and reports what every wire is doing, sixty times a second. */

export type ToSim =
  | { t: 'init'; chip: Chip; program: Uint8Array }
  | { t: 'cart'; program: Uint8Array }
  | { t: 'rate'; hz: number }
  | { t: 'keys'; bits: number }
  | { t: 'faults'; list: Fault[] }
  | { t: 'power'; on: boolean };

export interface SimFrame {
  t: 'frame';
  /** per wire: share of the time it was high, 0-255 */
  level: Uint8Array;
  /** per wire: how often it changed, 0-255 */
  busy: Uint8Array;
  ram: Uint8Array;
  px: Uint8Array;
  palette: Uint16Array;
  clocks: number;
  hz: number;
  ready: boolean;
  halted: boolean;
}
export type FromSim = SimFrame | { t: 'ready' } | { t: 'error'; message: string };

const SAMPLES = 10;
let sim: GateSim, cart: Cartridge, screen: Screen, keys = 0, hz = 245760, clocks = 0, owed = 0, last = 0, seed = 1, readyNet = -1, halted = false;
let sum: Uint16Array, flips: Uint16Array, before: Uint8Array;
const send = (m: FromSim, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);

function boot(program: Uint8Array) {
  cart = Cartridge.fromProgram(program); screen = new Screen(); clocks = 0; halted = false;
  sim.nets.fill(0); sim.nets[1] = 1;
  // Real memory wakes up holding noise.
  for (let i = 0; i < sim.ram32.length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; sim.ram32[i] = seed; }
  sim.nets[sim.rstNet] = 0;
}

function tick() {
  if (clocks === 8) sim.nets[sim.rstNet] = 1;
  const p = sim.step();
  const op = p & 3; if (op) screen.step(op, (p >> 2) & 255); else screen.step(0, 0);
  if (!((p >> 12) & 1)) sim.nets[sim.misoNet] = cart.step(0, (p >> 13) & 1, (p >> 14) & 1);
  halted = (p >> 15 & 1) === 1;
  clocks++;
}

function frame() {
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
  owed += dt * hz;
  let n = Math.floor(owed); owed -= n;
  for (let i = 0; i < 8; i++) sim.nets[sim.keyNets[i]] = (keys >> i) & 1;
  const N = sim.nets.length, samples = Math.min(SAMPLES, Math.max(1, n));
  sum.fill(0); flips.fill(0);
  const t0 = performance.now();
  let done = 0;
  for (let s = 0; s < samples; s++) {
    // Two neighbouring clocks per sample, so that "how busy" means "how often does it flip per clock".
    const upto = Math.floor(((s + 1) * n) / samples);
    while (done < upto) {
      if (upto - done === 1) { sim.settle(); before.set(sim.nets); tick(); done++; break; }
      tick(); done++;
      if ((done & 1023) === 0 && performance.now() - t0 > 24) { n = done; owed = 0; s = samples; break; }
    }
    sim.settle();
    const nets = sim.nets;
    for (let i = 0; i < N; i++) { sum[i] += nets[i]; flips[i] += nets[i] ^ before[i]; }
    if (!n) break;
  }
  const level = new Uint8Array(N), busy = new Uint8Array(N), k = 255 / (n ? samples : 1);
  for (let i = 0; i < N; i++) { level[i] = Math.min(255, sum[i] * k); busy[i] = n ? Math.min(255, flips[i] * k) : 0; }
  const ram = sim.ram.slice(), px = screen.px.slice(), palette = screen.palette.slice();
  send({ t: 'frame', level, busy, ram, px, palette, clocks, hz: dt ? n / dt : 0, ready: sim.nets[readyNet] === 1, halted }, [level.buffer, busy.buffer, ram.buffer, px.buffer, palette.buffer]);
}

self.onmessage = (e: MessageEvent<ToSim>) => {
  handle(e.data).catch((err: unknown) => send({ t: 'error', message: String(err) }));
};

async function handle(m: ToSim) {
  switch (m.t) {
    case 'init': {
      sim = await GateSim.create(m.chip);
      const N = sim.nets.length; sum = new Uint16Array(N); flips = new Uint16Array(N); before = new Uint8Array(N);
      readyNet = m.chip.nets.findIndex((x) => x === 'ready' || x === 'u_loader.ready');
      boot(m.program); last = performance.now(); setInterval(frame, 1000 / 60); send({ t: 'ready' }); break;
    }
    case 'cart': boot(m.program); break;
    case 'rate': hz = m.hz; break;
    case 'keys': keys = m.bits; break;
    case 'faults': await sim.rebuild(m.list); break;
    case 'power': if (!m.on) hz = 0; break;
  }
}
