import type { Chip } from './chip.ts';
import type { Fault } from './gatesim.ts';

/** What the page and the simulator say to each other. */

/** Below this many ticks per second, ticks are played one at a time. */
export const SLOW = 100;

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
  /** start a second console, a copy of this one that will not feel these buttons, or whose chip is `healthy` whatever is cut in ours; neither puts it away */
  | { t: 'whatif'; alone: number; healthy?: boolean }
  /** with two consoles: run on to just before the tick that makes them differ in one of these wires, or with `early`, to just before the news of it sets out */
  | { t: 'until'; nets: number[]; early: boolean }
  /** with a healthy console: take both back to the moment ours was damaged, and stop them at the first thing it gets wrong */
  | { t: 'first' }
  | { t: 'sound'; on: boolean }
  /** clip a probe on a wire: its last ticks come with every frame, and the loudspeaker plays it; -1 lets go */
  | { t: 'probe'; net: number }
  /** nobody is looking */
  | { t: 'sleep'; on: boolean }
  /** for filming: stop the clock on the wall and work out one frame of exactly this many seconds */
  | { t: 'advance'; dt: number };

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
  /** The second console, if there is one: which wires differ (0-255) and which bits of memory, and what is on its screen. */
  other?: { odd: Uint8Array; ram: Uint8Array; px: Uint8Array; palette: Uint16Array };
}
export type FromSim =
  | SimFrame
  | { t: 'ready' }
  /** `until` or `first` has got there: after how many ticks, and which wires differ, or are about to. None if it gave up. */
  | { t: 'there'; ticks: number; lands: number[] }
  | { t: 'sound'; samples: Float32Array }
  | { t: 'error'; message: string };
