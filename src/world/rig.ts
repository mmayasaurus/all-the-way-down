import * as THREE from 'three';

/**
 * The camera. It always sits one scene unit from the thing it is looking at, and everything else is
 * scaled to suit. That way the same few lines work from half a metre down to a tenth of a nanometre
 * without the numbers falling apart.
 */
export class Rig {
  /** what we are looking at, in metres */
  readonly target = { x: 0, y: 0, z: 0 };
  /** how far away we are, in metres */
  dist = 0.4;
  yaw = 0;
  /** 0 = straight on, positive = leaning back */
  pitch = 0;
  /**
   * Where the everyday world is. Usually the origin, at its real size. But the atom at the very bottom
   * holds a console a billion times smaller, and near there the everyday world moves in with it.
   */
  readonly home = { x: 0, y: 0, z: 0, s: 1 };
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.004, 60);

  apply(): void {
    const c = this.camera,
      sp = Math.sin(this.pitch),
      cp = Math.cos(this.pitch);
    c.position.set(Math.sin(this.yaw) * cp, -sp, Math.cos(this.yaw) * cp);
    c.up.set(0, 1, 0);
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld();
  }
  /** Put an object whose own units are `unit` metres at a place given in metres. */
  place(o: THREE.Object3D, x: number, y: number, z: number, unit: number): void {
    const s = 1 / this.dist;
    o.position.set((x - this.target.x) * s, (y - this.target.y) * s, (z - this.target.z) * s);
    o.scale.setScalar(unit * s);
  }
  /** The same, for things that belong to the everyday world. */
  placeHome(o: THREE.Object3D, x: number, y: number, z: number, unit: number): void {
    const h = this.home;
    this.place(o, h.x + x * h.s, h.y + y * h.s, h.z + z * h.s, unit * h.s);
  }
  /** Distance as the everyday world sees it. */
  get far(): number {
    return this.dist / this.home.s;
  }
  /** Metres per screen pixel at the target. */
  pixel(height: number): number {
    return (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.dist) / height;
  }

  /** Where a screen point (-1..1) meets the plane z = `z` metres; undefined if it never does. */
  hit(nx: number, ny: number, z: number): { x: number; y: number; t: number } | undefined {
    const o = this.camera.position,
      d = new THREE.Vector3(nx, ny, 0.5).unproject(this.camera).sub(o).normalize();
    const pz = (z - this.target.z) / this.dist,
      t = (pz - o.z) / d.z;
    if (!(t > 0) || t > 1e4) return undefined;
    return { x: this.target.x + (o.x + d.x * t) * this.dist, y: this.target.y + (o.y + d.y * t) * this.dist, t };
  }
}
