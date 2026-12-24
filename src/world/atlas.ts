import * as THREE from 'three';
import { type Layout, STACK, UNIT_NM } from '../data/layout.ts';
import { DIE } from './places.ts';
import type { Rig } from './rig.ts';

/** Metres per layout unit. */
export const UNIT = UNIT_NM * 1e-9;

/** Converts between the chip's own coordinates, positions in the world and pixels on the screen. */
export class Atlas {
  private readonly rig: Rig;
  private readonly layout: Layout;
  private readonly v = new THREE.Vector3();

  constructor(rig: Rig, layout: Layout) {
    this.rig = rig;
    this.layout = layout;
  }

  /** World to chip, in layout units from the lower left corner. */
  spot(p: { x: number; y: number }): readonly [number, number] {
    return [(p.x - DIE.x) / UNIT + this.layout.w / 2, (p.y - DIE.y) / UNIT + this.layout.h / 2];
  }
  /** Chip to world, in metres. */
  place(x: number, y: number): { x: number; y: number } {
    return { x: DIE.x + (x - this.layout.w / 2) * UNIT, y: DIE.y + (y - this.layout.h / 2) * UNIT };
  }
  /** What the camera is looking at, in layout units. */
  get here(): readonly [number, number] {
    return this.spot(this.rig.target);
  }

  /** Where a spot on the chip appears on the screen, in pixels; undefined if it does not. */
  project = (x: number, y: number): { x: number; y: number } | undefined => {
    const { rig, v } = this;
    if (rig.home.s !== 1 && rig.dist < 2e-9) return undefined;
    const p = this.place(x, y);
    v.set((p.x - rig.target.x) / rig.dist, (p.y - rig.target.y) / rig.dist, (DIE.z + 0.33e-6 - rig.target.z) / rig.dist).project(
      rig.camera,
    );
    return Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && v.z < 1
      ? { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight }
      : undefined;
  };
  /** Where a pixel on the screen meets the chip, at a height given in metres above its bottom. */
  under(nx: number, ny: number, height: number): readonly [number, number] | undefined {
    const h = this.rig.hit(nx, ny, DIE.z + height);
    return h && this.spot(h);
  }
  /** Height of the transistors' gates. */
  static readonly GATES = STACK.poly[0] * 1e-6;
}
/** Pixels to the -1..1 the camera thinks in. */
export const toView = (e: { clientX: number; clientY: number }): [number, number] => [
  (e.clientX / innerWidth) * 2 - 1,
  1 - (e.clientY / innerHeight) * 2,
];
