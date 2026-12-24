import type { Finder } from '../data/find.ts';
import { JOBS, type Job } from '../games/jobs.ts';
import { type Chip, drivers } from '../sim/chip.ts';
import type { SimFrame, ToSim } from '../sim/messages.ts';
import type { Inner } from '../world/inner.ts';
import { blockOf, withArticle, wordsFor } from './words.ts';

/**
 * The repair shop. Somebody brings in a console with one transistor cut, and the visitor has to find it. The way to do that is the way
 * it is really done: run it next to one that works, stop at the first thing it gets wrong, and follow that back to where it starts.
 */

export interface RepairHooks {
  send(m: ToSim): void;
  /** put this game in the console, and call `begin` once it has been running for a while */
  bench(j: Job, n: number): void;
  /** stop time, or let it go on */
  freeze(on: boolean): void;
  /** look at these wires, all of them at once */
  frame(wires: number[]): void;
  /** go and look at this gate */
  visit(inst: number): void;
  /** go down to this transistor and mark it as cut */
  reveal(cut: [number, number]): void;
  /** the chip is whole again: step back and enjoy it. `fresh`: the game needs to start again */
  mended(fresh: boolean): void;
  /** the console has left the shop */
  leave(): void;
  /** the shop is closed: the visitor gets back what was in the console before. `broken`: the game there has gone wrong */
  close(broken: boolean): void;
  transistors: number;
}
type State = 'idle' | 'arriving' | 'running' | 'looking' | 'stopped' | 'found' | 'done';
const el = (tag: string, cls = '') => {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
};
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The numbers of the consoles that this visitor has mended, kept in their own browser. */
class Ledger {
  private readonly done = new Set<number>();
  constructor() {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem('mended') ?? '[]');
      if (Array.isArray(kept)) for (const n of kept) if (Number.isInteger(n) && n > 0 && n <= JOBS.length) this.done.add(n as number);
    } catch {
      /* no storage, or something else is in it: start afresh */
    }
  }
  add(n: number): void {
    this.done.add(n);
    try {
      localStorage.setItem('mended', JSON.stringify([...this.done].sort((a, b) => a - b)));
    } catch {
      /* then it is only remembered until they leave */
    }
  }
  get size(): number {
    return this.done.size;
  }
  /** How many others are still waiting, apart from number `n`. */
  waiting(n: number): number {
    return JOBS.length - this.done.size - (this.done.has(n) ? 0 : 1);
  }
  /** The next one in line after number `n` that has not been mended; 0 if there is none. */
  after(n: number): number {
    for (let i = 0; i < JOBS.length; i++) {
      const k = ((n + i) % JOBS.length) + 1;
      if (!this.done.has(k)) return k;
    }
    return 0;
  }
}

export class Repair {
  private readonly ledger = new Ledger();
  readonly panel = el('section', 'panel breaker repair');
  private readonly story = el('div', 'story');
  private readonly verdict = el('p', 'verdict');
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly chip: Chip;
  private readonly find: Finder;
  private readonly inner: Inner;
  private readonly hooks: RepairHooks;
  private state: State = 'idle';
  private job: Job | undefined;
  private n = 0;
  private began = 0;
  private took = 0;
  private guesses = 0;
  private hints = 0;
  /** the last console went back unmended */
  private left = false;
  /** the gate in the middle of the view, and whether somebody is steering with the keyboard, and has no other way to point at it */
  private middle = -1;
  private typing = false;
  /** a wire that goes into the last gate they looked at, and is already wrong */
  private trail = -1;
  private frame: SimFrame | undefined;
  private readonly source: ReturnType<typeof drivers>;
  /** chip cell -> where it is placed */
  private readonly placed: Map<number, number>;
  private gaveUp = false;
  private clean = false;
  private lands: number[] = [];

