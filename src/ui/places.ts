import type { Finder } from '../data/find.ts';
import type { Layout } from '../data/layout.ts';
import { pads } from '../data/pads.ts';
import type { Chip } from '../sim/chip.ts';

/** Names on the map: the parts of the chip, shown when you are high enough to see them whole. */

interface Name {
  el: HTMLElement;
  x: number;
  y: number;
  from: number;
  to: number;
  w: number;
}
const LABELS: Record<string, string> = {
  'u_core.u_regs': 'registers',
  'u_core.u_alu': 'adder',
  'u_core.u_shift': 'shifter',
  'u_core.u_mul': 'multiplier',
  'u_core.u_pc': 'program counter',
  'u_core.u_decode': 'decoder',
  'u_core.u_lsu': 'load and store',
  u_painter: 'painter',
  u_sound: 'sound',
  u_timer: 'timer',
  u_loader: 'loader',
  u_keys: 'buttons',
  u_ram: 'memory controller',
};
const PINS: Record<string, string> = {
  key: 'button',
  lcd_d: 'colour',
  lcd_op: 'screen',
  audio: 'sound',
  cart_cs_n: 'cartridge',
  cart_sck: 'cartridge',
  cart_mosi: 'cartridge',
  cart_miso: 'cartridge',
  clk: 'clock',
  rst_n: 'reset',
  heart: 'heartbeat',
  halted: 'crash light',
};

export class PlaceNames {
  private readonly layer = document.createElement('div');
  private readonly names: Name[] = [];

  constructor(parent: HTMLElement, chip: Chip, layout: Layout, find: Finder) {
    this.layer.className = 'names';
    parent.append(this.layer);
    const add = (text: string, x: number, y: number, from: number, to: number, cls = '') => {
      const el = document.createElement('span');
      el.textContent = text;
      el.className = cls;
      this.layer.append(el);
      this.names.push({ el, x, y, from, to, w: 0 });
    };
    // A part's name goes where most of its gates are.
    const at = new Map<number, [number[], number[]]>(),
      n = layout.get('instType').length;
    for (let i = 0; i < n; i++) {
      const c = find.chipCell(i);
      if (!c) continue;
      const b = find.cellBox(i),
        v = at.get(c.m) ?? at.set(c.m, [[], []]).get(c.m)!;
      v[0].push(b[0]);
      v[1].push(b[1]);
    }
    const mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
    chip.modules.forEach((m, i) => {
      const v = at.get(i);
      if (v && LABELS[m] && v[0].length > 20) add(LABELS[m], mid(v[0]), mid(v[1]), v[0].length > 300 ? 1.7e-3 : 1.15e-3, 1.6e-4);
    });
    layout.head.blocks.forEach((b, i) => {
      const k = chip.cells[b.cell].n.slice(-1);
      void i;
      add(`memory, ${Number(k) * 2} to ${Number(k) * 2 + 2} KB`, b.x / 5 + b.w / 10, b.y / 5 + b.h / 10, 4.2e-3, 5e-4, 'big');
    });
    for (const p of pads(layout)) {
      const name =
        p.cell < 0
          ? 'power'
          : (() => {
              const k = chip.cells[p.cell].n.slice(3);
              return PINS[k] ?? PINS[k.replace(/\d+$/, '')] ?? k;
            })();
      add(name, p.x, p.y, 1.3e-3, 1.2e-4, 'pad');
    }
  }
  /** Where the part with this name is, in layout units. */
  where(name: string): { x: number; y: number } | undefined {
    return this.names.find((n) => n.el.textContent === name);
  }
  private kept: [number, number, number, number][] = [];
  private keptAt = 0;
  /** Nor do they cover the words and buttons. */
  private keepOut(): [number, number, number, number][] {
    if (performance.now() - this.keptAt > 400) {
      this.keptAt = performance.now();
      this.kept = [...document.querySelectorAll('.caption, .gauge, .mini.on, .tools, .panel:not([hidden])')].map((e) => {
        const r = e.getBoundingClientRect();
        return [r.left - 6, r.top - 6, r.right + 6, r.bottom + 6];
      });
    }
    return this.kept;
  }
  update(dist: number, project: (x: number, y: number) => { x: number; y: number } | undefined, on: boolean): void {
    this.layer.style.display = on && dist < 4.6e-3 && dist > 1e-4 ? '' : 'none';
    if (this.layer.style.display) return;
    // Names never overlap: the first to claim a spot keeps it.
    const taken: [number, number, number, number][] = [...this.keepOut()];
    for (const n of this.names) {
      const a = Math.min(1, Math.max(0, Math.log(n.from / dist) * 5)) * Math.min(1, Math.max(0, Math.log(dist / n.to) * 4)),
        p = a > 0.02 ? project(n.x, n.y) : undefined;
      if (!p) {
        n.el.style.opacity = '0';
        continue;
      }
      if (!n.w) n.w = n.el.offsetWidth;
      const box: [number, number, number, number] = [p.x - n.w / 2 - 5, p.y - 13, p.x + n.w / 2 + 5, p.y + 13],
        clash = taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
      if (!clash) taken.push(box);
      n.el.style.opacity = String(clash ? 0 : a);
      n.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }
}
