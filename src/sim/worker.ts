import type { Chip } from './chip.ts';
import { Cartridge, Screen } from './devices.ts';
import { type Fault, GateSim } from './gatesim.ts';
import { type Change, Ripple, TICK } from './ripple.ts';

/**
 * Runs the chip on its own thread and reports what every wire is doing, sixty times a second.
 *
 * At full speed each wire is reported as an average: how much of the time it was high, and how often it
 * changed. Slowed down enough, single ticks are played out gate by gate instead.
 */

export type ToSim =
  | { t: 'init'; chip: Chip; delay: Uint8Array; program: Uint8Array }
  | { t: 'cart'; program: Uint8Array }
  /** ticks per second; `watch` lists wires worth waiting for when things are very slow */
  | { t: 'pace'; hz: number; watch: number[] }
  | { t: 'step' }
  | { t: 'keys'; bits: number }
  | { t: 'faults'; list: Fault[] }
  | { t: 'flip'; what: 'ram'; bit: number }
  | { t: 'rewind'; on: boolean }
  | { t: 'sound'; on: boolean }
  /** clip a probe on a wire: its last ticks come with every frame, and the loudspeaker plays it; -1 lets go */
  | { t: 'probe'; net: number };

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
  /** when single ticks are being played: how far into the tick, 0..1; otherwise -1 */
  phase: number;
  /** ticks passed over while waiting for a watched wire to do something */
  skipped: number;
  /** seconds of history left while rewinding, else -1 */
  history: number;
  /** address of the instruction the processor is on, in bytes */
  pc: number;
  /** the wire the probe is on, or -1, and what it did in its most recent ticks, newest last */
  probe: number;
  trace: Uint8Array;
}
export type FromSim = SimFrame | { t: 'ready' } | { t: 'sound'; samples: Float32Array } | { t: 'error'; message: string };

const SAMPLES = 10, RATE = 48000;
/** Below this many ticks per second, ticks are played one at a time. */
export const SLOW = 100;
let sim: GateSim, rip: Ripple, cart: Cartridge, screen: Screen, keys = 0, hz = 245760, clocks = 0, owed = 0, last = 0, seed = 1, readyNet = -1, halted = false, pcNets: number[] = [];  // address bit -> wire, or -1
let sum: Uint16Array, flips: Uint16Array, before: Uint8Array;
const send = (m: FromSim, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);

// --- one tick being played slowly ---
let changes: Change[] = [], next = 0, phase = 1, watch: number[] = [], shown: Uint8Array, flash: Float32Array, skipped = 0, single = 0, hits: number[] = [];

// --- sound: two one-bit voices, averaged down to something a loudspeaker understands ---
let sound = false, heard = 0, voices = 0, voiceN = 0, out = new Float32Array(4096), outN = 0, lastSample = 0;

// --- the probe ---
const TRACE = 8192, LOOK = 64, trace = new Uint8Array(TRACE); let probe = -1, traceN = 0, tracedTo = 0, caught: Uint8Array = new Uint8Array(0), faults: Fault[] = [], rest = 0, loud = 0;
/** The working voltage of a wire is of no interest to the ear, only its changes. Quiet wires are turned up. */
function listenTo(v: number): number { rest += (v - rest) * 0.002; const a = v - rest; loud = Math.max(Math.abs(a), loud * 0.9996); return a * Math.min(8, 0.3 / (loud + 0.01)); }

/** The part of the trace worth looking at. At speed, wait for the wire to change and show what happened around that, as an oscilloscope does. */
function look(): Uint8Array {
  const from = Math.max(0, traceN - TRACE), cut = (end: number) => Uint8Array.from({ length: Math.min(LOOK, end - from) }, (_, i) => trace[(end - Math.min(LOOK, end - from) + i) % TRACE]);
  if (hz < SLOW || !caught.length) return (caught = cut(traceN));
  for (let i = traceN - LOOK / 2; i > Math.max(tracedTo, from + 1); i--) if (trace[i % TRACE] !== trace[(i - 1) % TRACE]) { caught = cut(i + LOOK / 2); break; }
  tracedTo = Math.max(0, traceN - LOOK / 2); return caught;
}

