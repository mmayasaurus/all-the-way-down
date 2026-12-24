import type { Cell, Chip } from '../sim/chip.ts';
import { clockTree } from '../sim/gatesim.ts';

/** Plain-language names for what is on the chip. */

export const BLOCKS: Record<string, [name: string, what: string]> = {
  'u_core.u_regs': ['the registers', 'the fifteen numbers the processor can hold in its hands'],
  'u_core.u_alu': ['the arithmetic unit', 'which adds, subtracts and compares'],
  'u_core.u_shift': ['the shifter', 'which slides numbers left and right'],
  'u_core.u_mul': ['the multiplier', 'which does long multiplication, one row per tick, the way you learned at school'],
  'u_core.u_pc': ['the program counter', 'which remembers which instruction comes next'],
  'u_core.u_decode': ['the decoder', 'which works out what each instruction is asking for'],
  'u_core.u_lsu': ['the load and store unit', 'which fetches from memory and puts things back'],
  u_core: ['the processor', 'where its parts are joined together'],
  u_painter: ['the painter', 'which draws rectangles and sprites, one dot per tick'],
  u_sound: ['the sound maker', 'two beepers and a hiss'],
  u_timer: ['the timer', 'which keeps the game to sixty beats a second'],
  u_loader: ['the loader', 'which copied the game out of the cartridge'],
  u_keys: ['the button reader', 'which listens to the buttons'],
  u_ram: ['the memory controller', 'which decides who may use the memory next'],
  pads: ['the pad ring', 'the way in and out'],
  top: ['the wiring between blocks', 'which takes the clock and everything else where it is needed'],
};

type Kind = [match: RegExp, name: string, rule: string];
/** Cell names in the foundry's library say what they do, once you can read them. */
const KINDS: Kind[] = [
  [
    /^edf/,
    'One bit of memory',
    'When the clock ticks and its DE input is 1, this flip-flop copies its D input. The rest of the time it holds on to what it has.',
  ],
  [/^df|^sdf/, 'One bit of memory', 'Each time the clock ticks, this flip-flop copies its input and holds on to it until the next tick.'],
  [/^(inv|bufinv)/, 'NOT gate', 'It says the opposite of what it hears.'],
  [/^clkinv/, 'NOT gate', 'It says the opposite of what it hears.'],
  [/^clkdlybuf|^dly/, 'Slow repeater', 'It repeats what it hears, but a little later. News must not arrive too soon either.'],
  [/^clkbuf/, 'Clock repeater', 'It hears the clock and says it again, louder, so that it reaches everywhere at once.'],
  [/^(buf|ebuf)/, 'Repeater', 'It repeats what it hears, louder, for the next stretch of wire.'],
  [/^nand\d+b/, 'NAND gate', 'Its output is 0 only when every input is 1, but an input whose name ends in N is heard upside down.'],
  [/^nor\d+b/, 'NOR gate', 'Its output is 1 only when every input is 0, but an input whose name ends in N is heard upside down.'],
  [/^and\d+b/, 'AND gate', 'Its output is 1 only when every input is 1, but an input whose name ends in N is heard upside down.'],
  [/^or\d+b/, 'OR gate', 'Its output is 1 when any input is 1, but an input whose name ends in N is heard upside down.'],
  [/^nand2/, 'NAND gate', 'Its output is 0 only when both inputs are 1. You could build the whole chip out of just these.'],
  [/^nand/, 'NAND gate', 'Its output is 0 only when every input is 1.'],
  [/^nor/, 'NOR gate', 'Its output is 1 only when every input is 0.'],
  [/^and/, 'AND gate', 'Its output is 1 only when every input is 1.'],
  [/^or/, 'OR gate', 'Its output is 1 when any input is 1.'],
  [/^xnor/, 'Same? gate', 'Its output is 1 when its inputs match.'],
  [/^xor3/, 'Odd? gate', 'Its output is 1 when an odd number of its inputs are 1. Adding three bits starts here.'],
  [/^xor/, 'Different? gate', 'Its output is 1 when its inputs differ. Adding starts here.'],
  [/^mux4/, 'Four-way switch', 'Two inputs choose which of the other four gets through.'],
  [/^mux2i/, 'Two-way switch', 'One input chooses which of the other two gets through, and it comes out upside down.'],
  [/^mux2/, 'Two-way switch', 'One input chooses which of the other two gets through.'],
  [/^ha/, 'Half adder', 'It adds two bits: 1 + 1 = 10.'],
  [/^fa/, 'Full adder', 'It adds three bits and says how many were 1.'],
  [/^maj/, 'Majority gate', 'Its output goes with the majority of its three inputs. This is how a carry is worked out.'],
  [/^[ao]\d+/, 'Combined gate', 'Several ANDs and ORs squeezed into one cell, because it is smaller that way.'],
  [/^conb/, 'Constant', 'It says 1 on one side and 0 on the other, forever.'],
  [
    /^diode/,
    'Lightning rod',
    'It drains away charge that builds up on long wires in the factory. Its work was finished before the chip was.',
  ],
  [/^(fill|decap)/, 'Reservoir', 'Spare room, used to store a little charge near the gates.'],
  [/^tap/, 'Anchor', 'It ties the silicon itself to the power supply.'],
];
export function cellWords(type: string): { name: string; rule: string } {
  const t = type.replace(/^sky130_\w+?_sc_hd__/, ''),
    k = KINDS.find(([m]) => m.test(t));
  return k ? { name: k[1], rule: k[2] } : { name: 'Cell', rule: '' };
}
let clocks: Set<number> | undefined;
/** The same for a cell in its place: the tools also use clock repeaters where no clock goes. */
export function wordsFor(chip: Chip, c: Cell): { name: string; rule: string } {
  const w = cellWords(chip.types[c.t].name);
  if (w.name !== 'Clock repeater') return w;
  clocks ??= clockTree(chip);
  return c.p?.some((n) => clocks!.has(n)) ? w : cellWords('buf');
}
/** 'a NOR gate', 'an AND gate', 'a repeater' */
export function withArticle(name: string): string {
  const asks = /^(\w+\?) gate$/.exec(name)?.[1];
  if (asks) return `a gate that asks “${asks}”`;
  const n = /^[A-Z]{2,}\b/.test(name) ? name : name.toLowerCase();
  return /^one /.test(n) ? n : `${/^([aeo]|X)/.test(n) || /^[AEO]/.test(n) ? 'an' : 'a'} ${n}`;
}
export function blockOf(chip: Chip, m: number): [string, string] {
  return BLOCKS[chip.modules[m]] ?? BLOCKS[chip.modules[m]?.split('.')[0]] ?? BLOCKS.top;
}

export function size(m: number): string {
  const f = (v: number, u: string) => `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} ${u}`;
  return m >= 0.0095 ? f(m * 100, 'cm') : m >= 0.95e-3 ? f(m * 1e3, 'mm') : m >= 0.95e-6 ? f(m * 1e6, 'µm') : f(m * 1e9, 'nm');
}
