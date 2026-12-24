import type { Finder, FetSpot } from '../data/find.ts';
import type { Chip } from '../sim/chip.ts';
import type { ToSim } from '../sim/messages.ts';
import { truth } from '../sim/switches.ts';
import type { Inner } from '../world/inner.ts';
import { blockOf, cellWords } from './words.ts';

/** The panel for breaking things, and the marks left behind. */

interface Wound { inst: number; fet: number; el: HTMLElement; x: number; y: number; }
export interface BreakHooks {
  send(m: ToSim): void;
  /** fly to a spot on the chip, in layout units */
  visit(x: number, y: number): void;
  /** where a spot on the chip is on the screen, in pixels, or undefined if out of sight */
  project(x: number, y: number): { x: number; y: number } | undefined;
  transistors: number;
}
const el = (tag: string, cls: string, html = '') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; return e; };
const CROSS = '<svg viewBox="-8 -8 16 16" aria-hidden="true"><path d="M-5 -5L5 5M5 -5L-5 5" stroke="#2c0d08" stroke-width="5" stroke-linecap="round"/><path d="M-5 -5L5 5M5 -5L-5 5" stroke="#ff7d68" stroke-width="2.6" stroke-linecap="round"/></svg>';

export class Breaker {
  readonly panel = el('section', 'panel breaker');
  private readonly marks = el('div', 'wounds');
  private readonly story = el('div', 'story');
  private readonly mendBtn: HTMLButtonElement;
  private readonly seeBtn: HTMLButtonElement;
  private readonly wounds: Wound[] = [];
  private readonly chip: Chip;
  private readonly find: Finder;
  private readonly inner: Inner;
  private readonly hooks: BreakHooks;
  private readonly logic: number[];
  /** transistors known to make a visible mess: [placed cell, transistor] */
  lively: [number, number][] = [];

  constructor(parent: HTMLElement, chip: Chip, find: Finder, inner: Inner, insts: number, hooks: BreakHooks) {
    this.chip = chip; this.find = find; this.inner = inner; this.hooks = hooks;
    this.logic = Array.from({ length: insts }, (_, i) => i).filter((i) => { const c = find.chipCell(i); return !!c?.p && !!chip.types[c.t].pins.some(([, d]) => d === 'o') && !!inner.circuit(i).fets.length; });
    const btn = (label: string, f: () => void) => { const b = el('button', '', label) as HTMLButtonElement; b.addEventListener('click', f); return b; };
    const row = el('div', 'row');
    this.seeBtn = btn('Show me', () => { const w = this.wounds[this.wounds.length - 1]; if (w) hooks.visit(w.x, w.y); });
    this.mendBtn = btn('Mend everything', () => this.mend());
    row.append(btn('Cut one for me', () => this.surprise()), btn('Cosmic ray', () => this.ray()), this.seeBtn, this.mendBtn);
    this.panel.append(this.story, row); this.panel.hidden = true; parent.append(this.marks, this.panel); this.refresh();
    this.story.innerHTML = '<h3>Break something</h3><p>Go down to the transistors and tap one to cut it. Or let me choose.</p>';
  }

  private refresh(): void { this.seeBtn.hidden = !this.wounds.length; this.mendBtn.hidden = !this.wounds.length; }
  private apply(): void { this.hooks.send({ t: 'faults', list: this.inner.faults() }); this.refresh(); }

