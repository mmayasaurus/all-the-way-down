import { type FromSim, SLOW, type ToSim } from './messages.ts';
import { type Fault, GateSim } from './gatesim.ts';
import { Machine, type Moment } from './machine.ts';
import { type Change, Ripple, TICK } from './ripple.ts';

/**
 * Runs the chip on its own thread and reports what every wire is doing, sixty times a second.
 *
 * At full speed each wire is reported as an average: how much of the time it was high, and how often it
 * changed. Slowed down enough, single ticks are played out gate by gate instead.
 */

const SAMPLES = 10,
  RATE = 48000;
let it: Machine,
  sim: GateSim,
  rip: Ripple,
  keys = 0,
  hz = 245760,
  owed = 0,
  last = 0,
  seed = 1,
  readyNet = -1,
  delays: Uint8Array,
  pcNets: number[] = []; // address bit -> wire, or -1
let sum: Uint16Array, flips: Uint16Array, before: Uint8Array;
const send = (m: FromSim, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);

// --- one tick being played slowly ---
let changes: Change[] = [],
  next = 0,
  phase = 1,
  watch: number[] = [],
  shown: Uint8Array,
  flash: Float32Array,
  skipped = 0,
  single = 0,
  hits: number[] = [];

// --- sound: two one-bit voices, averaged down to something a loudspeaker understands ---
let timer: ReturnType<typeof setInterval> | undefined,
  sound = false,
  heard = 0,
  voices = 0,
  voiceN = 0,
  out = new Float32Array(4096),
  outN = 0,
  lastSample = 0;

// Slowed down that far there is no music left. Instead, every wire that changes is a drop of rain, so that a tick is a shower.
const DROP = 1500,
  wet = new Float32Array(8192 + DROP),
  fade = Float32Array.from({ length: DROP }, (_, i) => Math.exp(-i / 210) * Math.min(1, i / 12));
/** One drop. When there are too many to play them all, each of those that are played stands for `many`. */
function drip(at: number, net: number, many: number) {
  const f = (2 * Math.PI * (700 + 3900 * ((Math.imul(net, 0x9e3779b1) >>> 0) / 2 ** 32) ** 1.5)) / RATE,
    loud = (0.05 + 0.1 * ((Math.imul(net, 0x85ebca6b) >>> 0) / 2 ** 32)) * Math.sqrt(many / (1 + hz)); // a downpour is not that much louder than a shower
  const twice = 2 * Math.cos(f);
  let a = -loud * Math.sin(f),
    b = 0; // a sine wave, each step from the two before it
  for (let i = 0; i < DROP; i++) {
    wet[at + i] += b * fade[i];
    const c = twice * b - a;
    a = b;
    b = c;
  }
}
/** The next `n` samples while time is nearly standing still. */
function rain(n: number) {
  for (let i = 0; i < n && outN < out.length; i++)
    out[outN++] = probe >= 0 ? listenTo(trace[(traceN + TRACE - 1) % TRACE]) : Math.tanh(wet[i]);
  wet.copyWithin(0, n);
  wet.fill(0, wet.length - n);
}

// --- the probe ---
const TRACE = 8192,
  LOOK = 64,
  trace = new Uint8Array(TRACE);
let probe = -1,
  traceN = 0,
  tracedTo = 0,
  caught: Uint8Array = new Uint8Array(0),
  faults: Fault[] = [],
  rest = 0,
  loud = 0;
/** The working voltage of a wire is of no interest to the ear, only its changes. Quiet wires are turned up. */
function listenTo(v: number): number {
  rest += (v - rest) * 0.002;
  const a = v - rest;
  loud = Math.max(Math.abs(a), loud * 0.9996);
  return a * Math.min(8, 0.3 / (loud + 0.01));
}

