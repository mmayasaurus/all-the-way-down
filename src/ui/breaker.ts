import type { Finder, FetSpot } from '../data/find.ts';
import type { Chip } from '../sim/chip.ts';
import type { Exhibit } from '../games/museum.ts';
import type { SimFrame, ToSim } from '../sim/messages.ts';
import { flopTruth, truth } from '../sim/switches.ts';
import type { Inner } from '../world/inner.ts';
import { apart } from './apart.ts';
import { Museum } from './museum.ts';
import { blockOf, withArticle, wordsFor } from './words.ts';

/** The panel for breaking things, and the marks left behind. */

interface Wound {
  inst: number;
  fet: number;
  el: HTMLElement;
  x: number;
  y: number;
  /** how long the game ran before this cut, if that matters */ wait?: number;
}
const INVITATION =
  '<h2>Break something</h2><p>Go down to the transistors and tap one to cut it. Or let me choose. The strangest ones I have found are in the museum.</p>';
export interface BreakHooks {
  send(m: ToSim): void;
  /** fly to a spot on the chip, in layout units */
  visit(x: number, y: number): void;
  /** where a spot on the chip is on the screen, in pixels, or undefined if out of sight */
  project(x: number, y: number): { x: number; y: number } | undefined;
  /** put a cartridge in, let it run for a moment, and then break it */
  stage(e: Exhibit): void;
  /** whatever was about to be cut, leave it be */
  cancel(): void;
  /** the address of this very spot, this very game and this very damage */
  link(): Promise<string>;
  transistors: number;
}
const el = (tag: string, cls: string, html = '') => {
  const e = document.createElement(tag);
  e.className = cls;
  e.innerHTML = html;
  return e;
};
const CROSS =
  '<svg viewBox="-8 -8 16 16" aria-hidden="true"><path d="M-5 -5L5 5M5 -5L-5 5" stroke="#2c0d08" stroke-width="5" stroke-linecap="round"/><path d="M-5 -5L5 5M5 -5L-5 5" stroke="#ff7d68" stroke-width="2.6" stroke-linecap="round"/></svg>';

export class Breaker {
  readonly panel = el('section', 'panel breaker');
  private readonly marks = el('div', 'wounds');
  private readonly story = el('div', 'story');
  private readonly mendBtn: HTMLButtonElement;
  private readonly seeBtn: HTMLButtonElement;
  private readonly lightBtn: HTMLButtonElement;
  private readonly linkBtn: HTMLButtonElement;
  private readonly museumBtn: HTMLButtonElement;
  private readonly museum = new Museum(
    (e) => {
      this.browse(false);
      this.hooks.stage(e);
      this.story.innerHTML = `<h2>${e.title}</h2><p>All is well so far. Watch.</p>`;
    },
    () => this.browse(false),
  );
  private readonly toll = el('p', 'toll tally');
  /** light up everything that is not as it would be in a healthy chip */
  lit = false;
  private healthy = false;
  private readonly wounds: Wound[] = [];
  private readonly chip: Chip;
  private readonly find: Finder;
  private readonly inner: Inner;
  private readonly hooks: BreakHooks;
  private readonly logic: number[];
  /** transistors known to make a visible mess: [placed cell, transistor] */
  lively: [number, number][] = [];

  constructor(parent: HTMLElement, chip: Chip, find: Finder, inner: Inner, insts: number, hooks: BreakHooks) {
    this.chip = chip;
    this.find = find;
    this.inner = inner;
    this.hooks = hooks;
    this.logic = Array.from({ length: insts }, (_, i) => i).filter((i) => {
      const c = find.chipCell(i);
      return !!c?.p && !!chip.types[c.t].pins.some(([, d]) => d === 'o') && !!inner.circuit(i).fets.length;
    });
    const btn = (label: string, f: () => void) => {
      const b = el('button', '', label) as HTMLButtonElement;
      b.addEventListener('click', f);
      return b;
    };
    const row = el('div', 'row');
    this.seeBtn = btn('Show me', () => {
      const w = this.wounds[this.wounds.length - 1];
      if (w) hooks.visit(w.x, w.y);
    });
    this.mendBtn = btn('Mend everything', () => this.mend());
    this.lightBtn = btn('Light up the damage', () => {
      this.lit = !this.lit;
      this.refresh();
    });
    this.linkBtn = btn('Copy link', () => {
      const back = (t: string) => {
        this.linkBtn.textContent = t;
        setTimeout(() => {
          this.linkBtn.textContent = 'Copy link';
        }, 1800);
      };
      hooks
        .link()
        .then((l) => navigator.clipboard.writeText(l))
        .then(
          () => back('Copied'),
          () => back('It is in the address bar'),
        );
    });
    this.museumBtn = btn('Museum', () => this.browse(true));
    row.append(
      btn('Cut one for me', () => this.surprise()),
      this.museumBtn,
      this.lightBtn,
      this.seeBtn,
      this.linkBtn,
      this.mendBtn,
      btn('Cosmic ray', () => this.ray()),
    );
    this.toll.hidden = true;
    this.panel.append(this.story, this.toll, row, this.museum.root);
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', 'Break');
    parent.append(this.marks, this.panel);
    this.refresh();
    this.hush();
  }
  private browse(on: boolean): void {
    const inside = this.museum.root.contains(document.activeElement);
    this.panel.classList.toggle('browsing', on);
    this.museum.show(on);
    if (!on && inside) this.museumBtn.focus({ preventScroll: true });
  }
  /** Nothing to tell just now. */
  hush(): void {
    this.story.innerHTML = INVITATION;
  }