  /** Cut a transistor, or join it up again if it is already cut. */
  toggle(f: FetSpot): void {
    const old = this.wounds.findIndex((w) => w.inst === f.inst && w.fet === f.fet);
    if (old >= 0) { this.wounds[old].el.remove(); this.wounds.splice(old, 1); this.inner.break(f.inst, f.fet, 'ok'); this.apply(); this.story.innerHTML = '<h3>Mended</h3><p>As good as new.</p>'; return; }
    this.inner.break(f.inst, f.fet, 'cut');
    const e = el('div', 'wound', CROSS); this.marks.append(e);
    this.wounds.push({ inst: f.inst, fet: f.fet, el: e, x: (f.x0 + f.x1) / 2, y: (f.y0 + f.y1) / 2 }); this.apply(); this.tell(f);
  }
  private tell(f: FetSpot): void {
    const c = this.find.chipCell(f.inst); if (!c) return;
    const type = this.chip.types[c.t], w = cellWords(type.name), [block] = blockOf(this.chip, c.m), n = this.wounds.length;
    const head = `<h3>${n === 1 ? 'One transistor cut' : `${n} transistors cut`}, ${(this.hooks.transistors - n).toLocaleString('en')} to go</h3>`;
    let what = `<p>It was part of a ${/^[A-Z]{2,}/.test(w.name) ? w.name : w.name.toLowerCase()} in ${block}. `;
    const outPin = type.pins.findIndex(([p, d]) => d === 'o' && p in type.out), ins = type.pins.filter(([, d]) => d === 'i').length;
    if (!type.ff && outPin >= 0 && ins <= 5) {
      const good = truth(this.inner.circuit(f.inst), type, outPin), dmg = this.inner.broken.get(f.inst)!, bad = truth(this.inner.circuit(f.inst), type, outPin, (k) => dmg.get(k) ?? 'ok');
      const wrong = good.reduce((s, g, i) => s + (g !== bad[i] ? 1 : 0), 0);
      what += wrong ? `It now gives the wrong answer for ${wrong} of its ${good.length} possible inputs.` : 'It makes no difference: another transistor covers for it.';
      what += `</p><div class="truth" role="img" aria-label="Answers before and after">${[...good].map((g, i) => `<i class="${g !== bad[i] ? 'bad' : ''}"><b>${g}</b>${bad[i] === 2 ? '?' : bad[i]}</i>`).join('')}</div>`;
    } else what += 'It can no longer be trusted to remember its bit.</p>';
    this.story.innerHTML = head + what;
  }
  surprise(): void {
    const pick = this.lively.length && Math.random() < 0.9 ? this.lively[Math.floor(Math.random() * this.lively.length)] : undefined;
    const inst = pick ? pick[0] : this.logic[Math.floor(Math.random() * this.logic.length)], fets = this.find.fets(inst), f = fets[pick ? pick[1] : Math.floor(Math.random() * fets.length)];
    if (f && !this.wounds.some((w) => w.inst === f.inst && w.fet === f.fet)) this.toggle(f);
  }
  ray(): void {
    const bit = Math.floor(Math.random() * 65536); this.hooks.send({ t: 'flip', what: 'ram', bit });
    this.story.innerHTML = `<h3>A cosmic ray</h3><p>Long ago a star exploded, and today a splinter of it hit bit ${bit.toLocaleString('en')} of the memory and flipped it. This really happens to computers, only not as often as you can press this button.</p>`;
  }
  mend(): void {
    for (const w of this.wounds) { w.el.remove(); this.inner.break(w.inst, w.fet, 'ok'); }
    this.wounds.length = 0; this.apply(); this.story.innerHTML = '<h3>All mended</h3><p>If the game is still confused, start it again from Games. The chip is fine now, but its memory may not be.</p>';
  }
  show(on: boolean): void { this.panel.hidden = !on; }
  /** What has been cut, and a way to cut it again. */
  get list(): [number, number][] { return this.wounds.map((w) => [w.inst, w.fet]); }
  cut(inst: number, fet: number): void { const f = this.logic.includes(inst) ? this.find.fets(inst)[fet] : undefined; if (f && !this.wounds.some((w) => w.inst === inst && w.fet === fet)) this.toggle(f); }
  get cuts(): number { return this.wounds.length; }
  update(): void {
    for (const w of this.wounds) { const p = this.hooks.project(w.x, w.y); w.el.style.display = p ? '' : 'none'; if (p) w.el.style.transform = `translate(${p.x}px, ${p.y}px)`; }
  }
}