/** The part of the trace worth looking at. At speed, wait for the wire to change and show what happened around that, as an oscilloscope does. */
function look(): Uint8Array {
  const from = Math.max(0, traceN - TRACE),
    cut = (end: number) =>
      Uint8Array.from({ length: Math.min(LOOK, end - from) }, (_, i) => trace[(end - Math.min(LOOK, end - from) + i) % TRACE]);
  if (hz < SLOW || !caught.length) return (caught = cut(traceN));
  for (let i = traceN - LOOK / 2; i > Math.max(tracedTo, from + 1); i--)
    if (trace[i % TRACE] !== trace[(i - 1) % TRACE]) {
      caught = cut(i + LOOK / 2);
      break;
    }
  tracedTo = Math.max(0, traceN - LOOK / 2);
  return caught;
}

// --- what if? A second console, the same down to the last bit except that somebody has not pressed a button on it ---
let twin: Machine | undefined,
  spare: Machine | undefined,
  rip2: Ripple,
  alone = 0 /* the buttons it does not feel */,
  healthy = false /* ours is damaged and it is not */,
  late = 0,
  changes2: Change[] = [],
  next2 = 0,
  shown2: Uint8Array,
  apart: Uint16Array;
/** Run ahead, both together, to just before the tick after which they disagree about one of these wires. */
let aim: Aim | undefined;
/** both consoles as they were when they were last the same, if ours is the damaged one */
let origin: Moment | undefined;
interface Aim {
  nets: number[];
  ran: number;
  /** stop as soon as anything at all differs */ first?: boolean;
  /** how many wires differed at the start, if it is the first stirring we are after */ calm?: number;
  before?: [Moment, Moment | undefined];
}

// --- history ---
const past: Moment[] = [],
  EVERY = 1 / 8,
  KEEP = 480; /* a minute */
let sincePast = 0,
  rewinding = false,
  sinceRecall = 0;

function boot(program: Uint8Array) {
  it.boot(program, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0));
  past.length = 0;
  phase = 1;
  owed = 0;
  if (healthy && twin) {
    twin.copy(it);
    origin = it.save();
    aim = undefined;
  } else {
    part();
    origin = undefined;
  }
}
/** The two consoles go their separate ways, and we stay with ours. */
function part() {
  twin = undefined;
  healthy = false;
  aim = undefined;
  changes2 = [];
  next2 = 0;
}

function tick() {
  mine();
  twin?.tick();
}
function mine() {
  const p = it.tick();
  if (probe >= 0) {
    trace[traceN % TRACE] = sim.peek();
    traceN++;
  }
  if (sound && hz >= SLOW) {
    voices += probe < 0 ? ((p >> 10) & 1) + ((p >> 11) & 1) : 2 * trace[(traceN - 1) % TRACE];
    voiceN++;
    heard += RATE / hz;
    if (heard >= 1) {
      lastSample = voices / voiceN / 2;
      if (probe >= 0) lastSample = listenTo(lastSample);
      voices = voiceN = 0;
      while (heard >= 1) {
        heard--;
        if (outN < out.length) out[outN++] = lastSample;
      }
    }
  }
}

const moment = (): [Moment, Moment | undefined] => [it.save(), twin?.save()];
function revive([m, m2]: [Moment, Moment | undefined]) {
  it.load(m);
  if (m2) twin?.load(m2);
}
function remember(dt: number) {
  sincePast += dt;
  if (sincePast < EVERY || it.halted || (!it.resting && sincePast < 3 * EVERY)) return;
  sincePast = 0;
  past.push(it.save());
  if (past.length > KEEP) past.shift();
}
/** Three times as fast as it happened: quick enough to be useful, slow enough to follow. */
function recall(dt: number) {
  sinceRecall += dt;
  if (sinceRecall < EVERY / 3) return;
  sinceRecall = 0;
  const m = past.length > 1 ? past.pop()! : past[0];
  if (m) {
    it.load(m);
    phase = 1;
  }
}

