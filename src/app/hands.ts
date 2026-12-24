import { type Dive, TOY } from '../world/dive.ts';
import { toView } from '../world/atlas.ts';
import { KEYS, MM, Z } from '../world/places.ts';
import type { Rig } from '../world/rig.ts';

/** Fingers, mice, wheels and keys: moving the view, and playing the game. */

export interface HandsHooks {
  /** a short press that did not move, at -1..1 */
  tap(nx: number, ny: number): void;
  /** the visitor has taken the controls */
  took(): void;
  /** they have found out how to zoom */
  zoomed(): void;
  rewind(on: boolean): void;
}
/** keyboard key -> bit of the console's buttons */
const MAP: Record<string, number> = { ArrowLeft: 1, ArrowRight: 2, ArrowUp: 4, ArrowDown: 8, z: 16, x: 32, ' ': 16, Enter: 64, Shift: 128 };
/** The screen says "press A", so with the whole console in view, A and B are its buttons. */
const HOME: Record<string, number> = { a: 16, b: 32 };
/** Keys that slide the view, once it is near enough to slide: right and down, in screen heights a second. */
const WALK: Record<string, [number, number]> = { w: [0, 0.7], a: [0.7, 0], s: [0, -0.7], d: [-0.7, 0] };

export class Hands {
  /** where the mouse or the one finger is; undefined when nothing is pointing */
  pointer: { clientX: number; clientY: number; pointerType: string } | undefined;
  private keys = 0;
  /** physical keys that are down -> the button they stand for, or 0 for rewinding */
  private readonly pressed = new Map<string, number>();
  private readonly walking = new Map<string, [number, number]>();
  /** fingers on the console's own buttons, and which */
  private readonly pads = new Map<number, number>();
  private readonly touches = new Map<number, PointerEvent>();
  private vx = 0;
  private vy = 0;
  private travelled = 0;
  private downAt = 0;
  private readonly rig: Rig;
  private readonly dive: Dive;
  private readonly hooks: HandsHooks;

