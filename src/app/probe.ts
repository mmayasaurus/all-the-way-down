import type { Finder } from '../data/find.ts';
import { LAYERS, STACK } from '../data/layout.ts';
import { type Chip, drivers } from '../sim/chip.ts';
import { clockTree } from '../sim/gatesim.ts';
import type { SimFrame, ToSim } from '../sim/messages.ts';
import type { Hud } from '../ui/hud.ts';
import { blockOf, withArticle, wordsFor } from '../ui/words.ts';
import { Atlas, toView } from '../world/atlas.ts';
import type { Die } from '../world/die/die.ts';
import type { Dive } from '../world/dive.ts';
import type { Rig } from '../world/rig.ts';
import type { Hands } from './hands.ts';

/**
 * What the pointer is on. A gate gets its name; a wire lights up from end to end, shows its last ticks
 * as on an oscilloscope and, with the sound on, plays through the loudspeaker.
 */
export interface ProbeParts {
  /** would this wire say something else in a healthy chip, right now? */ wrong(net: number): boolean;
  chip: Chip;
  find: Finder;
  die: Die;
  dive: Dive;
  rig: Rig;
  atlas: Atlas;
  hud: Hud;
  hands: Hands;
  canvas: HTMLCanvasElement;
  send(m: ToSim): void;
}

/** From here down, single gates can be told apart, and pointed at. */
export const GATES_SHOW = 7e-5;
const TOP_METAL = 19,
  LOCAL = 9;
/** Every layer of wire, and how high its top is, in metres above the bottom of the drawing. */
const METALS = [19, 17, 15, 13, 11, 9].map((l) => {
  const [bottom, thick] = STACK[LAYERS[l]];
  return [l, (bottom + thick) * 1e-6] as const;
});
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

export class Probe {
  private readonly p: ProbeParts;
  private readonly drivers: ReturnType<typeof drivers>;
  private readonly clocks: Set<number>;
  /** how many gates each wire feeds */
  private readonly feeds: Uint16Array;
  private lit = -1;
  private on = -1;
  private wanted = -1;
  private wantedAt = 0;

  constructor(p: ProbeParts) {
    this.p = p;
    this.drivers = drivers(p.chip);
    this.clocks = clockTree(p.chip);
    this.feeds = new Uint16Array(p.chip.nets.length);
    for (const c of p.chip.cells) {
      const t = p.chip.types[c.t];
      if (!/diode/.test(t.name))
        c.p?.forEach((n, i) => {
          if (n > 1 && t.pins[i][1] === 'i') this.feeds[n]++;
        });
    }
  }

  /** Follow the pointer. `busy` means that something else wants to be tapped down there. */
  update(last: SimFrame | undefined, busy: boolean): void {
    const { rig, dive, die, find, atlas, hud, hands, canvas } = this.p,
      q = hands.pointer;
    const none =
      !q ||
      !last ||
      busy ||
      hands.held > 1 ||
      (hands.held && q.pointerType === 'mouse') ||
      rig.dist > 6e-4 ||
      rig.dist < 1.5e-6 ||
      !dive.onDie ||
      document.elementFromPoint(q.clientX, q.clientY) !== canvas;
    const at = none ? undefined : atlas.under(...toView(q), dive.dieFocus(rig.dist));
    if (!at || !q || !last) {
      hud.label(undefined);
      this.light(-1);
      this.clip(-1);
      return;
    }

    const [x, y] = at,
      finger = q.pointerType === 'touch',
      px = q.clientX + (finger ? -90 : 14),
      py = q.clientY + (finger ? -110 : 16);
    const show = die.u.uShow.value as number[];
    let high = TOP_METAL;
    while (high > LOCAL && show[high] < 0.4) high--;
    // A wire that is wrong is worth more than one that happens to run above it.
    const wrong = rig.dist < 2.6e-4 ? this.wireUnder(q, high, (n) => this.p.wrong(n)) : -1,
      net = wrong >= 0 ? wrong : rig.dist < 2.6e-4 ? this.wireUnder(q, high) : -1;
    this.light(net);
    this.clip(net);
    if (net >= 0) {
      const watching = this.on === net && last.probe === net && !this.clocks.has(net);
      hud.label(this.wire(net), px, py, watching ? last.trace : undefined, last.phase >= 0);
    } else if (high === TOP_METAL && find.drawing(x, y, 0)) hud.label('<b>A turtle.</b> It is not connected to anything', px, py);
    else hud.label(this.gate(...(rig.dist < GATES_SHOW ? (atlas.under(...toView(q), Atlas.GATES) ?? at) : at)), px, py);
  }

  /** The view leans, and each layer of metal has a height of its own. Look on top of every one of them, from the highest down. */
  private wireUnder(q: { clientX: number; clientY: number }, high: number, only?: (net: number) => boolean): number {
    const { atlas, find } = this.p;
    for (const [layer, z] of METALS) {
      if (layer > high) continue;
      const at = atlas.under(...toView(q), z),
        net = at ? find.wireAt(...at, layer, layer, only) : -1;
      if (net >= 0) return net;
    }
    return -1;
  }
  private wire(net: number): string {
    const { chip, die } = this.p;
    if (this.clocks.has(net)) return '<i class="hot"></i><b>The clock</b>, up and down 245,760 times a second';
    const d = this.drivers[net],
      from = d && chip.cells[d[0]],
      high = die.volts[net] > 127,
      n = this.feeds[net];
    // Wires that end at a memory block feed no gate at all, and neither does a 0 or a 1 that never changes.
    const to = n
      ? `${n} ${n === 1 ? 'gate' : 'gates'}`
      : from && /conb/.test(chip.types[from.t].name)
        ? 'no gate'
        : from
          ? 'the memory'
          : 'nothing in here';
    const source = from ? `from ${withArticle(wordsFor(chip, from).name)} in ${blockOf(chip, from.m)[0]}` : 'from outside the chip';
    return `<i class="${high ? 'hot' : ''}"></i><b>${high ? 1 : 0}</b>${this.p.wrong(net) ? `, and it should be <b>${high ? 0 : 1}</b>. It comes` : ''} ${source}, to ${to}`;
  }
  private gate(x: number, y: number): string | undefined {
    const { find, rig, chip } = this.p;
    if (find.memoryAt(x, y) >= 0) return undefined;
    const i = find.cellsNear(x, y, rig.dist > 1e-4 ? 900 : 12).find((k) => find.chipCell(k)?.p),
      c = i === undefined ? undefined : find.chipCell(i);
    if (!c) return undefined;
    const [block] = blockOf(chip, c.m);
    return rig.dist > GATES_SHOW ? `<b>${capital(block)}</b>` : `<b>${wordsFor(chip, c).name}</b> in ${block}`;
  }
  private light(net: number) {
    if (net === this.lit) return;
    if (this.lit >= 0) this.p.die.mark(this.lit, 0);
    this.lit = net;
    if (net >= 0) this.p.die.mark(net, 255);
  }
  /** Clip on to a wire once the pointer has rested on it for a moment. */
  private clip(net: number) {
    const now = performance.now();
    if (net !== this.wanted) {
      this.wanted = net;
      this.wantedAt = now;
    }
    if (this.wanted !== this.on && now - this.wantedAt > (net < 0 ? 300 : 60)) {
      this.on = net;
      this.p.send({ t: 'probe', net });
    }
  }
}