/** How long a frame's worth of ticks may take, in milliseconds, before we settle for fewer. */
let patience = 24;
/** Many ticks per frame: report averages. */
function fast(n: number) {
  const N = sim.nets.length,
    samples = Math.min(SAMPLES, Math.max(1, n)),
    asked = n;
  sum.fill(0);
  flips.fill(0);
  apart.fill(0);
  const t0 = performance.now();
  let done = 0,
    taken = 0;
  for (let s = 0; s < samples; s++) {
    // Two neighbouring clocks per sample, so that "how busy" means "how often does it flip per clock".
    const upto = Math.floor(((s + 1) * n) / samples),
      from = done;
    while (done < upto) {
      if (upto - done === 1) {
        sim.settle();
        before.set(sim.nets);
        mine();
        done++;
        break;
      }
      mine();
      done++;
      if ((done & 1023) === 0 && performance.now() - t0 > patience) {
        n = done;
        owed = 0;
        break;
      }
    }
    // The other console catches up in one go. When the two chips differ (one of them is damaged) and take turns every
    // tick, Safari's engine runs the pair at less than half the speed it manages in longer turns.
    if (twin) for (let i = from; i < done; i++) twin.tick();
    sim.settle();
    taken++;
    const nets = sim.nets;
    for (let i = 0; i < N; i++) {
      sum[i] += nets[i];
      flips[i] += nets[i] ^ before[i];
    }
    if (twin) {
      twin.sim.settle();
      const other = twin.sim.nets;
      for (let i = 0; i < N; i++) apart[i] += nets[i] ^ other[i];
    }
    if (done >= n) break; // nothing to do, or out of time
  }
  const level = new Uint8Array(N),
    busy = new Uint8Array(N),
    k = 255 / taken;
  for (let i = 0; i < N; i++) {
    level[i] = Math.min(255, sum[i] * k);
    busy[i] = n ? Math.min(255, flips[i] * k) : 0;
  }
  for (const c of sim.clockNets) {
    level[c] = n ? 128 : level[c];
    busy[c] = n ? 255 : 0;
  }
  // Two consoles are twice the work. A device that cannot keep up had better look after ours. One busy moment is no reason, a whole second is.
  late = !twin || !healthy ? 0 : done < asked ? late + 3 : Math.max(0, late - 1);
  if (late > 180) part();
  still();
  return { level, busy, done: n, odd: twin && Uint8Array.from(apart, (v) => (v ? 95 + (160 * v) / taken : 0)) };
}
/** Every wire where it belongs, and no tick under way. */
function still() {
  sim.settle();
  shown.set(sim.nets);
  flash.fill(0);
  phase = 1;
  for (const c of sim.clockNets) shown[c] = 0;
  if (twin) {
    twin.sim.settle();
    shown2.set(twin.sim.nets);
    for (const c of sim.clockNets) shown2[c] = 0;
  }
}

/** Fetch the next tick's worth of changes. With wires to watch, pass over ticks in which they do nothing. */
function fetchTick(patient: boolean) {
  if (patient && watch.length) {
    const t0 = performance.now(),
      on = sound;
    sound = false;
    for (let found = false; !found;) {
      // Run ahead in batches; when something moves, go back to the start of the batch and stop just short.
      const m = moment(),
        n0 = traceN;
      let j = 0;
      sim.settle();
      let old = watch.map((w) => sim.nets[w]);
      for (; j < 64 && !found; j++) {
        tick();
        sim.settle();
        const now = watch.map((w) => sim.nets[w]);
        found = now.some((v, i) => v !== old[i]);
        old = now;
      }
      if (found) {
        revive(m);
        traceN = n0;
        for (let i = 0; i < j - 1; i++) tick();
      }
      skipped += found ? j - 1 : j;
      if (!found && patience < Infinity && performance.now() - t0 > 8) {
        sound = on;
        still();
        return false;
      }
    }
    sound = on;
  }
  still();
  changes = rip.play(mine);
  next = 0;
  phase = 0;
  if (twin) {
    const t = twin;
    changes2 = rip2.play(() => {
      t.tick();
    });
    next2 = 0;
  }
  hits = watch.length ? changes.filter((c) => watch.includes(c.net)).map((c) => c.at / TICK) : [];
  return true;
}

