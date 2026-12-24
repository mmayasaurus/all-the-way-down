import { STACK } from '../data/layout.ts';
import { BUTTONS, DIE, MM, PCB, SCREEN, Z } from './places.ts';
import type { Rig } from './rig.ts';

/** Moving around: scroll or pinch to sink towards whatever is under the pointer, drag to slide, twist to turn. */

/** How much smaller the console inside the atom is. */
export const SHRINK = 1e-9;
/** Beyond these, the view is handed over to the other console. The two look the same at that point. */
const LOW = 0.47e-9,
  HIGH = 0.52;
/** From here down the chip can be made out, and pointing at a part of it means something. */
const REACH = 0.02;
/** Further away than this you are turning a toy in your hands; nearer, you are sliding a map around. */
export const TOY = 0.13;
/** Below this, a fall that nobody steers starts to drift towards the chip. */
const BOARD = 0.035;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Values that change with depth, given as [distance in metres, value] pairs. */
export function along(d: number, pts: readonly (readonly [number, number])[]): number {
  const x = Math.log10(d);
  for (let i = 1; i < pts.length; i++) {
    const a = Math.log10(pts[i - 1][0]),
      b = Math.log10(pts[i][0]);
    if (x <= b) {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return lerp(pts[i - 1][1], pts[i][1], t * t * (3 - 2 * t));
    }
  }
  return pts[pts.length - 1][1];
}
/** How far the camera leans back at each depth. */
export const LEAN = [
  [0.6e-9, 0.42],
  [3e-9, 1.05],
  [2e-8, 1.2],
  [5e-7, 1.18],
  [1.6e-6, 1.02],
  [1e-5, 0.85],
  [1e-4, 0.72],
  [6e-4, 0.62],
  [3e-3, 0.42],
  [2e-2, 0.2],
  [0.15, 0.3],
  [0.45, 0.42],
] as const;

const um = 1e-6;
/** Top of the silicon, in micrometres above the bottom of the drawing. */
export const SURFACE = STACK.nsd[0] + STACK.nsd[1];
/** The height inside the chip that we are heading for: wires first, then the transistors underneath. */
const FOCUS = [
  [4e-9, SURFACE - 0.0015],
  [6e-8, SURFACE - 0.002],
  [6e-7, SURFACE + 0.03],
  [2.5e-6, 0.5],
  [8e-6, 1.4],
  [2e-5, 2.4],
  [4e-5, 4],
  [9e-5, 5.4],
] as const;

export class Dive {
  private readonly rig: Rig;
  /** where the zoom is heading; the camera eases after it */
  goal = 0.42;
  /** something small worth ending up at, near this point; `any` when nobody is steering, and its choice is as good as ours */
  magnet: ((x: number, y: number, any: boolean) => { x: number; y: number } | undefined) | undefined;
  /** Among the gates: where a fall ends up if nobody is steering it. */
  heart = { x: DIE.x, y: DIE.y };
  /** the visitor is steering: they have slid the view, or pointed at some other part of the chip */
  private led = false;
  /** where they were pointing when the chip came into reach */
  private aimed: { nx: number; ny: number } | undefined;
  /** the atom at the bottom: metres */
  site = { x: DIE.x, y: DIE.y, z: DIE.z + (SURFACE - 0.0015) * 1e-6 };
  /** called when the view passes from one console to the next: +1 downwards, -1 upwards */
  looped: ((way: 1 | -1) => void) | undefined;
  leanBy = 0;
  turnBy = 0;
  private vx = 0;
  private vy = 0;
  private anchor: { nx: number; ny: number } | undefined;
  /** where the middle of the picture is on the screen, -1 to 1; panels push it aside */
  middle = { nx: 0, ny: 0 };
  /** size of the die in metres, so we do not wander off it */
  private readonly half: [number, number];

  constructor(rig: Rig, dieW: number, dieH: number) {
    this.rig = rig;
    this.half = [dieW / 2, dieH / 2];
    rig.dist = this.goal;
  }

