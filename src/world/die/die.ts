import * as THREE from 'three';
import { LAYER, LAYERS, type LayerName, type Layout, type Nodes, STACK, UNIT_NM } from '../../data/layout.ts';
import type { Rig } from '../rig.ts';
import { FRAG, ID_FRAG, ID_VERT, MAP_FRAG, MAP_VERT, VERT } from './shaders.ts';
import { GROUPS, TILE, Tiler } from './tiles.ts';

const UNIT = UNIT_NM * 1e-9;
/** Every layer gets its own cool colour. Warm light is kept for one thing only: a wire that is saying 1. */
const TINT: Record<LayerName, number> = {
  nwell: 0x222c5a,
  nsd: 0x2b9a86,
  psd: 0x8a5fb0,
  ntap: 0x46566e,
  ptap: 0x46566e,
  ngate: 0x3fc4a6,
  pgate: 0xb07ad8,
  poly: 0xa8397c,
  licon: 0x8f98b8,
  li1: 0x6a74bc,
  mcon: 0x97a2c0,
  met1: 0x2f86b6,
  via: 0x97a2c0,
  met2: 0x7c5cb8,
  via2: 0x97a2c0,
  met3: 0x2f9a8c,
  via3: 0x97a2c0,
  met4: 0x4a76a8,
  via4: 0x97a2c0,
  met5: 0x9fb2c6,
};
const MAP_W = 4096;

function box(): THREE.InstancedBufferGeometry {
  // Top first, so that far away we can draw just the lid.
  const faces: [n: number[], c: number[][]][] = [
    [
      [0, 0, 1],
      [
        [0, 0, 1],
        [1, 0, 1],
        [1, 1, 1],
        [0, 1, 1],
      ],
    ],
    [
      [0, -1, 0],
      [
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 1],
        [0, 0, 1],
      ],
    ],
    [
      [1, 0, 0],
      [
        [1, 0, 0],
        [1, 1, 0],
        [1, 1, 1],
        [1, 0, 1],
      ],
    ],
    [
      [0, 1, 0],
      [
        [1, 1, 0],
        [0, 1, 0],
        [0, 1, 1],
        [1, 1, 1],
      ],
    ],
    [
      [-1, 0, 0],
      [
        [0, 1, 0],
        [0, 0, 0],
        [0, 0, 1],
        [0, 1, 1],
      ],
    ],
  ];
  const corner: number[] = [],
    face: number[] = [],
    idx: number[] = [];
  faces.forEach(([n, cs], f) => {
    for (const c of cs) {
      corner.push(...c);
      face.push(...n);
    }
    idx.push(f * 4, f * 4 + 1, f * 4 + 2, f * 4, f * 4 + 2, f * 4 + 3);
  });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('corner', new THREE.Float32BufferAttribute(corner, 3));
  g.setAttribute('face', new THREE.Float32BufferAttribute(face, 3));
  g.setIndex(idx);
  return g;
}

const ease = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Built {
  meshes: (THREE.Mesh | undefined)[];
  used: number;
  rects: number;
}

export class Die {
  readonly group = new THREE.Group();
  readonly tiler: Tiler;
  readonly layout: Layout;
  /** centre of the chip's surface in metres */
  readonly centre = { x: 0, y: 0, z: 0 };
  private readonly tiles = new Map<number, Built>();
  private readonly base = box();
  private readonly material: THREE.RawShaderMaterial;
  private readonly mapMaterial: THREE.RawShaderMaterial;
  private readonly idMaterial: THREE.RawShaderMaterial;
  private readonly map: THREE.Mesh;
  private readonly mapTarget: THREE.WebGLRenderTarget;
  private readonly mapScene = new THREE.Scene();
  private readonly mapCam: THREE.OrthographicCamera;
  private mapNext = 0;
  private readonly mapOrder: number[];
  private readonly stateData: Uint8Array;
  private readonly want: Float32Array;
  /** what each node is at right now, 0-255 */
  readonly volts: Float32Array;
  private readonly busy: Uint8Array;
  readonly stateTex: THREE.DataTexture;
  readonly bitTex: THREE.DataTexture;
  private readonly bitData = new Uint8Array(256 * 256 * 2);
  /** how much each wire differs from the same wire in the other console, 0-255, and wires picked out by hand */
  private readonly odd: Float32Array;
  private readonly marked: Uint8Array;
  /** 1 = show what differs between two consoles */
  apart = 0;
  /** how many wires differ */
  private many = 0;
  private frame = 0;
  rects = 0;
  /** 1 while the view is over a memory block, whose cells sit under wider wires */
  over = 0;
  readonly u: Record<string, THREE.IUniform>;