// --- history ---
interface Moment { mem: Uint8Array; px: Uint8Array; palette: Uint16Array; screen: number[]; cart: number[]; clocks: number; halted: boolean; }
const past: Moment[] = [], EVERY = 1 / 8, KEEP = 480 /* a minute */;
let sincePast = 0, rewinding = false, sinceRecall = 0;

function boot(program: Uint8Array) {
  cart = Cartridge.fromProgram(program); screen = new Screen(); clocks = 0; halted = false; past.length = 0; phase = 1;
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
  else cart.step(1, (p >> 13) & 1, 0);
  halted = (p >> 15 & 1) === 1;
  clocks++;
  if (probe >= 0) { trace[traceN % TRACE] = sim.peek(probe); traceN++; }
  if (sound) {
    voices += probe < 0 ? (p >> 10 & 1) + (p >> 11 & 1) : 2 * trace[(traceN - 1) % TRACE]; voiceN++; heard += RATE / hz;
    if (heard >= 1) { lastSample = voices / voiceN / 2; if (probe >= 0) lastSample = listenTo(lastSample); voices = voiceN = 0; while (heard >= 1) { heard--; if (outN < out.length) out[outN++] = lastSample; } }
  }
}

const moment = (): Moment => ({ mem: sim.save(), px: screen.px.slice(), palette: screen.palette.slice(), screen: screen.save(), cart: cart.save(), clocks, halted });
function revive(m: Moment) { sim.restore(m.mem); screen.px.set(m.px); screen.palette.set(m.palette); screen.restore(m.screen); cart.restore(m.cart); clocks = m.clocks; halted = m.halted; }
function remember(dt: number) {
  sincePast += dt; if (sincePast < EVERY || halted) return; sincePast = 0;
  past.push(moment()); if (past.length > KEEP) past.shift();
}
/** Three times as fast as it happened: quick enough to be useful, slow enough to follow. */
function recall(dt: number) {
  sinceRecall += dt; if (sinceRecall < EVERY / 3) return; sinceRecall = 0;
  const m = past.length > 1 ? past.pop()! : past[0]; if (m) { revive(m); phase = 1; }
}

/** Many ticks per frame: report averages. */
function fast(n: number) {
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
  for (const c of sim.clockNets) { level[c] = n ? 128 : level[c]; busy[c] = n ? 255 : 0; }
  shown.set(sim.nets); flash.fill(0); phase = 1;
  return { level, busy, done: n };
}

/** Fetch the next tick's worth of changes. With wires to watch, pass over ticks in which they do nothing. */
function fetchTick(patient: boolean) {
  if (patient && watch.length) {
    const t0 = performance.now(), on = sound; sound = false;
    for (let found = false; !found;) {
      // Run ahead in batches; when something moves, go back to the start of the batch and stop just short.
      const m = moment(), n0 = traceN; let j = 0;
      sim.settle(); let old = watch.map((w) => sim.nets[w]);
      for (; j < 64 && !found; j++) { tick(); sim.settle(); const now = watch.map((w) => sim.nets[w]); found = now.some((v, i) => v !== old[i]); old = now; }
      if (found) { revive(m); traceN = n0; for (let i = 0; i < j - 1; i++) tick(); }
      skipped += found ? j - 1 : j;
      if (!found && performance.now() - t0 > 8) { sound = on; sim.settle(); shown.set(sim.nets); for (const c of sim.clockNets) shown[c] = 0; return false; }
    }
    sound = on;
  }
  sim.settle(); shown.set(sim.nets); for (const c of sim.clockNets) shown[c] = 0;
  changes = rip.play(tick); next = 0; phase = 0;
  hits = watch.length ? changes.filter((c) => watch.includes(c.net)).map((c) => c.at / TICK) : [];
  return true;
}