/** Less than a tick or two per frame: play the changes in order. */
function slow(dt: number) {
  const N = sim.nets.length,
    rate = single ? Math.max(hz, 1.2) : hz,
    patient = hz < 3 && !single && hz > 0;
  let left = dt,
    moved = false;
  const samples = Math.min(8000, Math.round(dt * RATE));
  const dim = Math.exp(-dt / Math.min(0.5, Math.max(0.12, 0.05 / Math.max(rate, 0.01))));
  for (let i = 0; i < N; i++) flash[i] *= dim;
  const many = Math.max(1, Math.ceil((changes.length * rate * dt) / 60)); // sixty drops a frame is plenty
  while (left > 1e-6 && rate > 0) {
    if (phase >= 1) {
      if (single === 1) {
        single = 0;
        break;
      }
      if (single) single--;
      if (!fetchTick(patient)) break;
    }
    let speed = rate;
    if (patient) {
      // Hurry through the parts of the tick where nothing we are watching happens.
      let near = false;
      for (const h of hits)
        if (phase > h - 0.8 * rate && phase < h + 1.3 * rate) {
          near = true;
          break;
        }
      if (!near) {
        const ahead = hits.find((h) => h > phase);
        speed = Math.max(rate, 0.55);
        if (ahead !== undefined) speed = Math.min(speed, Math.max(rate, (ahead - 0.8 * rate - phase) / 0.016 + rate));
      }
    }
    const go = Math.min(1 - phase, left * speed),
      from = phase,
      begun = dt - left;
    left -= Math.max(go / speed, 1e-5);
    phase += go;
    if (1 - phase < 1e-9) phase = 1;
    moved = true;
    while (next < changes.length && changes[next].at <= phase * TICK) {
      const c = changes[next++];
      shown[c.net] = c.to;
      flash[c.net] = 1;
      if (sound && probe < 0 && next % many === 0)
        drip(Math.min(samples, Math.max(0, Math.round((begun + (c.at / TICK - from) / speed) * RATE))), c.net, many);
    }
    if (twin)
      while (next2 < changes2.length && changes2[next2].at <= phase * TICK) {
        const c = changes2[next2++];
        shown2[c.net] = c.to;
      }
  }
  if (sound) rain(samples);
  const level = new Uint8Array(N),
    busy = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    level[i] = shown[i] * 255;
    busy[i] = flash[i] * 160;
  }
  return { level, busy, done: moved ? 1 : 0, odd: twin && shown.map((v, i) => (v !== shown2[i] ? 255 : 0)) };
}

/** Go looking for the next place where the two consoles part ways. Takes a few frames if it is far off. */
const spread = () => {
  still();
  let n = 0;
  for (let i = 0; i < shown.length; i++) if (shown[i] !== shown2[i]) n++;
  return n;
};
function chase(a: Aim) {
  const on = sound,
    t0 = performance.now(),
    other = twin!;
  sound = false;
  while (aim && performance.now() - t0 < 12) {
    const m = moment(),
      n0 = traceN;
    let j = 0,
      lands: number[] = [];
    for (; j < 64 && !lands.length; j++) {
      tick();
      lands = a.nets.filter((n) => sim.nets[n] !== other.sim.nets[n]);
    }
    if (lands.length) {
      // One tick back, or if asked, to the last moment at which none of this had begun.
      let back = j - 1;
      if (a.calm !== undefined) {
        const from = a.before ?? m,
          n = j + (a.before ? 64 : 0);
        revive(from);
        back = 0;
        for (let i = 1; i < n; i++) {
          tick();
          if (spread() <= a.calm) back = i;
        }
        back -= n - j;
        revive(from);
        for (let i = 0; i < back + n - j; i++) tick();
      } else {
        revive(m);
        for (let i = 0; i < back; i++) tick();
      }
      traceN = n0;
      a.ran += back;
    } else {
      a.ran += j;
      a.before = m;
    }
    if (lands.length || a.ran > 245760) {
      aim = undefined;
      send({ t: 'there', ticks: a.ran, lands });
    }
  }
  sound = on;
  still();
  const level = shown.map((v) => v * 255);
  return { level, busy: new Uint8Array(level.length), done: 0, odd: shown.map((v, i) => (v !== shown2[i] ? 255 : 0)) };
}