  private refresh(): void {
    this.seeBtn.hidden = !this.wounds.length;
    this.mendBtn.hidden = this.linkBtn.hidden = !this.wounds.length;
    this.lightBtn.hidden = !this.healthy;
    this.lightBtn.textContent = this.lit ? 'Normal light' : 'Light up the damage';
    this.lightBtn.setAttribute('aria-pressed', String(this.lit));
  }
  /** From the first injury on, a second console stays healthy, to compare with. */
  private compare(): void {
    if (!this.healthy) {
      this.healthy = true;
      this.seen = false;
      this.hooks.send({ t: 'whatif', alone: 0, healthy: true });
    }
  }
  private apply(): void {
    if (this.wounds.length) this.compare();
    else {
      this.healthy = this.lit = false;
    }
    this.hooks.send({ t: 'faults', list: this.inner.faults() });
    this.refresh();
  }
  /** Told of every frame: is there still a healthy console, and how different is it? */
  watch(other: SimFrame['other'], ours: boolean): void {
    if (!ours) return;
    if (!other && this.healthy && this.seen) {
      this.healthy = this.lit = false;
      this.refresh();
    } // it had to go: time was turned back, or two were too much
    this.seen = !!other;
    this.toll.hidden = !other;
    if (!other) return;
    const now = performance.now();
    if (now - this.told < 120) return;
    this.told = now;
    // A cosmic ray that did no lasting harm needs no witness.
    this.calm = this.wounds.length || other.odd.some((v) => v) || other.ram.some((v) => v) ? 0 : this.calm + 1;
    if (this.calm > 40) {
      this.calm = 0;
      this.hooks.send({ t: 'whatif', alone: 0 });
    }
    const text = apart(other)
      .replace(/^Nothing/, 'So far, nothing')
      .replace(/ differs?$/, '$& from a healthy console');
    if (this.toll.innerHTML !== text) this.toll.innerHTML = text;
  }
  /** the cuts are being kept safe, and the chip is in one piece */
  private resting = false;
  private seen = false;
  private told = 0;
  private calm = 0;

