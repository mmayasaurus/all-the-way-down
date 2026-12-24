import './style.css';
import type { SimFrame } from '../sim/messages.ts';
import { apart } from './apart.ts';

/** The words and controls around the edges. */

/** Seen from above, swimming down. Legs are separate so that they can paddle. */
export const TURTLE = `<svg viewBox="-16 -16 32 32" aria-hidden="true"><g class="legs" fill="#7fcf6a" stroke="#1c4a35" stroke-width="1.1">
<ellipse class="l1" cx="-8.5" cy="7" rx="5" ry="2.6" transform="rotate(40 -8.5 7)"/><ellipse class="l2" cx="8.5" cy="7" rx="5" ry="2.6" transform="rotate(-40 8.5 7)"/>
<ellipse class="l3" cx="-7.4" cy="-7.6" rx="3.8" ry="2.2" transform="rotate(-38 -7.4 -7.6)"/><ellipse class="l4" cx="7.4" cy="-7.6" rx="3.8" ry="2.2" transform="rotate(38 7.4 -7.6)"/></g>
<path d="M-1.2 -10 L0 -13.4 L1.2 -10z" fill="#7fcf6a" stroke="#1c4a35"/><ellipse cx="0" cy="11.4" rx="3.5" ry="3.9" fill="#7fcf6a" stroke="#1c4a35" stroke-width="1.1"/>
<circle cx="-1.5" cy="12.8" r=".75" fill="#12261c"/><circle cx="1.5" cy="12.8" r=".75" fill="#12261c"/>
<ellipse cx="0" cy="0" rx="8.6" ry="9.8" fill="#2f8f7e" stroke="#14433a" stroke-width="1.2"/><path d="M0 -4.6L4 -2.2V2.6L0 5L-4 2.6V-2.2z" fill="#f7b63f" stroke="#14433a" stroke-width="1"/>
<path d="M0 -4.6V-9.6M4 -2.2L8 -4.4M4 2.6L8 4.6M0 5V9.7M-4 2.6L-8 4.6M-4 -2.2L-8 -4.4" stroke="#14433a" stroke-width="1" fill="none"/></svg>`;

/** Safari forgets a click if the words on the button are written again while it is held down, even if they are the same words. */
const label = (b: HTMLElement, text: string) => {
  if (b.textContent !== text) b.textContent = text;
};
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, html = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  e.innerHTML = html;
  return e;
};

export interface Words {
  title: string;
  body: string;
  /** live inputs and outputs of the gate being described */ pins?: { name: string; on: boolean; out: boolean }[];
}
export interface Mark {
  width: number;
  label: string;
}
/** Things of about the size you are looking at. `width` is how much fits across the view, in metres. */
export const MARKS: Mark[] = [
  { width: 0.1, label: '10 cm' },
  { width: 1e-2, label: '1 cm' },
  { width: 1e-3, label: '1 mm' },
  { width: 1e-4, label: '100 µm' },
  { width: 1e-5, label: '10 µm' },
  { width: 1e-6, label: '1 µm' },
  { width: 1e-7, label: '100 nm' },
  { width: 1e-8, label: '10 nm' },
  { width: 1e-9, label: '1 nm' },
];
/** For a sense of scale: things that would just fit across the view. */
const LIKE: [number, string][] = [
  [2.4e-2, 'a coin'],
  [6e-3, 'a grain of rice'],
  [1.2e-3, 'a pinhead'],
  [2e-4, 'a full stop'],
  [7e-5, 'a hair’s width'],
  [8e-6, 'a blood cell'],
  [1.6e-6, 'a bacterium'],
  [1e-7, 'a virus'],
  [2.4e-8, 'a ribosome'],
  [2.2e-9, 'a strand of DNA'],
  [4.6e-10, 'two atoms of silicon'],
];
const TOP = Math.log10(0.4),
  BOTTOM = Math.log10(5e-10);

export type ToolName = 'games' | 'break' | 'fix' | 'code' | 'sound' | 'tour' | 'about';
export interface HudHooks {
  /** go to where the view is this many metres high */ fly(height: number): void;
  home(): void;
  tool(name: ToolName, on: boolean): void;
  pause(): void;
  step(): void;
  /** run at full speed whatever the depth */ rush(): void;
  rewind(on: boolean): void;
}