  constructor(parent: HTMLElement, chip: Chip, find: Finder, inner: Inner, insts: number, hooks: RepairHooks) {
    this.chip = chip;
    this.find = find;
    this.inner = inner;
    this.hooks = hooks;
    this.source = drivers(chip);
    this.placed = new Map(Array.from({ length: insts }, (_, i) => [find.chipCellIndex(i), i] as const).filter(([c]) => c >= 0));
    const row = el('div', 'row'),
      btn = (id: string, label: string, f: () => void) => {
        const b = el('button') as HTMLButtonElement;
        b.textContent = label;
        b.addEventListener('click', (e) => {
          this.keys = e.detail === 0;
          f();
        });
        this.buttons.set(id, b);
        row.append(b);
        return b;
      };
    btn('next', 'Next in line', () => this.take(this.left ? this.n : this.ledger.after(this.n) || (this.n % JOBS.length) + 1));
    btn('stop', 'Stop at the first mistake', () => {
      this.set('looking');
      hooks.freeze(true);
      hooks.send({ t: 'first' });
    });
    btn('mend', 'Mend it', () => this.mend());
    btn('follow', 'Follow it back', () => this.follow());
    btn('this', 'This one', () => this.pick(this.middle, this.now));
    btn('where', 'Show me where', () => hooks.frame(this.lands));
    btn('run', 'Let it run', () => {
      this.clean = false;
      hooks.freeze(false);
      this.set('running');
    });
    btn('up', 'Give up', () => {
      this.gaveUp = true;
      this.found();
    });
    const copy = btn('copy', 'Copy result', () => {
      const back = (t: string) => {
        copy.textContent = t;
        setTimeout(() => {
          copy.textContent = 'Copy result';
        }, 1800);
      };
      navigator.clipboard.writeText(this.result()).then(
        () => back('Copied'),
        () => {
          history.replaceState(null, '', `#fix=${this.n}`);
          back('It is in the address bar');
        },
      );
    });
    // Whoever has gone back to playing, or to the mouse, does not want a button to jump under their fingers.
    window.addEventListener('keydown', (e) => {
      if (['Tab', 'Enter', 'Escape'].includes(e.key)) return;
      if (!this.panel.contains(e.target as Node)) this.keys = false;
      this.typing = true;
    });
    window.addEventListener(
      'pointerdown',
      () => {
        this.keys = this.typing = false;
      },
      { capture: true },
    );
    this.verdict.setAttribute('role', 'status');
    this.panel.append(this.story, this.verdict, row);
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', 'Fix');
    parent.append(this.panel);
    this.set('idle');
  }

  /** There is a console on the bench. */
  get on(): boolean {
    return this.state !== 'idle' && this.state !== 'done';
  }
  /** Time is standing still at the first mistake, and whatever is wrong should be lit. */
  get lit(): boolean {
    return this.state === 'stopped';
  }
  show(on: boolean): void {
    this.panel.hidden = !on;
    if (on) return;
    const broken = this.on && this.state !== 'arriving';
    this.drop();
    this.set('idle');
    this.hooks.close(broken);
  }
  /** Which one is on the bench. */
  get number(): number {
    return this.on ? this.n : 0;
  }
  /** Every frame: the gate in the middle of the view, or -1, and what the chip is doing. */
  update(middle: number, frame: SimFrame | undefined): void {
    this.now = frame;
    if (this.state !== 'stopped' && this.state !== 'running') return;
    if (!this.typing || !this.find.chipCell(middle)?.p) middle = -1;
    const change = middle >= 0 !== this.middle >= 0;
    this.middle = middle;
    if (change) this.offer();
  }
  private now: SimFrame | undefined;

  /** Take in console number `n`, counting from 1. */
  take(n: number): void {
    const job = JOBS[n - 1];
    if (!job) return;
    this.drop();
    this.hooks.bench(job, n);
    this.job = job;
    this.n = n;
    this.guesses = this.hints = 0;
    this.gaveUp = this.clean = this.left = false;
    this.set('arriving');
  }
  /** The game is running. Now it breaks. */
  begin(): void {
    if (!this.job) return;
    this.hooks.send({ t: 'whatif', alone: 0, healthy: true });
    this.inner.break(...this.job.cut, 'cut');
    this.hooks.send({ t: 'faults', list: this.inner.faults() });
    this.began = performance.now();
    this.set('running');
  }
  /** Something else is happening to the console. Give this one back, unmended. */
  drop(): void {
    if (!this.on || !this.job) return;
    const { job, state } = this;
    this.state = 'idle';
    this.job = undefined;
    this.left = state !== 'found';
    if (state !== 'arriving') {
      this.inner.break(...job.cut, 'ok');
      this.hooks.send({ t: 'faults', list: [] });
    }
    this.hooks.freeze(false);
    this.hooks.leave();
    this.set('idle');
  }