  /** Cut a transistor, or join it up again if it is already cut. */
  toggle(f: FetSpot, exhibit?: Exhibit): void {
    const old = this.wounds.findIndex((w) => w.inst === f.inst && w.fet === f.fet);
    if (old >= 0) {
      this.wounds[old].el.remove();
      this.wounds.splice(old, 1);
      this.inner.break(f.inst, f.fet, 'ok');
      this.apply();
      this.story.innerHTML = '<h2>Mended</h2><p>As good as new.</p>';
      return;
    }
    this.inner.break(f.inst, f.fet, 'cut');
    const e = el('div', 'wound', CROSS);
    this.marks.append(e);
    this.wounds.push({
      inst: f.inst,
      fet: f.fet,
      el: e,
      x: (f.x0 + f.x1) / 2,
      y: (f.y0 + f.y1) / 2,
      ...(exhibit && { wait: exhibit.wait }),
    });
    this.apply();
    this.tell(f, exhibit);
  }
  private tell(f: FetSpot, exhibit?: Exhibit): void {
    const c = this.find.chipCell(f.inst);
    if (!c) return;
    const type = this.chip.types[c.t],
      w = wordsFor(this.chip, c),
      [block] = blockOf(this.chip, c.m),
      n = this.wounds.length;
    const head = `<h2>${n === 1 ? 'One transistor cut' : `${n} transistors cut`}, ${(this.hooks.transistors - n).toLocaleString('en')} to go</h2>`;
    let what = `<p${exhibit ? ' class="fine"' : ''}>${exhibit ? 'The cut is in' : 'It was part of'} ${withArticle(w.name)} in ${block}. `;
    const output = type.pins.findIndex(([p, d]) => d === 'o' && p in type.out),
      circuit = this.inner.circuit(f.inst),
      damage = this.inner.broken.get(f.inst)!,
      how = (k: number) => damage.get(k) ?? 'ok';
    if (type.ff) {
      const good = flopTruth(circuit, type),
        bad = flopTruth(circuit, type, how);
      what += `${good.every((v, i) => v === bad[i]) ? 'It makes no difference: the bit is as safe as before.' : 'It can no longer be trusted to remember its bit.'}</p>`;
    } else {
      const good = truth(circuit, type, output),
        bad = truth(circuit, type, output, how),
        wrong = good.filter((g, i) => bad[i] !== 2 && bad[i] !== g).length,
        loose = bad.filter((v) => v === 2).length,
        of = `of its ${good.length} possible inputs`;
      if (wrong && loose)
        what += `For ${wrong} ${of} it now gives the wrong answer, and for ${loose} it gives none: its wire keeps whatever was on it.`;
      else if (wrong) what += `It now gives the wrong answer for ${wrong} ${of}.`;
      else if (loose) what += `For ${loose} ${of} it no longer gives an answer, and its wire keeps whatever was on it.`;
      else what += 'It makes no difference: another transistor covers for it.';
      what += '</p>';
      if (good.length <= 32)
        what += `<div class="truth" role="img" aria-label="Answers before and after">${[...good].map((g, i) => `<i class="${g !== bad[i] ? 'bad' : ''}"><b>${g}</b>${bad[i] === 2 ? '?' : bad[i]}</i>`).join('')}</div>`;
    }
    this.story.innerHTML = (exhibit ? `<h2>${exhibit.title}</h2><p>${exhibit.what}</p>` : head) + what;
  }
  surprise(): void {
    const pick = this.lively.length && Math.random() < 0.9 ? this.lively[Math.floor(Math.random() * this.lively.length)] : undefined;
    const inst = pick ? pick[0] : this.logic[Math.floor(Math.random() * this.logic.length)],
      fets = this.find.fets(inst),
      f = fets[pick ? pick[1] : Math.floor(Math.random() * fets.length)];
    if (f && !this.wounds.some((w) => w.inst === f.inst && w.fet === f.fet)) this.toggle(f);
  }
  ray(): void {
    const bit = Math.floor(Math.random() * 65536);
    this.compare();
    this.refresh();
    this.hooks.send({ t: 'flip', what: 'ram', bit });
    this.story.innerHTML = `<h2>A cosmic ray</h2><p>Long ago a star exploded. Today a splinter of it hit the air above you, and a piece of that hit bit ${bit.toLocaleString('en')} of the memory and flipped it. This really happens to computers, only not as often as you can press this button.</p>`;
  }
  /** Lend the chip to somebody who needs it in one piece, and take it back as it was. */
  rest(on: boolean): void {
    if (!on && !this.resting) return;
    this.resting = on && this.wounds.length > 0;
    this.healthy = this.lit = this.seen = false;
    if (!this.wounds.length) {
      this.refresh();
      return;
    }
    for (const w of this.wounds) this.inner.break(w.inst, w.fet, on ? 'ok' : 'cut');
    this.marks.hidden = on;
    if (on) this.hooks.send({ t: 'faults', list: [] });
    else this.apply();
  }
  /** Seconds a game should run on a healthy chip before these cuts are made. */
  get patience(): number {
    return Math.max(2.2, ...this.wounds.map((w) => w.wait ?? 0));
  }
  /** Mend everything but these. */
  keep(cuts: [number, number][]): void {
    const go = this.wounds.filter((w) => !cuts.some((c) => c[0] === w.inst && c[1] === w.fet));
    this.hooks.cancel();
    if (!cuts.length && this.lit) {
      this.lit = false;
      this.refresh();
    }
    if (!go.length) return;
    for (const w of go) {
      w.el.remove();
      this.inner.break(w.inst, w.fet, 'ok');
      this.wounds.splice(this.wounds.indexOf(w), 1);
    }
    if (!this.wounds.length) {
      this.resting = false;
      this.marks.hidden = false;
    }
    if (this.resting) this.rest(false);
    else this.apply();
    if (!this.wounds.length) this.hush();
  }
  mend(): void {
    this.hooks.cancel();
    for (const w of this.wounds) {
      w.el.remove();
      this.inner.break(w.inst, w.fet, 'ok');
    }
    this.wounds.length = 0;
    this.resting = false;
    this.marks.hidden = false;
    this.apply();
    this.story.innerHTML =
      '<h2>All mended</h2><p>If the game is still confused, start it again from Games. The chip is fine now, but its memory may not be.</p>';
  }
  show(on: boolean): void {
    this.panel.hidden = !on;
    if (!on) this.browse(false);
  }
  /** How many transistors there are that can be cut: those in the gates. */
  get choices(): number {
    return this.logic.reduce((n, i) => n + this.find.fets(i).length, 0);
  }
  /** What has been cut, and a way to cut it again. */
  get list(): [number, number][] {
    return this.wounds.map((w) => [w.inst, w.fet]);
  }
  has(c: [number, number]): boolean {
    return this.wounds.some((w) => w.inst === c[0] && w.fet === c[1]);
  }
  cut(inst: number, fet: number, exhibit?: Exhibit): void {
    const f = this.logic.includes(inst) ? this.find.fets(inst)[fet] : undefined;
    if (f && !this.wounds.some((w) => w.inst === inst && w.fet === fet)) this.toggle(f, exhibit);
  }
  update(): void {
    for (const w of this.wounds) {
      const p = this.hooks.project(w.x, w.y);
      w.el.style.display = p ? '' : 'none';
      if (p) w.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
  }
}
