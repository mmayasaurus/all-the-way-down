import type { Finder } from '../data/find.ts';
import { type Layout, UNIT_NM } from '../data/layout.ts';
import { pads } from '../data/pads.ts';
import { type Chip, drivers } from '../sim/chip.ts';
import type { SimFrame } from '../sim/messages.ts';
import type { Words } from '../ui/hud.ts';
import { type Dive, SHRINK } from './dive.ts';
import { DIE, MM, PCB, SCREEN, Z } from './places.ts';
import type { Rig } from './rig.ts';

/**
 * The guided tour: pick one dot on the screen and find out why it is the colour it is. The route is
 * worked out from the real wiring, from the dot to the wire, the pad, the flip-flop and the transistor.
 */

interface Stop { /** seconds from the start */ t: number; x: number; y: number; z: number; d: number; turn?: number; lean?: number; say?: Words; }

const smooth = (t: number) => t * t * (3 - 2 * t);
const NAMES: [string, number, number, number][] = [['black', 0, 0, 0], ['white', 255, 255, 255], ['red', 230, 50, 60], ['green', 80, 200, 80], ['blue', 40, 80, 200], ['yellow', 250, 225, 70], ['orange', 250, 150, 40], ['pink', 250, 130, 180], ['light blue', 60, 180, 230], ['brown', 130, 80, 50], ['grey', 150, 150, 150], ['purple', 120, 100, 170]];

export class Tour {
  private readonly stops: Stop[] = [];
  private t = 0;
  private words: Words | undefined;
  on = false;
  onEnd: (() => void) | undefined;
  private readonly rig: Rig;
  private readonly dive: Dive;
  private readonly chip: Chip;
  private readonly layout: Layout;
  private readonly find: Finder;

  constructor(rig: Rig, dive: Dive, chip: Chip, layout: Layout, find: Finder) { this.rig = rig; this.dive = dive; this.chip = chip; this.layout = layout; this.find = find; }