  /** What solid thing is under this screen point? */
  under(nx: number, ny: number): { x: number; y: number; z: number } {
    const { rig } = this,
      d = rig.dist,
      inSquare = (h: { x: number; y: number }, cx: number, cy: number, r: number) => Math.abs(h.x - cx) < r && Math.abs(h.y - cy) < r;
    if (d < 3e-9) return this.site;
    if (d < 2e-3) {
      const z = DIE.z + this.dieFocus(d);
      const h = rig.hit(nx, ny, z) ?? rig.target;
      return { x: h.x, y: h.y, z };
    }
    const front = rig.hit(nx, ny, Z.front * MM);
    if (d > 0.045 && front && inSquare(front, BUTTONS.x * MM, BUTTONS.y * MM, 13 * MM)) return { ...front, z: Z.front * MM };
    const s = rig.hit(nx, ny, Z.screen * MM);
    if (s && inSquare(s, SCREEN.x * MM, SCREEN.y * MM, (SCREEN.size / 2) * MM)) return { ...s, z: Z.screen * MM };
    const w = rig.hit(nx, ny, DIE.z);
    if (w && Math.hypot(w.x - DIE.x, w.y - DIE.y) < 4.6 * MM) return { ...w, z: DIE.z };
    const p = rig.hit(nx, ny, Z.chipTop * MM);
    if (p && inSquare(p, PCB.chip[0] * MM, PCB.chip[1] * MM, 12 * MM)) return { ...p, z: Z.chipTop * MM };
    const b = rig.hit(nx, ny, Z.boardTop * MM) ?? rig.target;
    return { x: b.x, y: b.y, z: Z.boardTop * MM };
  }
  dieFocus(d: number): number {
    return along(d, FOCUS) * um;
  }
  get onDie(): boolean {
    const { target: t } = this.rig;
    return Math.abs(t.x - DIE.x) < this.half[0] * 1.02 && Math.abs(t.y - DIE.y) < this.half[1] * 1.02;
  }

  /** `loose`: with two fingers, which seldom come down in the same place twice */
  zoom(factor: number, nx = this.middle.nx, ny = this.middle.ny, loose = false): void {
    this.goal *= factor;
    const slack = this.goal / this.rig.dist;
    if (slack < 0.02 || slack > 50) this.goal = this.rig.dist * (slack < 1 ? 0.02 : 50);
    this.anchor = { nx, ny };
    this.goto = undefined;
    this.flight = undefined;
    if (this.rig.dist > REACH) {
      this.aimed = { nx, ny };
      return;
    }
    // Pointing somewhere new means going there. Fingers have to be well off the middle, unless we are close. If something else brought us here,
    // such as the depth gauge, then there is no old place to compare with, and any pointing at all is on purpose.
    const off = Math.hypot(nx - this.middle.nx, ny - this.middle.ny),
      moved = this.aimed ? Math.hypot(nx - this.aimed.nx, ny - this.aimed.ny) : factor < 1 ? 1 : 0;
    if (!off || moved < 0.16 || (loose && off < 0.3 && this.rig.dist > 3e-4)) return;
    const h = this.rig.hit(nx, ny, DIE.z);
    if (h && Math.abs(h.x - DIE.x) < this.half[0] && Math.abs(h.y - DIE.y) < this.half[1]) this.led = true;
  }
  /** The visitor has slid the view, and is choosing where to go. */
  lead(): void {
    this.led = true;
  }
  /** Drop whatever was going on: flights, glides and all. */
  rest(): void {
    this.sliding = false;
    this.anchor = this.goto = this.flight = undefined;
    this.vx = this.vy = 0;
    this.goal = this.rig.dist;
  }
  /** Forget the pointer and head for a place instead. */
  aim(at: { x: number; y: number } | undefined): void {
    this.sliding = false;
    this.anchor = this.aimed = undefined;
    this.flight = undefined;
    this.goto = at;
  }
  private goto: { x: number; y: number } | undefined;
  /** on the way to the heart of the chip, even if the fall itself is over */
  private sliding = false;
  /**
   * Fly somewhere. Like a real flight, it climbs first if the place is far away, then comes down on it.
   */
  visit(at: { x: number; y: number }, dist: number): void {
    this.led = true;
    this.flight = { at, dist, top: Math.max(dist, Math.hypot(at.x - this.rig.target.x, at.y - this.rig.target.y) * 1.6), down: false };
    this.goto = undefined;
    this.anchor = undefined;
    this.vx = this.vy = 0;
  }
  private flight: { at: { x: number; y: number }; dist: number; top: number; down: boolean } | undefined;
  pan(dx: number, dy: number, height: number): void {
    this.sliding = false;
    this.goto = undefined;
    this.flight = undefined;
    const k = this.rig.pixel(height),
      c = Math.cos(this.rig.yaw),
      s = Math.sin(this.rig.yaw),
      y = dy / Math.max(0.35, Math.cos(this.rig.pitch));
    this.vx = 0;
    this.vy = 0;
    this.move(-(dx * c - y * s) * k, (dx * s + y * c) * k);
  }
  fling(dx: number, dy: number, height: number): void {
    const k = this.rig.pixel(height),
      c = Math.cos(this.rig.yaw),
      s = Math.sin(this.rig.yaw),
      y = dy / Math.max(0.35, Math.cos(this.rig.pitch));
    this.vx = -(dx * c - y * s) * k;
    this.vy = (dx * s + y * c) * k;
  }
  private move(x: number, y: number) {
    this.rig.target.x += x;
    this.rig.target.y += y;
  }