  /** The simulator has stopped at the first mistake. */
  there(ticks: number, lands: number[]): void {
    if (this.state !== 'looking') return;
    if (!lands.length) {
      this.hooks.freeze(false);
      this.set('running');
      this.say('It has not put a foot wrong yet. Give it a moment, and try again.');
      return;
    }
    this.lands = lands;
    this.clean = true;
    this.ticks = ticks;
    this.set('stopped');
    this.hooks.frame(lands);
  }
  private ticks = 0;

  /** The visitor points at a gate and says: this one. */
  pick(inst: number, frame: SimFrame | undefined): void {
    const c = this.find.chipCell(inst);
    if (!c || !this.job || this.state === 'arriving' || this.state === 'found') return;
    if (this.find.chipCellIndex(this.job.cut[0]) === this.find.chipCellIndex(inst)) {
      this.found();
      return;
    }
    this.guesses++;
    this.frame = frame;
    const inputs = this.wrong(inst, 'i'),
      outputs = this.wrong(inst, 'o'),
      name = withArticle(wordsFor(this.chip, c).name);
    this.trail = -1;
    if (this.state !== 'stopped') this.say('Not that one. Things are moving too fast to see much: stop at the first mistake.');
    else if (inputs.length) {
      this.trail = inputs[0];
      this.say(
        outputs.length
          ? `This is ${name}, and it is doing its job: ${inputs.length > 1 ? `${inputs.length} of its inputs are` : 'one of its inputs is'} already wrong. Where does that come from?`
          : `This is ${name}. Something wrong goes in, but what comes out is still right. Where does the mistake come from?`,
      );
    } else this.say(`This is ${name}, and there is nothing wrong with it. What goes in is right, and so is what comes out.`);
    this.offer();
  }
  /** The wires on this side of a gate that would say something else in a healthy chip. */
  private wrong(inst: number, way: 'i' | 'o'): number[] {
    const c = this.find.chipCell(inst),
      odd = this.frame?.other?.odd;
    if (!c?.p || !odd) return [];
    return this.chip.types[c.t].pins.flatMap(([, d], k) => (d === way && c.p![k] >= 0 && odd[c.p![k]] > 127 ? [c.p![k]] : []));
  }
  /** A hint: go to the gate that the wrong input comes from, and see what goes into that. */
  private follow(): void {
    const from = this.source[this.trail]?.[0],
      inst = from === undefined ? undefined : this.placed.get(from);
    if (inst === undefined) return;
    this.hints++;
    const inputs = this.wrong(inst, 'i'),
      name = withArticle(wordsFor(this.chip, this.chip.cells[from!]).name);
    this.trail = inputs[0] ?? -1;
    this.hooks.visit(inst);
    this.say(
      inputs.length
        ? `It comes from ${name}, and that is only passing it on. Something wrong goes into this one too.`
        : `It comes from ${name}. Everything that goes into this one is right.`,
    );
    this.offer();
  }
  private say(text: string): void {
    this.verdict.textContent = text;
  }
  private found(): void {
    if (!this.job) return;
    this.took = (performance.now() - this.began) / 1000;
    this.hooks.freeze(true);
    this.inner.break(...this.job.cut, 'ok');
    this.set('found');
    this.hooks.reveal(this.job.cut);
  }
  private mend(): void {
    const { clean } = this;
    if (!this.gaveUp) this.ledger.add(this.n); // one that they gave up on stays in line
    this.state = 'done';
    this.job = undefined;
    this.hooks.freeze(false);
    this.hooks.mended(!clean);
    this.set('done');
  }

