import * as THREE from 'three';
import { LAYERS, type Layout, type Nodes, STACK, UNIT_NM } from '../../data/layout.ts';
import type { Rig } from '../rig.ts';
import { FRAG, VERT } from './shaders.ts';
import { GROUPS, TILE, Tiler } from './tiles.ts';

const UNIT = UNIT_NM * 1e-9;
/** Metal is seen as metal: each layer has its own cast so the stack can be read. */
const TINT: Record<string, number> = {
  nwell: 0x2a3350, nsd: 0x3f7a5c, psd: 0xa8704a, ntap: 0x5a6b78, ptap: 0x5a6b78, ngate: 0x6fe0b0, pgate: 0xffb27a, poly: 0xb0446a,
  licon: 0x8d93a8, li1: 0x7d7fa8, mcon: 0x9aa3b8, met1: 0x4f8fa8, via: 0x9aa3b8, met2: 0xa86a86, via2: 0x9aa3b8, met3: 0x5f9a7c,
  via3: 0x9aa3b8, met4: 0xb08a52, via4: 0x9aa3b8, met5: 0xb9b3c4,
};

function box(): THREE.InstancedBufferGeometry {
  // Top first, so that far away we can draw just the lid.
  const faces: [n: number[], c: number[][]][] = [
    [[0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]],
    [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
    [[1, 0, 0], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]],
    [[0, 1, 0], [[1, 1, 0], [0, 1, 0], [0, 1, 1], [1, 1, 1]]],
    [[-1, 0, 0], [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]]],
  ];
  const corner: number[] = [], face: number[] = [], idx: number[] = [];
  faces.forEach(([n, cs], f) => { for (const c of cs) { corner.push(...c); face.push(...n); } idx.push(f * 4, f * 4 + 1, f * 4 + 2, f * 4, f * 4 + 2, f * 4 + 3); });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 3));
  g.setAttribute('face', new THREE.Float32BufferAttribute(face, 3));
  g.setIndex(idx);
  return g;
}

interface Built { meshes: (THREE.Mesh | undefined)[]; used: number; rects: number; }

export class Die {
  readonly group = new THREE.Group();
  readonly tiler: Tiler;
  readonly layout: Layout;
  /** centre of the chip's surface in metres */
  readonly centre = { x: 0, y: 0, z: 0 };
  private readonly tiles = new Map<number, Built>();
  private readonly base = box();
  private readonly material: THREE.RawShaderMaterial;
  private readonly stateData: Uint8Array;
  readonly stateTex: THREE.DataTexture;
  readonly bitTex: THREE.DataTexture;
  private readonly bitData = new Uint8Array(256 * 256);
  private frame = 0;
  rects = 0;
  readonly u: Record<string, THREE.IUniform>;

