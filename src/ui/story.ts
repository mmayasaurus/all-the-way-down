import type { Finder } from '../data/find.ts';
import type { Layout } from '../data/layout.ts';
import type { Chip } from '../sim/chip.ts';
import type { SimFrame } from '../sim/messages.ts';
import { BUTTONS, DIE, DPAD, MM, SCREEN } from '../world/places.ts';
import type { Words } from './hud.ts';
import { blockOf, size, wordsFor } from './words.ts';

/** What to say about whatever is in view. */

export interface View {
  width: number;
  dist: number;
  target: { x: number; y: number };
  chip: Chip;
  layout: Layout;
  find: Finder;
  inst: number;
  volts: Float32Array;
  last: SimFrame;
  spot: readonly [number, number];
  broken: number;
  /** what the nearest memory cell holds, if we are looking at the memory */
  bit?: { value: number; what: string };
  /** the transistor in the middle, if we are close enough to single one out */
  gate?: { p: boolean; on: boolean; cut: boolean };
  /** how many atoms we have fallen through */
  level: number;
  /** if the processor has stopped: because the program ended, not because it went wrong */
  finished: boolean;
}
let transistors = 0;
export function countTransistors(layout: Layout): number {
  if (transistors) return transistors;
  const it = layout.get('instType'),
    st = layout.get('sramType');
  for (let i = 0; i < it.length; i++) {
    const k = layout.head.cells[it[i]];
    if (!/decap|fill/.test(k.name)) transistors += k.fets[1];
  }
  for (let i = 0; i < st.length; i++) transistors += layout.head.sram[st[i]].fets[1] * layout.head.blocks.length;
  return transistors;
}
/** Seen from any further away than this, silicon is still a smooth blue. Height of the view in metres. */
const ATOMS = 3.4e-8;
const near = (t: { x: number; y: number }, x: number, y: number, r: number) => Math.hypot(t.x / MM - x, t.y / MM - y) < r;