  constructor(layout: Layout, nodes: Nodes, bank: number[]) {
    this.layout = layout;
    this.tiler = new Tiler(layout, nodes, bank);
    const rows = Math.ceil(nodes.count / 512);
    this.stateData = new Uint8Array(512 * rows * 4);
    for (let i = 0; i < nodes.count; i++) this.stateData[i * 4 + 3] = 255;
    this.want = new Float32Array(nodes.count);
    this.volts = new Float32Array(nodes.count);
    this.busy = new Uint8Array(nodes.named);
    this.odd = new Float32Array(nodes.named);
    this.marked = new Uint8Array(nodes.count);
    this.stateTex = new THREE.DataTexture(this.stateData, 512, rows, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.bitTex = new THREE.DataTexture(this.bitData, 256, 256, THREE.RGFormat, THREE.UnsignedByteType);
    const z: number[] = [],
      tint: THREE.Color[] = [];
    for (const l of LAYERS) {
      const [b, t] = STACK[l];
      z.push((b * 1000) / UNIT_NM, ((b + t) * 1000) / UNIT_NM);
      tint.push(new THREE.Color(TINT[l]));
    }
    this.u = {
      uState: { value: this.stateTex },
      uBits: { value: this.bitTex },
      uZ: { value: z },
      uShow: { value: new Array<number>(20).fill(1) },
      uTint: { value: tint },
      uPx: { value: 1 },
      uGlow: { value: 1 },
      uApart: { value: 0 },
      uMany: { value: 0 },
      uHaze: { value: new THREE.Color(0x070a10) },
      uViewRot: { value: new THREE.Matrix4() },
      uFocusZ: { value: 0 },
      uLayerZ: { value: LAYERS.map((_, i) => z[i * 2 + 1]) },
      uFade: { value: 1 },
      uId: { value: null },
      uCut: { value: -1e9 },
      uCutHere: { value: -1e9 },
    };
    const make = (vertexShader: string, fragmentShader: string) =>
      new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: this.u });
    this.material = make(VERT, FRAG);
    this.material.alphaToCoverage = true;
    this.mapMaterial = make(MAP_VERT, MAP_FRAG);
    this.idMaterial = make(ID_VERT, ID_FRAG);