  constructor(layout: Layout, nodes: Nodes) {
    this.layout = layout;
    this.tiler = new Tiler(layout, nodes);
    const rows = Math.ceil(nodes.count / 512);
    this.stateData = new Uint8Array(512 * rows * 4);
    for (let i = 0; i < nodes.count; i++) this.stateData[i * 4 + 3] = 255;
    this.stateTex = new THREE.DataTexture(this.stateData, 512, rows, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.bitTex = new THREE.DataTexture(this.bitData, 256, 256, THREE.RedFormat, THREE.UnsignedByteType);
    const z: number[] = [], tint: THREE.Color[] = [];
    for (const l of LAYERS) { const [b, t] = STACK[l]; z.push((b * 1000) / UNIT_NM, ((b + t) * 1000) / UNIT_NM); tint.push(new THREE.Color(TINT[l])); }
    this.u = {
      uState: { value: this.stateTex }, uBits: { value: this.bitTex }, uZ: { value: z }, uShow: { value: new Array<number>(20).fill(1) },
      uTint: { value: tint }, uPx: { value: 1 }, uGlow: { value: 1 }, uTime: { value: 0 }, uHover: { value: -1 },
    };
    this.material = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: this.u });
  }

  /** New voltages from the simulation. */
  setState(level: Uint8Array, busy: Uint8Array, ram: Uint8Array): void {
    const d = this.stateData;
    for (let i = 0; i < level.length; i++) { d[i * 4] = level[i]; d[i * 4 + 1] = busy[i]; }
    d[0] = 0; d[4] = 255;
    this.stateTex.needsUpdate = true;
    for (let i = 0; i < 65536; i++) this.bitData[i] = (ram[i >> 3] >> (i & 7)) & 1 ? 255 : 0;
    this.bitTex.needsUpdate = true;
  }

  update(rig: Rig, height: number): void {
    this.frame++;
    const x0 = this.centre.x - (this.layout.w / 2) * UNIT, y0 = this.centre.y - (this.layout.h / 2) * UNIT, z0 = this.centre.z;
    rig.place(this.group, x0, y0, z0, UNIT);
    (this.u.uPx as THREE.IUniform<number>).value = rig.pixel(height) / UNIT;

    // Which patch of the chip can we see?
    let ax = Infinity, ay = Infinity, bx = -Infinity, by = -Infinity;
    for (const [nx, ny] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const h = rig.hit(nx, ny, z0) ?? { x: rig.target.x + nx * rig.dist * 4, y: rig.target.y + ny * rig.dist * 4 };
      ax = Math.min(ax, h.x); bx = Math.max(bx, h.x); ay = Math.min(ay, h.y); by = Math.max(by, h.y);
    }
    const span = TILE * UNIT, T = this.tiler;
    const tx0 = Math.max(0, Math.floor((ax - x0) / span)), tx1 = Math.min(T.nx - 1, Math.floor((bx - x0) / span));
    const ty0 = Math.max(0, Math.floor((ay - y0) / span)), ty1 = Math.min(T.ny - 1, Math.floor((by - y0) / span));
    for (const b of this.tiles.values()) for (const m of b.meshes) if (m) m.visible = false;
    const want: [d: number, x: number, y: number][] = [];
    const cx = (rig.target.x - x0) / span - 0.5, cy = (rig.target.y - y0) / span - 0.5;
    for (let y = ty0; y <= ty1; y++) for (let x = tx0; x <= tx1; x++) want.push([Math.hypot(x - cx, y - cy), x, y]);
    want.sort((a, b) => a[0] - b[0]);
    const show = this.u.uShow.value as number[], on = [show.slice(0, 9), show.slice(9, 13), show.slice(13)].map((s) => s.some((v) => v > 0.004));
    const lids = rig.dist > 60e-6, t0 = performance.now();
    this.rects = 0;
    for (const [, x, y] of want) {
      const key = y * T.nx + x;
      let b = this.tiles.get(key);
      if (!b) { if (performance.now() - t0 > 7) continue; b = this.make(x, y); this.tiles.set(key, b); }
      b.used = this.frame;
      b.meshes.forEach((m, g) => {
        if (!m || !on[g]) return;
        m.visible = true;
        const geo = m.geometry as THREE.InstancedBufferGeometry;
        geo.setDrawRange(0, lids ? 6 : 30); this.rects += geo.instanceCount;
      });
    }
    this.evict();
  }

  private make(x: number, y: number): Built {
    const t = this.tiler.build(x, y);
    let rects = 0;
    const meshes = t.rects.map((r, g) => {
      if (!r.length) return undefined;
      const geo = new THREE.InstancedBufferGeometry();
      geo.setAttribute('corner', this.base.getAttribute('corner')); geo.setAttribute('face', this.base.getAttribute('face')); geo.setIndex(this.base.index);
      const a = new THREE.InstancedBufferAttribute(r, 4); a.gpuType = THREE.IntType; geo.setAttribute('rect', a);
      geo.setAttribute('info', new THREE.InstancedBufferAttribute(t.info[g], 1));
      geo.instanceCount = t.info[g].length; rects += geo.instanceCount;
      const m = new THREE.Mesh(geo, this.material);
      m.position.set(x * TILE, y * TILE, 0); m.frustumCulled = false; m.renderOrder = GROUPS - g;
      this.group.add(m);
      return m;
    });
    return { meshes, used: this.frame, rects };
  }

  private evict(): void {
    let total = 0;
    for (const b of this.tiles.values()) total += b.rects;
    if (total < 3_000_000) return;
    for (const [k, b] of [...this.tiles].sort((p, q) => p[1].used - q[1].used)) {
      if (total < 2_000_000 || b.used === this.frame) break;
      for (const m of b.meshes) if (m) { this.group.remove(m); m.geometry.dispose(); }
      this.tiles.delete(k); total -= b.rects;
    }
  }
}