  private get score(): string {
    const { guesses, hints } = this,
      costs = [guesses && count(guesses, 'wrong guess', 'wrong guesses'), hints && count(hints, 'hint')].filter(Boolean).join(' and ');
    return `${clock(this.took)}, ${costs ? `with ${costs}` : 'first try'}`;
  }
  private result(): string {
    return `Console no. ${this.n}: “${JOBS[this.n - 1].says}”\nI found the broken transistor, 1 of ${this.hooks.transistors.toLocaleString('en')}, in ${this.score}.\n${location.origin}${location.pathname}#fix=${this.n}`;
  }

  private keys = false;
  private set(state: State): void {
    this.state = state;
    this.trail = -1;
    const { job, n, ledger } = this,
      h = (title: string, text: string) => {
        this.story.innerHTML = `<h2>${title}</h2><p>${text}</p>`;
      };
    const all = this.hooks.transistors.toLocaleString('en');
    this.say('');
    if (state === 'idle')
      h(
        'The repair shop',
        `People bring in consoles that have gone wrong. In each of them, one transistor is cut, out of the ${all} in its gates. Find it, and mend it.${ledger.size ? ` You have mended ${ledger.size} of ${JOBS.length} so far.` : ''}`,
      );
    if (state === 'arriving' && job) h(`“${job.says}”`, `Console no. ${n}. It always starts well. Give it a moment.`);
    if (state === 'running' && job)
      h(
        `“${job.says}”`,
        `Console no. ${n}, next to one that works. One mistake leads to another, so do not chase them all. Find the first.`,
      );
    if (state === 'looking') h('The first mistake', 'Going back to when they were still the same...');
    if (state === 'stopped') {
      const w = this.lands.length;
      h(
        'The first mistake',
        `Time stands still. ${w === 1 ? 'One wire is wrong, and it is lit. Go down to the gate that it comes from' : `${count(w, 'wire')} are wrong, and they are lit. Follow them back to the gate where they start`}. What goes into it is right, and what comes out is wrong. Tap it.`,
      );
    }
    if (state === 'found' && job) {
      const c = this.find.chipCell(job.cut[0])!,
        what = `${withArticle(wordsFor(this.chip, c).name)} in ${blockOf(this.chip, c.m)[0]}`;
      h(
        this.gaveUp ? 'Here it is' : 'That is the one',
        `It is ${what}. One of its transistors is cut, and that is all that was wrong.${this.clean ? ` The first mistake came ${this.ticks < 2 ? 'at once' : `${count(this.ticks, 'tick')} later`}.` : ''}`,
      );
    }
    const waiting = ledger.waiting(n);
    if (state === 'done')
      h(
        this.gaveUp ? 'As good as new' : `Mended in ${this.score}`,
        `Console no. ${n} is going home. ${waiting ? `There ${waiting === 1 ? 'is one' : `are ${waiting}`} more in line.` : 'It was the last one. You can go home too.'}`,
      );
    this.buttons.get('next')!.textContent =
      state !== 'idle'
        ? 'Next in line'
        : !n
          ? ledger.size && ledger.after(0)
            ? `Take no. ${ledger.after(0)}`
            : 'Take the first one'
          : this.left
            ? `Back to no. ${n}`
            : 'Next in line';
    this.offer();
  }
  /** Put out the buttons that make sense now. */
  private offer(): void {
    const { state } = this,
      at = this.middle >= 0 ? ['this'] : [],
      shown: Record<State, string[]> = {
        idle: ['next'],
        arriving: [],
        running: ['stop', ...at, 'up'],
        looking: [],
        stopped: [...(this.trail >= 0 ? ['follow'] : []), 'where', ...at, 'run', 'up'],
        found: ['mend'],
        done: [...(this.ledger.waiting(this.n) ? ['next'] : []), ...(this.gaveUp ? [] : ['copy'])],
      };
    // The most likely next step comes first, and stands out. Whoever works with the keyboard is taken along.
    const main = this.buttons.get(shown[state][0]);
    if (main) main.parentElement!.prepend(main);
    for (const [id, b] of this.buttons) b.hidden = !shown[state].includes(id);
    if (main && this.keys && !this.panel.hidden) {
      this.keys = false;
      main.focus({ preventScroll: true });
    }
  }
}