/** Less than a tick or two per frame: play the changes in order. */
function slow(dt: number) {
  const N = sim.nets.length, rate = single ? Math.max(hz, 1.2) : hz, patient = hz < 3 && !single && hz > 0;
  let left = dt, moved = false;
  const fade = Math.exp(-dt / Math.min(0.5, Math.max(0.12, 0.05 / Math.max(rate, 0.01))));
  for (let i = 0; i < N; i++) flash[i] *= fade;
  while (left > 1e-6 && rate > 0) {
    if (phase >= 1) { if (single === 1) { single = 0; break; } if (single) single--; if (!fetchTick(patient)) break; }
    let speed = rate;
    if (patient) {
      // Hurry through the parts of the tick where nothing we are watching happens.
      let near = false; for (const h of hits) if (phase > h - 0.8 * rate && phase < h + 1.3 * rate) { near = true; break; }
      if (!near) { const ahead = hits.find((h) => h > phase); speed = Math.max(rate, 0.55); if (ahead !== undefined) speed = Math.min(speed, Math.max(rate, (ahead - 0.8 * rate - phase) / 0.016 + rate)); }
    }
    const go = Math.min(1 - phase, left * speed); left -= Math.max(go / speed, 1e-5); phase += go; if (1 - phase < 1e-9) phase = 1; moved = true;
    while (next < changes.length && changes[next].at <= phase * TICK) { const c = changes[next++]; shown[c.net] = c.to; flash[c.net] = 1; }
  }
  const level = new Uint8Array(N), busy = new Uint8Array(N);
  for (let i = 0; i < N; i++) { level[i] = shown[i] * 255; busy[i] = flash[i] * 160; }
  return { level, busy, done: moved ? 1 : 0 };
}

function frame() {
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
  for (let i = 0; i < 8; i++) sim.nets[sim.keyNets[i]] = (keys >> i) & 1;
  let r: { level: Uint8Array; busy: Uint8Array; done: number };
  if (rewinding) { recall(dt); r = fast(0); }
  else if (hz >= SLOW) { if (phase < 1) phase = 1; owed += dt * hz; const n = Math.floor(owed); owed -= n; r = fast(n); remember(dt * Math.min(1, (hz / 245760) * 4)); }
  else r = slow(dt);
  const ram = sim.ram.slice(), px = screen.px.slice(), palette = screen.palette.slice(), { level, busy } = r;
  let pc = 0; pcNets.forEach((n, i) => { if (n >= 0) pc |= sim.nets[n] << i; });
  send({ t: 'frame', level, busy, ram, px, palette, clocks, hz: dt ? r.done / dt : 0, ready: sim.nets[readyNet] === 1, halted, phase: hz < SLOW ? phase : -1, skipped, history: rewinding ? past.length * EVERY : -1, pc, probe, trace: probe < 0 ? caught : look() },
    [level.buffer, busy.buffer, ram.buffer, px.buffer, palette.buffer]);
  if (sound && outN) { const samples = out.slice(0, outN); outN = 0; send({ t: 'sound', samples }, [samples.buffer]); }
}

self.onmessage = (e: MessageEvent<ToSim>) => {
  handle(e.data).catch((err: unknown) => send({ t: 'error', message: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) }));
};

async function handle(m: ToSim) {
  switch (m.t) {
    case 'init': {
      sim = await GateSim.create(m.chip); rip = new Ripple(sim, m.delay);
      const N = sim.nets.length; sum = new Uint16Array(N); flips = new Uint16Array(N); before = new Uint8Array(N); shown = new Uint8Array(N); flash = new Float32Array(N);
      readyNet = m.chip.nets.findIndex((x) => x === 'ready' || x === 'u_loader.ready');
      pcNets = Array.from({ length: 13 }, (_, i) => m.chip.nets.indexOf(`u_core.pc[${i}]`));
      boot(m.program); last = performance.now(); setInterval(frame, 1000 / 60); send({ t: 'ready' }); break;
    }
    case 'cart': boot(m.program); break;
    case 'pace': hz = m.hz; watch = m.watch; break;
    case 'step': single = 2; break;
    case 'keys': keys = m.bits; break;
    case 'faults': faults = m.list; rip.setFaults(faults); await sim.rebuild(faults, probe); break;
    case 'probe': await sim.rebuild(faults, m.net); probe = m.net; traceN = tracedTo = 0; caught = new Uint8Array(0); rest = loud = 0; break;
    case 'flip': sim.ram[m.bit >> 3] ^= 1 << (m.bit & 7); break;
    case 'rewind': rewinding = m.on; break;
    case 'sound': sound = m.on; outN = 0; break;
  }
}