export function describe(v: View): Words {
  const { width: w, target: t, chip, last } = v;
  if (last.halted && v.finished)
    return {
      title: 'The program is over',
      body: 'It got to the end of main() and the processor has stopped. Most programs for this console go round and round until you switch them off.',
    };
  if (last.halted)
    return {
      title: 'The processor has given up',
      body: 'It hit an instruction that makes no sense and stopped. Mend what you broke, or start the game again.',
    };
  if (w > 0.11 && v.level) {
    const n = Math.abs(v.level),
      inside = v.level > 0;
    if (n === 1)
      return {
        title: inside ? 'A game console inside an atom' : 'So this one was inside an atom too',
        body: inside
          ? 'The one you started with is out there somewhere, a billion times bigger. This one runs the same game, on the same chip. You can keep going.'
          : 'You came out of the console you started with, and here is the one it was in. You can keep going.',
      };
    return {
      title: `${n} consoles ${inside ? 'in' : 'out'}`,
      body: `This one is ${'a billion '
        .repeat(Math.min(n, 4))
        .trim()
        .replace(
          / a billion/g,
          ' times a billion',
        )}${n > 4 ? ' and so on' : ''} times ${inside ? 'smaller' : 'bigger'} than the first. It’s consoles all the way ${inside ? 'down' : 'up'}.`,
    };
  }
  if (w > 0.11)
    return {
      title: 'A game console made of 1s and 0s',
      body: `The plastic is pretend. The chip is not: it is a finished design for a real process, with ${Math.round(countTransistors(v.layout) / 1000)},000 transistors in its logic and memory, and the game is running on its gates right now.`,
    };
  if (w > 0.017) {
    if (Math.abs(t.x / MM - SCREEN.x) < SCREEN.size / 2 && Math.abs(t.y / MM - SCREEN.y) < SCREEN.size / 2 && w < 0.06)
      return {
        title: 'The screen',
        body: 'It has 128 rows of 128 dots, and no memory for a second copy. The chip paints each dot as it goes.',
      };
    if (near(t, DPAD.x, DPAD.y, 14) && w < 0.05)
      return { title: 'Four switches', body: 'Press one and a wire goes from 0 to 1. That is all a button does.' };
    if (near(t, BUTTONS.x, BUTTONS.y, 14) && w < 0.05)
      return { title: 'Two more switches', body: 'Press one and a wire goes from 0 to 1. That is all a button does.' };
    return {
      title: 'The circuit board',
      body: 'Lit copper is a wire that is saying 1. One bundle runs up to the screen, another to the cartridge. They all meet at the chip.',
    };
  }
  const onChip = Math.abs(t.x - DIE.x) < 13 * MM && Math.abs(t.y - DIE.y) < 13 * MM;
  if (w > 2.6e-3) {
    if (Math.abs(t.x / MM - SCREEN.x) < SCREEN.size / 2 && Math.abs(t.y / MM - SCREEN.y) < SCREEN.size / 2)
      return {
        title: 'One dot is three lights',
        body: 'Red, green and blue strips. Yellow is just red and green, too close together to tell apart.',
      };
    if (onChip)
      return {
        title: 'Everything happens in there',
        body: 'The dark square behind the window is the whole computer. Forty gold wires, each a third as thick as a hair, connect it to the world.',
      };
    return { title: 'Copper and glass', body: `You are looking at ${size(w)} of circuit board.` };
  }
  const [x, y] = v.spot,
    W = v.layout.w,
    H = v.layout.h,
    inside = x > 0 && y > 0 && x < W && y < H;
  if (!inside && w > 1e-4)
    return {
      title: onChip ? 'The edge of the chip' : 'The circuit board',
      body: onChip ? 'A gold floor, and the gold wires that tie the chip to its package.' : `You are looking at ${size(w)} of it.`,
    };
  if (w > 7e-4)
    return {
      title: 'The whole computer',
      body: `Everything the console does happens on this square, about 2 mm wide. The four big blocks are its memory, all 8 kilobytes of it. The glittering part between them is where it thinks.`,
    };
  if (w > 4e-5 && v.find.drawing(x, y, 1200))
    return {
      title: 'It’s turtles all the way down',
      body: 'Chip designers like to hide drawings in the metal. These would be on the real chip too: nine turtles, each smaller than the last, connected to nothing at all.',
    };
  const mem = v.find.memoryAt(x, y);
  if (mem >= 0 && w > ATOMS) {
    if (w > 5e-5)
      return {
        title: 'Memory',
        body: 'Two kilobytes in this block: 16,384 cells in rows and columns, each holding one bit. The game, its score and its variables all live here.',
      };
    const which = v.bit ? ` This one says ${v.bit.value}. It is part of ${v.bit.what}.` : '';
    if (w < 1.3e-6)
      return {
        title: 'A switch, seen end on',
        body: `The slab on top is the gate, and the pillar of silicon under it is the path it opens and shuts.${which}`,
      };
    return {
      title: 'One bit, held in a loop',
      body: `Two gates, each telling the other what to say. Whatever they agree on, they keep on agreeing until someone pushes hard enough.${which}`,
    };
  }
  const c = v.inst >= 0 ? v.find.chipCell(v.inst) : undefined,
    block = c ? blockOf(chip, c.m) : undefined,
    rim = x < 42000 || y < 42000 || x > W - 42000 || y > H - 42000;
  if (w > 3e-5) {
    if (rim)
      return {
        title: 'A landing pad',
        body: 'The big square is where a gold wire is welded on. Around it are the big transistors that drive that wire, and protection, so that a spark from your finger does not reach the tiny parts inside.',
      };
    return {
      title: 'Five storeys of wire',
      body: `Bright wires say 1, dark wires say 0, and the ones that flicker are changing as you watch. The gates below belong to ${near2(v)}.`,
    };
  }
  if (w > ATOMS && (!c || !block) && rim)
    return {
      title: 'Out on the rim',
      body: "None of the computer's own gates are here, only pads, thick metal and protection. Back up a little and head for the middle, where it glitters.",
    };
  if (w > ATOMS && (!c || !block))
    return { title: 'Between the gates', body: 'Not every spot has a gate on it. Slide around: there is one close by.' };
  const cw = c ? wordsFor(chip, c) : undefined;
  if (w > 1.5e-6 && cw && block && c) {
    const type = chip.types[c.t],
      seen = new Set(['VPWR', 'VGND', 'VPB', 'VNB']);
    const pins =
      type.pins.length > 7
        ? []
        : type.pins
            .map(([name, d], i) => ({ name, on: (c.p![i] >= 0 ? v.volts[c.p![i]] : 0) > 127, out: d === 'o' }))
            .filter((p) => !seen.has(p.name))
            .sort((a, b) => Number(a.out) - Number(b.out));
    return { title: cw.name, body: `${cw.rule} This one belongs to ${block[0]}, ${block[1]}.`, pins };
  }
  if (w > ATOMS) {
    const g = v.gate,
      who = g?.p ? 'gaps where electrons are missing' : 'electrons';
    if (g?.cut)
      return {
        title: 'You cut this one',
        body: 'Whatever its gate says, nothing will ever cross here again. Tap it with the Break tool to join it up.',
      };
    return {
      title: 'A switch with no moving parts',
      body: `The bar across the middle is the gate. ${g?.p ? 'When it is at 0,' : 'When it is at 1,'} a bridge of ${who} forms underneath and current can cross.${g ? ` Right now it is ${g.on ? 'on' : 'off'}.` : ''} Everything above you is made of this.`,
    };
  }
  const reach =
    w > 1.4e-8
      ? 'The band of red and white across the view is glass, four millionths of a millimetre thick. It is all that keeps the gate apart from the silicon.'
      : w > 1.3e-9
        ? 'Every blue ball is an atom of silicon, in its place in the crystal. One place holds something else. It was put there on purpose, because a sprinkling of the wrong atoms is what makes silicon do as it is told.'
        : 'It is consoles all the way down.';
  return { title: w > 1.4e-8 ? 'You can see the atoms from here' : w > 1.3e-9 ? 'Silicon' : 'Oh. It’s you again', body: reach };
}
function near2(v: View): string {
  const i = v.find.cellsNear(v.spot[0], v.spot[1], 2500).find((k) => v.find.chipCell(k)),
    c = i === undefined ? undefined : v.find.chipCell(i);
  return c ? blockOf(v.chip, c.m)[0] : 'bare silicon';
}