/** Go looking for the first thing our chip gets wrong. */
function seek(a: Aim) {
  const on = sound,
    t0 = performance.now(),
    other = twin!,
    wrong: number[] = [];
  sound = false;
  while (aim) {
    for (let j = 0; j < 32 && !wrong.length; j++) {
      sim.settle();
      other.sim.settle();
      const p = sim.nets,
        q = other.sim.nets;
      for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) wrong.push(i);
      if (!wrong.length) {
        tick();
        a.ran++;
      }
    }
    if (wrong.length || a.ran > 491520) {
      aim = undefined;
      send({ t: 'there', ticks: a.ran, lands: wrong });
    } else if (performance.now() - t0 > 12) break;
  }
  sound = on;
  still();
  const level = shown.map((v) => v * 255);
  return { level, busy: new Uint8Array(level.length), done: 0, odd: shown.map((v, i) => (v !== shown2[i] ? 255 : 0)) };
}

/** Fast enough that only finished pictures are worth showing. Stopping the clock does not change that. */
let brisk = true;
function frame(filming?: number) {
  if (asleep) return;
  const now = performance.now(),
    dt = filming ?? Math.min(0.05, (now - last) / 1000);
  last = now;
  patience = filming ? Infinity : 24;
  if (hz) brisk = hz > 60000;
  const tidy = brisk && !rewinding;
  feel();
  let r: { level: Uint8Array; busy: Uint8Array; done: number; odd?: Uint8Array };
  if (aim && twin) r = aim.first ? seek(aim) : chase(aim);
  else if (rewinding) {
    recall(dt);
    r = fast(0);
  } else if (hz >= SLOW) {
    if (phase < 1) phase = 1;
    owed += dt * hz;
    const n = Math.floor(owed);
    owed -= n;
    r = fast(n);
    remember(dt * Math.min(1, (hz / 245760) * 4));
  } else r = slow(dt);
  const ram = sim.ram.slice(),
    view = (m: Machine) => (tidy ? m.picture : m.screen.px).slice(),
    px = view(it),
    palette = it.screen.palette.slice(),
    { level, busy, odd } = r;
  const other =
    twin && odd ? { odd, ram: ram.map((v, i) => v ^ twin!.sim.ram[i]), px: view(twin), palette: twin.screen.palette.slice() } : undefined;
  let pc = 0;
  pcNets.forEach((n, i) => {
    if (n >= 0) pc |= sim.nets[n] << i;
  });
  send(
    {
      t: 'frame',
      level,
      busy,
      ram,
      px,
      palette,
      clocks: it.clocks,
      hz: dt ? r.done / dt : 0,
      ready: sim.nets[readyNet] === 1,
      halted: it.halted,
      phase: hz < SLOW ? phase : -1,
      skipped,
      history: rewinding ? past.length * EVERY : -1,
      pc,
      probe,
      trace: probe < 0 ? caught : look(),
      other,
    },
    [level.buffer, busy.buffer, ram.buffer, px.buffer, palette.buffer],
  );
  if (sound && outN) {
    const samples = out.slice(0, outN);
    outN = 0;
    send({ t: 'sound', samples }, [samples.buffer]);
  }
}