  /** somebody else has the controls */
  pilot: ((dt: number) => boolean) | undefined;

  update(dt: number): void {
    const { rig } = this;
    if (this.pilot?.(dt)) {
      this.settle();
      return;
    }
    const old = rig.dist;
    let k = 1 - Math.exp(-dt * 9);
    if (this.flight) {
      const f = this.flight,
        t = rig.target;
      k = 1;
      if (!f.down && rig.dist >= f.top * 0.9) f.down = true;
      // Climb or dive at a steady number of zooms per second, and slide across while high up.
      const want = f.down ? f.dist : f.top,
        rate = 3.4 * dt,
        step = Math.max(-rate, Math.min(rate, Math.log(want / rig.dist)));
      this.goal = rig.dist * Math.exp(step);
      const g = 1 - Math.exp(-dt * (f.down ? 6 : 2.2));
      t.x += (f.at.x - t.x) * g;
      t.y += (f.at.y - t.y) * g;
      if (f.down && Math.abs(step) < rate * 0.98 && Math.hypot(f.at.x - t.x, f.at.y - t.y) < rig.dist * 0.01) this.flight = undefined;
      this.anchor = undefined;
    }
    let next = Math.exp(lerp(Math.log(old), Math.log(this.goal), k));
    if (next > TOY && !this.flight) this.led = false;
    /** The chip is a speck on the board, and most of its rim is empty. Somebody who only scrolls should still land among the gates. */
    if (next > old * 1.0001) this.sliding = false;
    const drift =
      (next < old || this.sliding) && next < BOARD && next > 3e-9 && !this.led && !this.flight
        ? 1 -
          along(next, [
            [0.006, 0],
            [BOARD, 1],
          ])
        : 0;
    // It may be a long way across the board. Do not go down any faster than the slide over there, and see below for how fast that may be.
    const across = drift && next > 4e-4 ? { x: rig.target.x, y: rig.target.y } : undefined;
    if (across) {
      const t = rig.target,
        x = this.heart.x - t.x,
        y = this.heart.y - t.y,
        gap = Math.hypot(x, y),
        floor = gap * drift * 2.5,
        s = (1 - Math.exp(-dt * 5)) * drift;
      if (next < floor) next = Math.min(old, floor);
      t.x += x * s;
      t.y += y * s;
      this.sliding = gap > next * 0.01;
    }
    /** the spot that is being pointed at, and where it should be under the pointer after this step */
    let held: { nx: number; ny: number; x: number; y: number; z: number } | undefined;
    if (Math.abs(next / old - 1) > 1e-5) {
      const f = next / old,
        a = this.anchor ?? this.middle,
        h = this.under(a.nx, a.ny),
        t = rig.target,
        keep = { ...a, ...h, bx: t.x + (h.x - t.x) * (1 - f), by: t.y + (h.y - t.y) * (1 - f) };
      if (this.flight) {
        h.x = rig.target.x;
        h.y = rig.target.y;
      }
      let centre = 0,
        pick: { x: number; y: number } | undefined; // how much to bring the magnet's pick to the middle of the view
      if (drift) {
        h.x += (this.heart.x - h.x) * drift;
        h.y += (this.heart.y - h.y) * drift;
        centre = drift;
      }
      if (f < 1 && next < 1.6e-4 && !this.flight) {
        const m = this.magnet?.(h.x, h.y, !this.led),
          k =
            1 -
            along(next, [
              [3e-6, 0],
              [3e-5, 0.72],
              [1.6e-4, 1],
            ]);
        if (m) {
          pick = m;
          h.x += (m.x - h.x) * k;
          h.y += (m.y - h.y) * k;
          centre = Math.max(centre, k);
        }
      }
      if (f < 1) {
        const g = Math.min(1, (1 - f) * (1 + 2.6 * centre));
        rig.target.x += (h.x - rig.target.x) * g;
        rig.target.y += (h.y - rig.target.y) * g;
        rig.target.z += (h.z - rig.target.z) * (1 - f);
        // If that is somewhere off to the side, slide over, so that it is in the picture by the time we get down there.
        if (pick) {
          const gap = Math.hypot(pick.x - t.x, pick.y - t.y),
            far = gap - next * 0.24;
          if (far > 0) {
            const s = (far / gap) * (1 - Math.exp(-dt * 7));
            t.x += (pick.x - t.x) * s;
            t.y += (pick.y - t.y) * s;
          }
        }
        // Whatever moved the view apart from plain zooming was meant to.
        if (this.anchor && this.led && !this.flight && next < 2e-3 && next > 3e-8)
          held = { ...keep, x: keep.x + t.x - keep.bx, y: keep.y + t.y - keep.by };
      } else {
        // Coming back up, drift towards the middle of whatever contains us.
        const pull = Math.min(1, (f - 1) * (next > 0.03 ? 1.6 : 0.35)),
          cx = next > 0.03 ? 0 : DIE.x,
          cy = next > 0.03 ? 0 : DIE.y;
        if (!this.flight && next > 1.2e-3 && (next > 0.03 || this.onDie)) {
          rig.target.x += (cx - rig.target.x) * pull;
          rig.target.y += (cy - rig.target.y) * pull;
        }
        rig.target.z += ((next > 0.05 ? 0 : h.z) - rig.target.z) * Math.min(1, (f - 1) * 2);
      }
      rig.dist = next;
    }
    if (across) {
      // Half a window in a tenth of a second is as much as the eye can follow.
      const t = rig.target,
        x = t.x - across.x,
        y = t.y - across.y,
        far = Math.hypot(x, y),
        most = rig.dist * 3.8 * dt;
      if (far > most) {
        t.x = across.x + (x * most) / far;
        t.y = across.y + (y * most) / far;
      }
    }
    if (this.goto) {
      const g = 1 - Math.exp(-dt * 5);
      rig.target.x += (this.goto.x - rig.target.x) * g;
      rig.target.y += (this.goto.y - rig.target.y) * g;
      if (Math.hypot(this.goto.x - rig.target.x, this.goto.y - rig.target.y) < rig.dist * 1e-3) this.goto = undefined;
    }
    if (rig.dist < 3e-9 && rig.dist > LOW) {
      const g = Math.min(1, dt * 7),
        t = rig.target;
      t.x += (this.site.x - t.x) * g;
      t.y += (this.site.y - t.y) * g;
      t.z += (this.site.z - t.z) * g;
    } else if (rig.dist < 1.2e-3) {
      const z = DIE.z + this.dieFocus(rig.dist);
      rig.target.z += (z - rig.target.z) * Math.min(1, dt * 10);
    }
    if (Math.abs(this.vx) + Math.abs(this.vy) > rig.dist * 1e-5) {
      this.move(this.vx * dt * 60, this.vy * dt * 60);
      const e = Math.exp(-dt * 5);
      this.vx *= e;
      this.vy *= e;
    }
    // Out of one console and into the next.
    if (rig.dist < LOW || rig.dist > HIGH) {
      const down = rig.dist < LOW,
        t = rig.target,
        o = this.site,
        k = down ? 1 / SHRINK : SHRINK;
      if (down) {
        t.x = (t.x - o.x) * k;
        t.y = (t.y - o.y) * k;
        t.z = (t.z - o.z) * k;
      } else {
        t.x = o.x + t.x * k;
        t.y = o.y + t.y * k;
        t.z = o.z + t.z * k;
      }
      rig.dist *= k;
      this.goal *= k;
      this.vx = this.vy = 0;
      this.goto = undefined;
      this.looped?.(down ? 1 : -1);
    }
    this.settle();

    // Keep hold of something.
    const lim = rig.dist > 0.03 ? 0.1 : rig.dist > 1.2e-3 ? 0.08 : 0,
      t = rig.target;
    if (lim) {
      t.x = Math.min(lim, Math.max(-lim, t.x));
      t.y = Math.min(lim, Math.max(-lim, t.y));
    } else if (this.onDie || rig.dist < 6e-4) {
      t.x = Math.min(DIE.x + this.half[0], Math.max(DIE.x - this.half[0], t.x));
      t.y = Math.min(DIE.y + this.half[1], Math.max(DIE.y - this.half[1], t.y));
    }
    this.settle();
    // The camera leans over as it goes down, and what they are pointing at would slip away from under the pointer.
    if (held) {
      rig.apply();
      const q = rig.hit(held.nx, held.ny, held.z);
      if (q) {
        t.x += held.x - q.x;
        t.y += held.y - q.y;
      }
    }
  }
  /** Things that follow from where we are. */
  private settle(): void {
    const { rig } = this;
    if (rig.dist < 1e-7) Object.assign(rig.home, this.site, { s: SHRINK });
    else Object.assign(rig.home, { x: 0, y: 0, z: 0, s: 1 });
    rig.pitch = Math.min(1.42, Math.max(-0.2, along(rig.dist, LEAN) + this.leanBy));
    rig.yaw = this.turnBy;
  }
}