    // A picture of the whole chip in which each texel says which wire is on top there. Painting it takes
    // a while, so it is done a few tiles at a time, middle first.
    const mh = Math.round((MAP_W * layout.h) / layout.w);
    this.mapTarget = new THREE.WebGLRenderTarget(MAP_W, mh, {
      format: THREE.RGBAIntegerFormat,
      type: THREE.UnsignedByteType,
      internalFormat: 'RGBA8UI',
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
    });
    this.u.uId.value = this.mapTarget.texture;
    this.mapCam = new THREE.OrthographicCamera(0, layout.w, layout.h, 0, -100, 100);
    this.mapCam.position.z = 50;
    const T = this.tiler,
      mx = T.nx / 2 - 0.5,
      my = T.ny / 2 - 0.5;
    this.mapOrder = Array.from({ length: T.nx * T.ny }, (_, i) => i).sort(
      (a, b) => Math.hypot((a % T.nx) - mx, Math.floor(a / T.nx) - my) - Math.hypot((b % T.nx) - mx, Math.floor(b / T.nx) - my),
    );
    const plane = new THREE.PlaneGeometry(layout.w, layout.h);
    plane.translate(layout.w / 2, layout.h / 2, -30);
    this.map = new THREE.Mesh(plane, this.mapMaterial);
    this.map.frustumCulled = false;
    this.map.renderOrder = 10;
    this.group.add(this.map);
  }

  /** Paint a little more of the far-away map. Call once per frame until it returns true. */
  paintMap(renderer: THREE.WebGLRenderer, budgetMs: number): boolean {
    if (this.mapNext >= this.mapOrder.length) return true;
    const t0 = performance.now(),
      old = renderer.getRenderTarget(),
      auto = renderer.autoClear;
    renderer.setRenderTarget(this.mapTarget);
    renderer.autoClear = false;
    if (!this.mapNext) renderer.clear();
    while (this.mapNext < this.mapOrder.length && performance.now() - t0 < budgetMs) {
      const i = this.mapOrder[this.mapNext++],
        x = i % this.tiler.nx,
        y = Math.floor(i / this.tiler.nx);
      const meshes = this.build(x, y, this.idMaterial, true).meshes.filter((m) => m !== undefined);
      if (!meshes.length) continue;
      this.mapScene.add(...meshes);
      renderer.render(this.mapScene, this.mapCam);
      for (const m of meshes) {
        this.mapScene.remove(m);
        m.geometry.dispose();
      }
    }
    renderer.setRenderTarget(old);
    renderer.autoClear = auto;
    return this.mapNext >= this.mapOrder.length;
  }
  /** Paint the far-away map again, after the graphics card has forgotten it. */
  repaint(): void {
    this.mapNext = 0;
  }

  /** New voltages from the simulation. They are eased towards, not jumped to: see `ease`. */
  setState(level: Uint8Array, busy: Uint8Array, ram: Uint8Array, other?: { odd: Uint8Array; ram: Uint8Array }): void {
    this.want.set(level);
    this.busy.set(busy);
    this.want[0] = 0;
    this.want[1] = 255;
    for (let i = 0; i < 65536; i++) {
      this.bitData[i * 2] = (ram[i >> 3] >> (i & 7)) & 1 ? 255 : 0;
      this.bitData[i * 2 + 1] = other && (other.ram[i >> 3] >> (i & 7)) & 1 ? 255 : 0;
    }
    if (other) for (let i = 0; i < this.odd.length; i++) this.odd[i] = Math.max(other.odd[i], this.odd[i] * 0.86);
    else this.odd.fill(0);
    this.many = 0;
    if (other) for (const v of other.odd) if (v) this.many++;
    this.bitTex.needsUpdate = true;
  }
  /** Set the voltage of a wire inside a cell, which the simulation does not know about. */
  setNode(node: number, v: number): void {
    this.want[node] = v;
  }
  /** Voltages take a moment to rise and fall. `tau` is that moment, in seconds of watching. */
  ease(dt: number, tau: number): void {
    const d = this.stateData,
      { want, volts, busy } = this,
      k = tau <= 0 ? 1 : 1 - Math.exp(-dt / tau);
    for (let i = 0; i < want.length; i++) {
      const v = (volts[i] += (want[i] - volts[i]) * k);
      d[i * 4] = v + 0.5;
    }
    for (let i = 0; i < busy.length; i++) {
      d[i * 4 + 1] = busy[i];
      d[i * 4 + 2] = Math.max(this.odd[i], this.marked[i]);
    }
    const near = (u: THREE.IUniform, to: number) => {
      u.value += (to - (u.value as number)) * Math.min(1, dt * 2.5);
    };
    near(this.u.uApart, this.apart);
    near(this.u.uMany, this.apart * Math.min(1, Math.max(0, (this.many - 60) / 700)));
    this.stateTex.needsUpdate = true;
  }
  /** One bit of the chip's memory, as last reported. */
  bit(i: number): number {
    return this.bitData[i * 2] ? 1 : 0;
  }
  mark(node: number, on: number): void {
    this.marked[node] = on;
  }

  update(rig: Rig, height: number): void {
    this.frame++;
    const x0 = this.centre.x - (this.layout.w / 2) * UNIT,
      y0 = this.centre.y - (this.layout.h / 2) * UNIT,
      z0 = this.centre.z;
    rig.place(this.group, x0, y0, z0, UNIT);
    this.u.uPx.value = rig.pixel(height) / UNIT;
    (this.u.uViewRot.value as THREE.Matrix4).extractRotation(rig.camera.matrixWorld);
    this.peel(rig);
    this.u.uFocusZ.value = (rig.target.z - z0) / UNIT;
    // Far away the map is enough; close up it only fills in for tiles that are still being built.
    const near = rig.dist < 0.9e-3;
    this.map.visible = rig.dist > 25e-6;

    // Which patch of the chip can we see?
    let ax = Infinity,
      ay = Infinity,
      bx = -Infinity,
      by = -Infinity;
    for (const [nx, ny] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const h = rig.hit(nx, ny, z0) ?? { x: rig.target.x + nx * rig.dist * 4, y: rig.target.y + ny * rig.dist * 4 };
      ax = Math.min(ax, h.x);
      bx = Math.max(bx, h.x);
      ay = Math.min(ay, h.y);
      by = Math.max(by, h.y);
    }
    const span = TILE * UNIT,
      T = this.tiler;
    const tx0 = Math.max(0, Math.floor((ax - x0) / span)),
      tx1 = Math.min(T.nx - 1, Math.floor((bx - x0) / span));
    const ty0 = Math.max(0, Math.floor((ay - y0) / span)),
      ty1 = Math.min(T.ny - 1, Math.floor((by - y0) / span));
    for (const b of this.tiles.values()) for (const m of b.meshes) if (m) m.visible = false;
    const want: [d: number, x: number, y: number][] = [];
    const cx = (rig.target.x - x0) / span - 0.5,
      cy = (rig.target.y - y0) / span - 0.5;
    if (near) for (let y = ty0; y <= ty1; y++) for (let x = tx0; x <= tx1; x++) want.push([Math.hypot(x - cx, y - cy), x, y]);
    want.sort((a, b) => a[0] - b[0]);
    const show = this.u.uShow.value as number[],
      on = [show.slice(0, 9), show.slice(9, 13), show.slice(13)].map(
        (s, g) => s.some((v) => v > 0.004) && (g === 2 || rig.dist < (g ? 5.5e-4 : 4e-4)),
      );
    const lids = rig.dist > 60e-6,
      t0 = performance.now();
    this.rects = 0;
    for (const [, x, y] of want) {
      const key = y * T.nx + x;
      let b = this.tiles.get(key);
      if (!b) {
        if (performance.now() - t0 > 7) continue;
        b = this.make(x, y);
        this.tiles.set(key, b);
      }
      b.used = this.frame;
      b.meshes.forEach((m, g) => {
        if (!m || !on[g]) return;
        m.visible = true;
        const geo = m.geometry as THREE.InstancedBufferGeometry;
        geo.setDrawRange(0, lids ? 6 : 30);
        this.rects += geo.instanceCount;
      });
    }
    this.evict();
  }

  /** Upper layers dissolve as the camera sinks towards them, so there is always a way further down. */
  private peel(rig: Rig): void {
    const show = this.u.uShow.value as number[],
      d = (rig.dist * 1e6) / (1 + 1.6 * this.over);
    const gone: [LayerName[], number, number][] = [
      [['met5', 'via4'], 45, 70],
      [['met4', 'via3'], 26, 42],
      [['met3', 'via2'], 15, 24],
      [['met2', 'via'], 8, 13],
      [['met1', 'mcon'], 4.2, 7],
      [['li1'], 1.6, 2.6],
      [['licon'], 0.9, 1.4],
    ];
    show.fill(1);
    for (const [ls, a, b] of gone) for (const l of ls) show[LAYER[l]] = ease(a, b, d);
  }

  private make(x: number, y: number): Built {
    const b = this.build(x, y, this.material, false);
    for (const m of b.meshes) if (m) this.group.add(m);
    return b;
  }
  private build(x: number, y: number, material: THREE.Material, lids: boolean): Built {
    const t = this.tiler.build(x, y);
    let rects = 0;
    const meshes = t.rects.map((r, g) => {
      if (!r.length) return undefined;
      const geo = new THREE.InstancedBufferGeometry();
      geo.setAttribute('corner', this.base.getAttribute('corner'));
      geo.setAttribute('face', this.base.getAttribute('face'));
      geo.setIndex(this.base.index);
      const a = new THREE.InstancedBufferAttribute(r, 4);
      a.gpuType = THREE.IntType;
      geo.setAttribute('rect', a);
      geo.setAttribute('info', new THREE.InstancedBufferAttribute(t.info[g], 1));
      geo.instanceCount = t.info[g].length;
      rects += geo.instanceCount;
      if (lids) geo.setDrawRange(0, 6);
      const m = new THREE.Mesh(geo, material);
      m.position.set(x * TILE, y * TILE, 0);
      if (!lids)
        m.onBeforeRender = () => {
          this.u.uCutHere.value = (this.u.uCut.value as number) - y * TILE;
          this.material.uniformsNeedUpdate = true;
        };
      m.frustumCulled = false;
      m.renderOrder = GROUPS - g;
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
      for (const m of b.meshes)
        if (m) {
          this.group.remove(m);
          m.geometry.dispose();
        }
      this.tiles.delete(k);
      total -= b.rects;
    }
  }
}