/** Fingers. A wire from a button changes at once, clock or no clock, so when time is standing still, show it. */
function feel() {
  const nets = sim.nets,
    same = sim.keyNets.every((n, i) => nets[n] === ((keys >> i) & 1));
  if (same) return;
  it.press(keys);
  twin?.press(keys & ~alone);
  if (hz < SLOW && phase >= 1) still();
}

/** Messages are dealt with strictly in order, even the ones that take a while. */
let queue = Promise.resolve(),
  asleep = false;
self.onmessage = (e: MessageEvent<ToSim>) => {
  queue = queue
    .then(() => handle(e.data))
    .catch((err: unknown) => send({ t: 'error', message: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) }));
};

async function handle(m: ToSim) {
  switch (m.t) {
    case 'init': {
      sim = await GateSim.create(m.chip);
      it = new Machine(sim);
      rip = new Ripple(sim, m.delay);
      delays = m.delay;
      const N = sim.nets.length;
      sum = new Uint16Array(N);
      flips = new Uint16Array(N);
      before = new Uint8Array(N);
      shown = new Uint8Array(N);
      shown2 = new Uint8Array(N);
      apart = new Uint16Array(N);
      flash = new Float32Array(N);
      readyNet = m.chip.nets.findIndex((x) => x === 'ready' || x === 'u_loader.ready');
      pcNets = Array.from({ length: 13 }, (_, i) => m.chip.nets.indexOf(`u_core.pc[${i}]`));
      boot(m.program);
      last = performance.now();
      timer = setInterval(() => frame(), 1000 / 60);
      send({ t: 'ready' });
      break;
    }
    case 'sleep':
      asleep = m.on;
      last = performance.now();
      break;
    case 'advance':
      clearInterval(timer);
      frame(m.dt);
      break;
    case 'cart':
      boot(m.program);
      break;
    case 'pace':
      hz = m.hz;
      watch = m.watch;
      break;
    case 'step':
      single = 2;
      break;
    case 'keys':
      keys = m.bits;
      break;
    case 'faults':
      if (!healthy || !m.list.length) part();
      faults = m.list;
      rip.setFaults(faults);
      await sim.rebuild(faults, probe);
      break;
    case 'probe':
      await sim.rebuild(faults, m.net);
      probe = m.net;
      traceN = tracedTo = 0;
      caught = new Uint8Array(0);
      rest = loud = 0;
      break;
    case 'flip':
      if (!healthy) part();
      sim.ram[m.bit >> 3] ^= 1 << (m.bit & 7);
      break;
    case 'rewind':
      part();
      rewinding = m.on;
      break;
    case 'whatif': {
      part();
      if (!m.alone && !m.healthy) break;
      if (!spare) {
        spare = new Machine(await GateSim.create(sim.chip));
        rip2 = new Ripple(spare.sim, delays);
      }
      // Two consoles about to stand still should do so with a whole picture on their screens.
      if (m.alone) for (let i = 0; i < 8192 && !it.resting && !it.halted; i++) it.tick();
      const same = m.healthy ? [] : faults;
      await spare.sim.rebuild(same);
      rip2.setFaults(same);
      spare.copy(it);
      alone = m.alone;
      spare.press(keys & ~alone);
      healthy = !!m.healthy;
      late = 0;
      twin = spare;
      if (healthy) origin = it.save();
      still();
      break;
    }
    case 'first': {
      if (!origin || !spare) break;
      rewinding = false;
      past.length = 0;
      owed = 0;
      hz = 0;
      await spare.sim.rebuild([]);
      rip2.setFaults([]);
      it.load(origin);
      spare.load(origin);
      it.press(keys);
      spare.press(keys);
      alone = 0;
      healthy = true;
      late = 0;
      twin = spare;
      aim = { nets: [], ran: 0, first: true };
      still();
      break;
    }
    case 'until':
      if (twin) aim = { nets: m.nets, ran: 0, calm: m.early ? spread() : undefined };
      break;
    case 'sound':
      sound = m.on;
      outN = 0;
      break;
  }
}