export class Hud {
  readonly root = el('main', 'hud');
  private readonly tools = new Map<ToolName, HTMLButtonElement>();
  private readonly name = el('h1', 'name', 'All the way down');
  private readonly words = el('div', 'words');
  private readonly title = el('h2', '');
  private readonly body = el('p', '');
  private readonly pins = el('div', 'pins');
  private readonly source = el('div', 'source');
  private readonly tallyEl = el('div', 'tally');
  private readonly paceText = el('span', '');
  private readonly pauseBtn = el('button', '', 'Pause');
  private readonly stepBtn = el('button', '', 'One tick');
  private readonly rushBtn = el('button', '', 'Full speed');
  private readonly backBtn = el('button', '', 'Rewind');
  private readonly marks: [Mark, HTMLButtonElement][] = [];
  private readonly turtle = el('div', 'turtle', TURTLE);
  private readonly like = el('div', 'like');
  readonly mini = el('button', 'mini');
  private readonly miniText = el('span', '', 'Back up');
  private readonly ourName = el('small', '');
  private readonly itsName = el('small', '');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly ctx2: CanvasRenderingContext2D;
  private readonly image = new ImageData(128, 128);
  private readonly hintEl = el('div', 'hint');
  readonly tag = el('div', 'tag');
  private next: Words = { title: '', body: '' };
  private shown = '';
  private since = 0;
  private paddle = 0;
  /** the browser's own bars take on the colour of the page */
  private sky = -1;
  private readonly theme = document.querySelector('meta[name=theme-color]');
  private wasAt = 0;