  /** The transistor that this whole trip leads to, in layout units: it drives a wire to the screen. */
  target(): { net: number; x: number; y: number; cell: [number, number]; pad: { x: number; y: number } } | undefined {
    const { chip, layout: L, find } = this, net = chip.ports.lcd_d.nets[3], drv = drivers(chip);
    // Walk back through the repeaters to the flip-flop that decides.
    let n = net, cell = -1;
    for (let hop = 0; hop < 12; hop++) { const d = drv[n]; if (!d) break; cell = d[0]; const c = chip.cells[cell], t = chip.types[c.t]; if (t.ff) break; const ins = t.pins.flatMap(([, w], i) => (w === 'i' ? [i] : [])); if (ins.length !== 1) break; n = c.p![ins[0]]; }
    const inst = L.get('instCell').indexOf(cell); if (inst < 0) return undefined;
    // Its output transistor: the widest one that pulls the output down.
    const c = chip.cells[cell], out = chip.types[c.t].pins.findIndex(([, w]) => w === 'o'), q = c.p![out];
    const f = find.fets(inst).filter((k) => !k.p && (k.s === q || k.d === q)).sort((a, b) => (b.y1 - b.y0) - (a.y1 - a.y0))[0] ?? find.fets(inst)[0], b = find.cellBox(inst);
    const pad = pads(L).find((k) => k.cell >= 0 && chip.cells[k.cell].n === 'io_lcd_d3') ?? { x: L.w / 2, y: L.h - 20000 };
    return { net, x: (f.x0 + f.x1) / 2, y: (f.y0 + f.y1) / 2, cell: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], pad };
  }

  start(past: SimFrame[], now: SimFrame): boolean {
    const T = this.target(); if (!T) return false;
    // A dot that is bright and holding still, as near the middle as possible.
    let best = -1, score = 1e9;
    for (let i = 0; i < 16384; i++) {
      const v = now.px[i]; if (past.some((f) => f.px[i] !== v)) continue;
      const c = now.palette[v], lum = (c >> 8) + (c >> 4 & 15) * 2 + (c & 15), d = Math.hypot((i & 127) - 64, (i >> 7) - 64) - lum * 1.2; if (lum > 22 && d < score) { score = d; best = i; }
    }
    if (best < 0) best = 64 * 128 + 64;      // nothing bright is holding still: any dot will do
    const c = now.palette[now.px[best]], rgb = [(c >> 8) * 17, (c >> 4 & 15) * 17, (c & 15) * 17], name = NAMES.map(([n, r, g, b]) => [n, Math.hypot(r - rgb[0], g - rgb[1], b - rgb[2])] as const).sort((a, b) => a[1] - b[1])[0][0];
    const lights = ['red', 'green', 'blue'].filter((_, i) => rgb[i] > 90), lit = lights.length === 3 ? 'All three are on' : lights.length ? `${lights.join(' and ')} ${lights.length > 1 ? 'are' : 'is'} on` : 'None of them is on';
    const P = SCREEN.size * MM / 128, px = SCREEN.x * MM + ((best & 127) - 63.5) * P, py = SCREEN.y * MM + (63.5 - (best >> 7)) * P, zs = Z.screen * MM;
    const U = UNIT_NM * 1e-9, L = this.layout, on = (x: number, y: number) => ({ x: DIE.x + (x - L.w / 2) * U, y: DIE.y + (y - L.h / 2) * U });
    const zd = (d: number) => DIE.z + this.dive.dieFocus(d), s = this.stops; s.length = 0; this.t = 0;
    const add = (dt: number, x: number, y: number, z: number, d: number, say?: Words, turn = 0, lean = 0) => { s.push({ t: (s[s.length - 1]?.t ?? 0) + dt, x, y, z, d, turn, lean, say }); };
    add(0, this.rig.target.x, this.rig.target.y, this.rig.target.z, this.rig.dist);
    add(2.2, 0, 0, 0, 0.42, { title: `Why is this dot ${name}?`, body: 'Pick one dot on the screen. We are going to follow it down until there is nothing left to follow.' });
    add(2.6, px * 0.6, py * 0.7, 0, 0.3);
    add(3.6, px, py, zs, 0.011, { title: 'One dot is three lights', body: `Red, green and blue. ${lit[0].toUpperCase() + lit.slice(1)}, and from up there that looks ${name}.` });
    add(4.2, px, py, zs, 0.0032);
    // Along the copper.
    const route = PCB.routes.find((r) => r.net === 'lcd_d3')!, chipEnd = Math.hypot(route.pts[0][0] - PCB.chip[0], route.pts[0][1] - PCB.chip[1]) < Math.hypot(route.pts[route.pts.length - 1][0] - PCB.chip[0], route.pts[route.pts.length - 1][1] - PCB.chip[1]);
    const pts = chipEnd ? [...route.pts].reverse() : route.pts, zb = Z.boardTop * MM;
    add(2.6, (px + pts[0][0] * MM) / 2, (py + pts[0][1] * MM) / 2, 0, 0.09, { title: 'The colour arrives on a wire', body: 'This strip of copper carries one bit of it. The screen looks at the wire once for every dot, up to a quarter of a million times a second.' }, 0.12);
    add(2.2, pts[0][0] * MM, pts[0][1] * MM, zb, 0.026, undefined, 0.2);
    pts.slice(1).forEach(([x, y], i) => { const [a, b] = pts[i], far = Math.hypot(x - a, y - b); if (far > 0.4) add(Math.max(0.35, far / 9), x * MM, y * MM, zb, 0.024, undefined, 0.2 - i * 0.03); });
    const pad = on(T.pad.x, T.pad.y);
    add(2.6, (pad.x + pts[pts.length - 1][0] * MM) / 2, (pad.y + pts[pts.length - 1][1] * MM) / 2, DIE.z, 0.021, { title: 'Into the chip', body: 'The copper stops at a leg of the chip. A gold wire carries the bit the last few millimetres, to a pad on the silicon.' });
    add(3.4, pad.x, pad.y, DIE.z, 0.0021);
    add(2.4, pad.x, pad.y, DIE.z, 0.0011);
    const cell = on(...T.cell), fet = on(T.x, T.y);
    add(4.5, cell.x, cell.y, zd(4e-4), 4e-4, { title: 'Upstream', body: 'Behind the pad, wires lead back to the painter: the part of the chip that decides the colour of every dot.' });
    add(3.6, cell.x, cell.y, zd(6e-5), 6e-5);
    add(3.8, cell.x, cell.y, zd(1.3e-5), 1.3e-5, { title: 'The bit that decides', body: 'This is a flip-flop. It remembers a single 1 or 0, and its answer is on its way to the screen right now.' }, -0.1);
    add(3.2, cell.x, cell.y, zd(8e-6), 8e-6, undefined, 0.05);
    add(4.2, fet.x, fet.y, zd(1.35e-6), 1.35e-6, { title: 'And this is why', body: 'One of its transistors, cut open. When the bar on top is charged, a bridge of electrons forms underneath and the wire is pulled to 0. When it is not, there is no bridge.' });
    add(6.5, fet.x, fet.y, zd(5.5e-7), 5.5e-7);
    add(4.4, fet.x, fet.y, zd(3e-8), 3e-8, { title: 'Under the gate', body: 'Glass above, silicon below. The glass is about a dozen atoms thick. Everything you have ever seen on a screen depends on it not leaking.' });
    add(3.6, fet.x, fet.y, zd(1.1e-8), 1.1e-8);
    add(4.0, NaN, NaN, NaN, 2.1e-9, { title: 'One atom is different', body: 'It was put there on purpose. A sprinkling of the wrong atoms is what makes silicon do as it is told. But look closer.' });
    add(3.0, NaN, NaN, NaN, 1.7e-9);
    add(3.6, NaN, NaN, NaN, 0.42e-9, { title: 'All the way down', body: 'That is the end of the tour. It is also the beginning.' });
    this.on = true; this.words = undefined; return true;
  }
  stop(): void { if (!this.on) return; this.on = false; this.dive.goal = this.rig.dist; this.dive.turnBy = 0; this.dive.leanBy = 0; this.onEnd?.(); }
  get saying(): Words | undefined { return this.on ? this.words : undefined; }

  /** Drives the camera; called by `Dive` in place of the visitor's hands. */
  fly(dt: number): void {
    const s = this.stops, { rig, dive } = this; this.t += dt;
    let i = 0; while (i < s.length - 2 && this.t > s[i + 1].t) i++;
    const a = s[i], b = s[i + 1], u = Math.min(1, Math.max(0, (this.t - a.t) / (b.t - a.t))), k = smooth(u);
    for (const q of [a, b]) if (q.say) this.words = q.say;
    if (!b.say && !a.say) for (let j = i; j >= 0; j--) if (s[j].say) { this.words = s[j].say; break; }
    if (this.t >= s[s.length - 1].t) {
      // Out of the last atom and into the next console.
      const site = dive.site, t = rig.target; t.x = (t.x - site.x) / SHRINK; t.y = (t.y - site.y) / SHRINK; t.z = (t.z - site.z) / SHRINK; rig.dist /= SHRINK; dive.goal = 0.42; dive.looped?.(1); this.on = false; dive.turnBy = 0; this.onEnd?.(); return;
    }
    const d = Math.exp(Math.log(a.d) + (Math.log(b.d) - Math.log(a.d)) * k), site = dive.site;
    const A = Number.isNaN(a.x) ? site : a, B = Number.isNaN(b.x) ? site : b;
    // When the zoom changes a lot, sideways movement has to happen while we are still far away from it.
    const r = b.d / a.d, m = Math.abs(Math.log(r)) < 0.02 ? k : (d / a.d - 1) / (r - 1);
    rig.target.x = A.x + (B.x - A.x) * m; rig.target.y = A.y + (B.y - A.y) * m; rig.target.z = A.z + (B.z - A.z) * m;
    rig.dist = d; dive.goal = d; dive.turnBy = (a.turn ?? 0) + ((b.turn ?? 0) - (a.turn ?? 0)) * k; dive.leanBy = (a.lean ?? 0) + ((b.lean ?? 0) - (a.lean ?? 0)) * k;
  }
}