  constructor(canvas: HTMLCanvasElement, rig: Rig, dive: Dive, hooks: HandsHooks) {
    this.rig = rig;
    this.dive = dive;
    this.hooks = hooks;
    window.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.down(e);
    });
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => {
      this.travelled = Infinity;
      this.vx = this.vy = 0;
      this.up(e);
    }); // taken away by the system: not a tap
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => {
      this.keys = 0;
      this.pressed.clear();
      this.walking.clear();
      this.pads.clear();
      hooks.rewind(false);
    });
  }

  /** A game controller, if one is plugged in: its standard buttons and left stick. */
  private gamepad(): number {
    let b = 0;
    for (const g of navigator.getGamepads?.() ?? []) {
      if (!g?.connected) continue;
      [
        [14, 1],
        [15, 2],
        [12, 4],
        [13, 8],
        [0, 16],
        [1, 32],
        [9, 64],
        [8, 128],
      ].forEach(([i, bit]) => {
        if (g.buttons[i]?.pressed) b |= bit;
      });
      const [x = 0, y = 0] = g.axes;
      b |= (x < -0.5 ? 1 : 0) | (x > 0.5 ? 2 : 0) | (y < -0.5 ? 4 : 0) | (y > 0.5 ? 8 : 0);
    }
    return b;
  }
  /** Slide the view while W, A, S or D is held. */
  walk(dt: number): void {
    let x = 0,
      y = 0;
    for (const [dx, dy] of this.walking.values()) {
      x += dx;
      y += dy;
    }
    if ((x || y) && this.rig.dist <= TOY) {
      this.dive.lead();
      this.dive.pan(x * innerHeight * dt, y * innerHeight * dt, innerHeight);
    }
  }
  /** The console's buttons that are held down, one bit each. */
  get bits(): number {
    let b = this.keys | this.gamepad();
    for (const v of this.pads.values()) b |= v;
    return b;
  }
  /** Fingers or mouse buttons moving the view right now. */
  get held(): number {
    return this.touches.size;
  }

  private wheel(e: WheelEvent) {
    if ((e.target as Element).closest('.panel')) return;
    e.preventDefault();
    this.hooks.took();
    const [x, y] = toView(e);
    this.dive.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.02 : 0.006)), x, y);
    this.hooks.zoomed();
  }
  /** Which of the console's buttons is here? */
  private button(e: PointerEvent): number {
    if (this.rig.dist < 0.12) return 0;
    const h = this.rig.hit(...toView(e), Z.frontTop * MM);
    if (!h) return 0;
    let best = 0,
      near = 1.25;
    for (const [bit, x, y, r] of KEYS) {
      const d = Math.hypot(h.x / MM - x, h.y / MM - y) / r;
      if (d < near) {
        near = d;
        best = 1 << bit;
      }
    }
    return best;
  }
  private down(e: PointerEvent) {
    const b = this.button(e);
    if (b) {
      this.pads.set(e.pointerId, b);
      return;
    }
    if (e.pointerType === 'touch') this.pointer = e;
    this.hooks.took();
    this.touches.set(e.pointerId, e);
    this.vx = this.vy = 0;
    this.travelled = 0;
    this.downAt = performance.now();
  }
  private move(e: PointerEvent) {
    const { rig, dive, touches } = this;
    if (e.pointerType === 'mouse' || touches.has(e.pointerId)) this.pointer = e;
    if (this.pads.has(e.pointerId)) {
      this.pads.set(e.pointerId, this.button(e));
      return;
    }
    const was = touches.get(e.pointerId);
    if (!was) return;
    const dx = e.clientX - was.clientX,
      dy = e.clientY - was.clientY;
    this.travelled += Math.abs(dx) + Math.abs(dy);
    if (touches.size === 1) {
      if (e.buttons & 2 || e.shiftKey || rig.dist > TOY) {
        dive.turnBy -= dx * 0.006;
        dive.leanBy += dy * 0.004;
      } else {
        dive.pan(dx, dy, innerHeight);
        if (this.travelled > 12) dive.lead();
        this.vx = this.vx * 0.5 + dx * 0.5;
        this.vy = this.vy * 0.5 + dy * 0.5;
      }
    } else if (touches.size === 2) {
      const o = [...touches.values()].find((p) => p.pointerId !== e.pointerId)!;
      const apart = (p: PointerEvent) => Math.hypot(p.clientX - o.clientX, p.clientY - o.clientY),
        angle = (p: PointerEvent) => Math.atan2(p.clientY - o.clientY, p.clientX - o.clientX);
      const [mx, my] = toView({ clientX: (e.clientX + o.clientX) / 2, clientY: (e.clientY + o.clientY) / 2 });
      dive.zoom(apart(was) / Math.max(1, apart(e)), mx, my, true);
      dive.pan(dx / 2, dy / 2, innerHeight);
      dive.turnBy += angle(e) - angle(was);
      this.hooks.zoomed();
    }
    touches.set(e.pointerId, e);
  }
  private up(e: PointerEvent) {
    if (e.pointerType === 'touch') this.pointer = undefined;
    if (this.pads.delete(e.pointerId) || !this.touches.delete(e.pointerId) || this.touches.size) return;
    if (this.travelled < 7 && performance.now() - this.downAt < 400) this.hooks.tap(...toView(e));
    else if (this.rig.dist <= TOY) this.dive.fling(this.vx, this.vy, innerHeight);
  }
  private key(e: KeyboardEvent, down: boolean) {
    // A key let go is the key that was pressed, whatever Shift or Caps Lock have done to its name since.
    if (!down) {
      this.walking.delete(e.code);
      const b = this.pressed.get(e.code);
      if (b === undefined) return;
      this.pressed.delete(e.code);
      if (b) this.keys &= ~b;
      else this.hooks.rewind(false);
      return;
    }
    if ((e.target as Element).closest?.('.cm-editor, input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
    const name = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const home = this.rig.dist > TOY;
    if (WALK[name] && !home) {
      if (!this.walking.has(e.code)) {
        this.walking.set(e.code, WALK[name]);
        this.hooks.took();
      }
      return;
    }
    if (name === 'r') {
      if (!this.pressed.has(e.code)) {
        this.pressed.set(e.code, 0);
        this.hooks.rewind(true);
      }
      return;
    }
    if (e.key === '+' || e.key === '=' || e.key === '-') {
      this.hooks.took();
      this.dive.zoom(e.key === '-' ? 1.6 : 0.62);
      this.hooks.zoomed();
    }
    const b = MAP[name] ?? (home ? HOME[name] : undefined);
    if (!b || ((e.key === ' ' || e.key === 'Enter') && (e.target as Element).closest?.('button, a'))) return;
    e.preventDefault();
    this.pressed.set(e.code, b);
    this.keys |= b;
  }
}