  constructor(parent: HTMLElement, hooks: HudHooks) {
    this.name.style.margin = '0';
    const tools = el('div', 'tools');
    for (const [id, label, toggle] of [
      ['games', 'Games', true],
      ['break', 'Break', true],
      ['fix', 'Fix', true],
      ['code', 'Code', true],
      ['sound', 'Sound', true],
      ['tour', 'Tour', true],
      ['about', 'About', true],
    ] as const) {
      const b = el('button', `tool-${id}`, label);
      if (toggle) b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        const on = b.getAttribute('aria-pressed') !== 'true';
        this.press(id, on);
        hooks.tool(id, on);
      });
      this.tools.set(id, b);
      tools.append(b);
    }
    const cap = el('div', 'caption'),
      pace = el('div', 'pace');
    this.pauseBtn.addEventListener('click', () => hooks.pause());
    this.stepBtn.addEventListener('click', () => hooks.step());
    this.rushBtn.addEventListener('click', () => hooks.rush());
    this.backBtn.title = 'Hold to run time backwards';
    const back = (on: boolean) => (e: Event) => {
      if (on) e.preventDefault();
      hooks.rewind(on);
    };
    this.backBtn.addEventListener('pointerdown', back(true));
    for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) this.backBtn.addEventListener(t, back(false));
    this.backBtn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        hooks.rewind(true);
      }
    });
    this.backBtn.addEventListener('keyup', back(false));
    pace.append(this.paceText, this.pauseBtn, this.backBtn, this.rushBtn, this.stepBtn);
    this.stepBtn.hidden = true;
    this.words.append(this.title, this.body);
    this.source.hidden = true;
    this.tallyEl.hidden = true;
    cap.append(this.words, this.pins, this.tallyEl, this.source, pace);
    this.words.setAttribute('aria-live', 'polite');
    const gauge = el('nav', 'gauge');
    gauge.setAttribute('aria-label', 'Depth');
    gauge.append(el('div', 'rail'));
    for (const m of MARKS) {
      const b = el('button', 'mark', m.label);
      b.style.top = `${this.at(m.width) * 100}%`;
      b.addEventListener('click', () => hooks.fly(m.width));
      gauge.append(b);
      this.marks.push([m, b]);
    }
    gauge.append(this.turtle, this.like);
    // Ours, and for one of the tours, the other one.
    const small = (cls: string, text: HTMLElement) => {
      const f = el('div', cls),
        c = el('canvas', '');
      c.width = c.height = 128;
      f.append(c, text);
      this.mini.append(f);
      return c.getContext('2d')!;
    };
    this.ctx2 = small('other', this.itsName);
    this.ctx = small('mine', this.ourName);
    this.mini.append(this.miniText);
    this.mini.addEventListener('click', () => hooks.home());
    this.mini.title = 'Go back up';
    this.root.append(el('div', 'shade'), this.name, tools, cap, gauge, this.mini, this.hintEl, this.tag);
    this.hintEl.classList.add('off');
    this.tag.append(this.tagText, this.scope);
    this.scope.hidden = true;
    parent.append(this.root);
  }
  private at(width: number): number {
    return (TOP - Math.log10(width)) / (TOP - BOTTOM);
  }

  /** Tools that are switched on. */
  open(): ToolName[] {
    return [...this.tools].filter(([, b]) => b.getAttribute('aria-pressed') === 'true').map(([id]) => id);
  }
  click(id: ToolName): void {
    this.tools.get(id)?.click();
  }
  focus(id: ToolName): void {
    this.tools.get(id)?.focus({ preventScroll: true });
  }
  press(id: ToolName, on: boolean): void {
    this.tools.get(id)?.setAttribute('aria-pressed', String(on));
  }
  hint(text: string | undefined, long = false): void {
    if (text) {
      this.hintEl.textContent = text;
      this.hintEl.classList.toggle('long', long);
    }
    this.hintEl.classList.toggle('off', !text);
  }
  say(w: Words): void {
    this.next = w;
    const p = w.pins ?? [],
      key = p.map((q) => q.name + (q.out ? '>' : '')).join();
    this.pins.hidden = !p.length;
    if (key !== this.pinKey) {
      this.pinKey = key;
      this.pins.replaceChildren(
        ...p.map((q) => {
          const e = el('span', q.out ? 'pin out' : 'pin');
          e.append(q.name, el('b', ''));
          return e;
        }),
      );
    }
    p.forEach((q, i) => {
      const e = this.pins.children[i];
      e.classList.toggle('on', q.on);
      e.lastElementChild!.textContent = q.on ? '1' : '0';
    });
  }
  private pinKey = '';
  /** The line of the game that all of this is in aid of. */
  running(line: { what: string; code: string } | undefined): void {
    this.source.hidden = !line;
    const key = line ? line.what + line.code : '';
    if (!line || key === this.source.title) return;
    this.source.title = key;
    this.source.replaceChildren(line.what);
    if (line.code) {
      const c = el('code', '');
      c.textContent = line.code;
      this.source.append(c);
    }
  }

  update(now: number, width: number, farWidth: number, day: number, pace: string, paused: boolean, rushing: boolean, slow: boolean): void {
    const s = document.documentElement.style,
      d = Math.round(day * 50) / 50,
      deep = Math.min(1, Math.max(0, (TOP - Math.log10(width)) / 4.6));
    if (d !== this.sky) {
      this.sky = d;
      const c = `rgb(${[
        [7, 207],
        [13, 232],
        [20, 230],
      ]
        .map(([a, b]) => Math.round(a + (b - a) * d))
        .join(' ')})`;
      for (const e of [document.documentElement, document.body, document.querySelector<HTMLElement>('.world')])
        if (e) e.style.backgroundColor = c;
      this.theme?.setAttribute('content', c);
    }
    s.setProperty('--day', String(d));
    s.setProperty(
      '--ink-day-share',
      String(Math.round(20 * Math.min(1, Math.max(0, Math.min((d - 0.5) * 5, (farWidth - 0.085) / 0.045)))) / 20),
    ); // light words while the dark shell is behind them
    s.setProperty('--casual', String(Math.round((1 - deep) * 20) / 20));
    s.setProperty('--mono', String(Math.round(Math.max(0, deep - 0.55) * 22) / 20));
    this.name.style.opacity = width > 0.05 ? '1' : '0.0';
    const at = Math.min(1, Math.max(0, this.at(width)));
    this.turtle.style.top = `${at * 100}%`;
    const like = LIKE.find(([w]) => Math.abs(Math.log10(w / width)) < 0.13);
    if (like && this.like.textContent !== like[1]) this.like.textContent = like[1];
    this.like.classList.toggle('on', !!like);
    this.like.style.top = `${at * 100}%`;
    const v = at - this.wasAt;
    this.wasAt = at;
    this.paddle += Math.min(0.5, Math.abs(v) * 90) + 0.012;
    const swing = Math.sin(this.paddle) * 24,
      legs = this.turtle.querySelectorAll('ellipse');
    [
      [40, -8.5, 7],
      [-40, 8.5, 7],
      [-38, -7.4, -7.6],
      [38, 7.4, -7.6],
    ].forEach(([a, x, y], i) =>
      legs[i].setAttribute('transform', `rotate(${a + (i % 2 ? -1 : 1) * swing * (i < 2 ? 1 : -0.7)} ${x} ${y})`),
    );
    this.turtle.style.transform = v < -1e-4 ? 'rotate(180deg)' : 'none';
    for (const [m, b] of this.marks) b.classList.toggle('here', Math.abs(Math.log10(m.width / width)) < 0.5);
    if (this.paceText.textContent !== pace) this.paceText.textContent = pace;
    label(this.pauseBtn, paused ? 'Play' : 'Pause');
    this.stepBtn.hidden = !paused;
    this.rushBtn.hidden = paused || !(slow || rushing);
    label(this.rushBtn, rushing ? 'Slow down' : 'Full speed');
    this.backBtn.hidden = paused || (slow && !rushing);
    const key = this.next.title + this.next.body;
    if (key !== this.shown && now - this.since > 420) {
      const first = !this.shown;
      this.shown = key;
      this.since = now;
      const w = this.next;
      this.words.classList.add('off');
      setTimeout(
        () => {
          this.title.textContent = w.title;
          this.body.textContent = w.body;
          this.words.classList.remove('off');
        },
        first ? 0 : 200,
      );
    }
  }
  private readonly tagText = el('span', '');
  private tagHtml = '';
  private readonly scope = el('canvas', 'scope');
  private drawn = 0;
  /** What a wire has been doing lately, as on an oscilloscope. At full speed, a fresh look five times a second is plenty. */
  private draw(t: Uint8Array, steady: boolean): void {
    const now = performance.now();
    if (!steady && now - this.drawn < 200) return;
    this.drawn = now;
    const k = 2,
      w = 196,
      h = 26,
      c = this.scope,
      g = c.getContext('2d')!,
      step = w / 64,
      n = Math.min(64, t.length);
    if (c.width !== w * k) {
      c.width = w * k;
      c.height = h * k;
    }
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    g.strokeStyle = '#ffb45e';
    g.lineWidth = 1.6;
    g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const y = t[t.length - n + i] ? 4 : h - 4,
        x = w - (n - i) * step;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
      g.lineTo(x + step, y);
    }
    g.stroke();
  }
  /** The small copy of the game, for when the real screen is out of sight. */
  screen(f: SimFrame, on: boolean, home: boolean, names: [ours: string, its: string]): void {
    this.mini.classList.toggle('on', on);
    this.mini.classList.toggle('two', !!f.other);
    this.mini.classList.toggle('lone', !!f.other && home);
    if (!on) return;
    this.paint(this.ctx, f);
    if (!f.other) return;
    this.paint(this.ctx2, f.other);
    [this.ourName.textContent, this.itsName.textContent] = names;
  }
  private paint(to: CanvasRenderingContext2D, { px, palette }: { px: Uint8Array; palette: Uint16Array }): void {
    const d = new Uint32Array(this.image.data.buffer),
      pal = Array.from(palette, (c) => 0xff000000 | (((c & 15) * 17) << 16) | ((((c >> 4) & 15) * 17) << 8) | ((c >> 8) * 17));
    for (let i = 0; i < d.length; i++) d[i] = pal[px[i]];
    to.putImageData(this.image, 0, 0);
  }
  /** How far apart two consoles are. */
  tally(other: SimFrame['other'], note: string): void {
    this.tallyEl.hidden = !other;
    if (!other) return;
    const text = `${apart(other)}${note ? `<i>${note}</i>` : ''}`;
    if (this.tallyEl.innerHTML !== text) this.tallyEl.innerHTML = text;
  }
  label(html: string | undefined, x = 0, y = 0, trace?: Uint8Array, steady = true): void {
    this.tag.classList.toggle('on', !!html);
    if (!html) return;
    if (this.tagHtml !== html) {
      this.tagHtml = html;
      this.tagText.innerHTML = html;
    }
    this.scope.hidden = !trace;
    if (trace) this.draw(trace, steady);
    const w = this.tag.offsetWidth;
    this.tag.style.transform = `translate(${Math.round(Math.min(innerWidth - w - 8, Math.max(8, x)))}px, ${Math.round(Math.min(innerHeight - 40, y))}px)`;
  }
}
