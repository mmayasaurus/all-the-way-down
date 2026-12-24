import type { Words } from '../ui/hud.ts';
import type { Dive } from './dive.ts';
import type { Rig } from './rig.ts';

/** A place to pass through on a guided trip. */
export interface Stop {
  /** seconds from the start */
  t: number;
  x: number;
  y: number;
  z: number;
  d: number;
  turn: number;
  lean: number;
  say?: Words;
  /** done once, on arrival */
  act?: () => void;
  /** wait here until this is true */
  until?: () => boolean;
}
export interface Extra {
  say?: Words;
  turn?: number;
  lean?: number;
  act?: () => void;
  until?: () => boolean;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** A camera on rails, from stop to stop, with something to say along the way. */
export class Journey {
  protected readonly stops: Stop[] = [];
  protected readonly rig: Rig;
  protected readonly dive: Dive;
  private t = 0;
  private acted = 0;
  /** seconds spent waiting at the current stop */
  private waited = 0;
  private words: Words | undefined;
  on = false;
  /** `lost`: something it was waiting for never came */
  onEnd: ((lost: boolean) => void) | undefined;
  /** ticks per second, if the trip wants to decide that itself */
  pace: number | undefined;
  /** buttons it is holding down */
  keys = 0;

  constructor(rig: Rig, dive: Dive) {
    this.rig = rig;
    this.dive = dive;
  }

  /** How much further back to stand on a tall, narrow screen, to see as much from left to right. */
  protected get back(): number {
    return Math.min(1.9, Math.max(1, 0.95 / this.rig.camera.aspect));
  }
  /** Far enough away to see the whole console. */
  protected get home(): number {
    return this.rig.camera.aspect < 0.8 ? 0.5 : 0.42;
  }

  protected begin(): void {
    const { target: t, dist } = this.rig;
    this.stops.length = 0;
    this.t = 0;
    this.acted = 0;
    this.waited = 0;
    this.dive.rest();
    this.words = undefined;
    this.pace = undefined;
    this.keys = 0;
    this.stops.push({ t: 0, x: t.x, y: t.y, z: t.z, d: dist, turn: 0, lean: 0 });
  }
  /** `dt` seconds after the stop before it. NaN stands for the marked atom, wherever that turns out to be. */
  protected add(dt: number, x: number, y: number, z: number, d: number, more: Extra = {}): void {
    this.stops.push({ t: this.stops[this.stops.length - 1].t + dt, x, y, z, d, turn: 0, lean: 0, ...more });
  }
  /** Called at the last stop, before the trip is over. */
  protected arrive(): void {
    /* nothing to do, usually */
  }
  /** Called however the trip ends. */
  protected leave(): void {
    /* nothing to put away, usually */
  }

  stop(lost = false): void {
    if (!this.on) return;
    this.on = false;
    this.dive.rest();
    this.over(lost);
  }
  private over(lost: boolean): void {
    this.dive.turnBy = 0;
    this.dive.leanBy = 0;
    this.pace = undefined;
    this.keys = 0;
    this.leave();
    this.onEnd?.(lost);
  }
  get saying(): Words | undefined {
    return this.on ? this.words : undefined;
  }

  /** Drives the camera; called by `Dive` in place of the visitor's hands. */
  fly(dt: number): void {
    const s = this.stops,
      { rig, dive } = this,
      was = this.t;
    this.t += dt;
    // Nobody leaves a stop before it has done its business.
    for (let k = this.acted + 1; k < s.length && s[k].t <= this.t; k++) {
      if (k > this.acted) {
        this.acted = k;
        s[k].act?.();
      }
    }
    const here = s[this.acted],
      waiting = !!here.until && !here.until();
    this.waited = waiting ? this.waited + dt : 0;
    if (this.waited > 45) {
      this.stop(true);
      return;
    }
    if (waiting) this.t = Math.min(this.t, Math.max(here.t, was));
    let i = 0;
    while (i < s.length - 2 && this.t >= s[i + 1].t) i++;
    const a = s[i],
      b = s[i + 1],
      u = Math.min(1, Math.max(0, (this.t - a.t) / (b.t - a.t))),
      k = smooth(u);
    // On the way somewhere, talk about where we are going.
    this.words = undefined;
    for (let j = waiting ? this.acted : i + 1; !this.words && j >= 0; j--) this.words = s[j].say;
    if (this.t >= s[s.length - 1].t && !waiting) {
      this.arrive();
      this.on = false;
      this.over(false);
      return;
    }
    const d = Math.exp(Math.log(a.d) + (Math.log(b.d) - Math.log(a.d)) * k),
      site = dive.site;
    const A = Number.isNaN(a.x) ? site : a,
      B = Number.isNaN(b.x) ? site : b;
    // When the zoom changes a lot, sideways movement has to happen while we are still far away from it.
    const r = b.d / a.d,
      m = Math.abs(Math.log(r)) < 0.02 ? k : (d / a.d - 1) / (r - 1);
    rig.target.x = A.x + (B.x - A.x) * m;
    rig.target.y = A.y + (B.y - A.y) * m;
    rig.target.z = A.z + (B.z - A.z) * m;
    rig.dist = d;
    dive.goal = d;
    dive.turnBy = a.turn + (b.turn - a.turn) * k;
    dive.leanBy = a.lean + (b.lean - a.lean) * k;
  }
}
