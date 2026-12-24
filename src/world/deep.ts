import * as THREE from 'three';
import { LAYER, UNIT_NM } from '../data/layout.ts';
import type { Die } from './die/die.ts';
import { BIT_BASE, TILE } from './die/tiles.ts';
import { SURFACE, along } from './dive.ts';
import { DIE } from './places.ts';
import type { Rig } from './rig.ts';

/**
 * Below about three micrometres the chip is sliced open right where you are looking, like a cake, so you
 * can see into the silicon: the source and drain, the channel under the gate with its electrons, and
 * finally the atoms. Lengths here are in nanometres, measured from `anchor`.
 */

const NM = 1e-9,
  WIN = 2048; // the slice covers 2048 x 5 nm
export const Kind = { Trench: 0, N: 1, P: 2, NTap: 3, PTap: 4, NGate: 5, PGate: 6 } as const;
export type Kind = (typeof Kind)[keyof typeof Kind];
/** Stretch of silicon along the slice. */
export interface Region {
  kind: Kind;
  x0: number;
  x1: number;
  net: number;
  well: boolean;
}

const FACE_VERT = /* glsl */ `
uniform vec4 uMid; out vec2 p;
void main() { p = uMid.xy + position.xz * uMid.zw; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FACE_FRAG = /* glsl */ `
precision highp float;
in vec2 p;                       // nm along the slice, nm above the silicon surface
uniform highp sampler2D uSlice;  // kind + 8 if in the well, net, distance to source/drain, distance to trench
uniform sampler2D uState, uBits;
uniform float uX0, uPx, uShow, uTime, uAtoms;
out vec4 color;
vec4 slice(float x) { return texelFetch(uSlice, ivec2(clamp(int(floor(x / 5.0)), 0, ${WIN - 1}), 0), 0); }
float volt(float n) { int i = int(n + 0.5); if (i >= 131072) { int b = (i - 131072) >> 1; float v = texelFetch(uBits, ivec2(b & 255, b >> 8), 0).r; return ((i - 131072) & 1) == 1 ? 1.0 - v : v; } return i < 2 ? float(i) : i == 65535 ? 0.0 : texelFetch(uState, ivec2(i & 511, i >> 9), 0).r; }
float hash(vec2 q) { return fract(sin(dot(q, vec2(12.9898, 78.233))) * 43758.5453); }
float edge(float d, float w) { return 1.0 - smoothstep(0.0, w, abs(d)); }
void main() {
  float x = p.x + uX0, deep = -p.y;
  vec4 s = slice(x);
  int k = int(s.r + 0.5); bool well = k >= 8; k &= 7;
  float a = x / 5.0 - 0.5, f = fract(a);
  vec2 dist = mix(slice((floor(a) + 0.5) * 5.0).ba, slice((floor(a) + 1.5) * 5.0).ba, f);
  bool gate = k >= 5;
  vec3 c;
  if (deep < 0.0) {
    if (gate) {
      if (deep < -4.1) discard;                                     // the gate's insulator: 4 nm of glass
      c = vec3(0.42, 0.62, 0.70);
    } else {
      // Either side of a gate leans a sliver of nitride, which kept the source and drain at arm's length while they were made.
      float in_ = -dist.x; if (k == 0 || k > 2 || in_ < 0.0 || in_ > 48.0 || -dist.y < in_ + 12.0) discard;
      float out_ = length(vec2(in_ / 46.0, max(0.0, -deep - 60.0) / 115.0)) - 1.0; if (out_ > 0.0) discard;
      c = mix(vec3(0.090, 0.135, 0.190), vec3(0.24, 0.34, 0.43), smoothstep(-0.30, 0.0, out_)) * (0.8 + 0.4 * (1.0 - smoothstep(0.0, 170.0, -deep)));
    }
  } else {
    vec3 body = well ? vec3(0.085, 0.050, 0.150) : vec3(0.030, 0.050, 0.130);
    body *= 1.25 - 0.55 * smoothstep(0.0, 900.0, deep);
    // Source and drain: soaked in from above, so the edge is round and soft.
    float r = 55.0; vec2 q = vec2(dist.x - 12.0, deep - 115.0) + r;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    bool n = k == 1 || k == 3 || (k == 5);
    vec3 ink = n ? vec3(0.055, 0.34, 0.31) : vec3(0.30, 0.17, 0.44);
    float v = volt(s.g), side = 0.0;
    if (gate) { v = 0.0; }
    vec3 hot = mix(vec3(1.0, 0.16, 0.04), vec3(1.0, 0.60, 0.20), v);
    vec3 soak = mix(ink, hot * 0.75, v * 0.62) * (1.0 - 0.35 * smoothstep(0.0, 115.0, deep));
    c = mix(body, soak, 1.0 - smoothstep(-26.0, 5.0, d));
    c *= 1.0 - 0.35 * smoothstep(0.0, 26.0, d) * (1.0 - smoothstep(26.0, 95.0, d));       // emptied of charge
    c += ink * 0.55 * edge(d - 4.0, max(2.2, uPx * 1.5));
    // The channel: a skin of charge a few nanometres deep, there only while the gate says so.
    if (gate) {
      float g = volt(s.g), on = smoothstep(0.35, 0.85, k == 5 ? g : 1.0 - g);
      vec3 charge = k == 5 ? vec3(0.35, 0.85, 1.0) : vec3(1.0, 0.42, 0.62);
      c += charge * on * (1.0 - 0.75 * uAtoms) * (0.95 * exp(-deep / 4.0) + 0.22 * exp(-deep / 26.0)) * (0.9 + 0.1 * sin(x * 0.15 - uTime * 5.0));
    }
    // Trenches of glass keep neighbours apart.
    float t = max(-(dist.y + deep * 0.06), deep - 330.0);
    if (k == 0 || dist.y > 0.0) c = mix(c, vec3(0.155, 0.205, 0.255) * (1.0 - 0.3 * smoothstep(0.0, 330.0, deep)), 1.0 - smoothstep(-3.0, max(1.0, uPx), t));
    c += vec3(0.10, 0.14, 0.17) * edge(t, max(2.5, uPx * 1.4)) * step(deep, 332.0) * (dist.y > -30.0 ? 1.0 : 0.0);
  }
  c *= 0.94 + 0.12 * hash(floor(p / max(uPx * 1.5, 0.3)));
  c *= 1.0 - 0.80 * uAtoms;
  color = vec4(c, uShow);
}`;

const ATOM_VERT = /* glsl */ `
in vec2 corner; in vec4 atom; in vec2 look;   // atom: position, phase; look: kind, size
uniform float uTime, uShow, uNm;
out vec2 q; flat out float vKind; flat out float vDeep; flat out float vFade;
void main() {
  q = corner; vKind = look.x;
  // Everything is always trembling: this is what "room temperature" is.
  vec3 wob = 0.010 * vec3(sin(uTime * 9.1 + atom.w), sin(uTime * 7.7 + atom.w * 1.7), sin(uTime * 8.3 + atom.w * 2.3));
  vec4 mv = modelViewMatrix * vec4(atom.xyz + wob, 1.0);
  vDeep = atom.y; vFade = uShow;
  mv.xy += corner * look.y * uNm;
  gl_Position = projectionMatrix * mv;
}`;
const ATOM_FRAG = /* glsl */ `
precision highp float;
in vec2 q; flat in float vKind; flat in float vDeep; flat in float vFade;
uniform float uOn, uLift;
uniform vec3 uCharge;
out vec4 color;
void main() {
  float r2 = dot(q, q); if (r2 > 1.0) discard;
  float w = fwidth(r2), a = (1.0 - smoothstep(1.0 - 1.6 * w, 1.0, r2)) * vFade;
  vec3 n = vec3(q, sqrt(max(0.0, 1.0 - r2)));
  int k = int(vKind + 0.5);
  vec3 base = k == 0 ? vec3(0.16, 0.27, 0.52) : k == 1 ? vec3(0.50, 0.55, 0.62) : k == 2 ? vec3(0.62, 0.13, 0.17) : k == 4 ? vec3(0.42, 0.16, 0.42) : vec3(0.95, 0.66, 0.20);
  float l = max(0.0, dot(n, normalize(vec3(-0.45, 0.75, 0.6)))), rim = pow(clamp(1.0 - n.z, 0.0, 1.0), 3.0);
  vec3 c = base * (0.16 + 1.15 * l) + pow(max(0.0, dot(reflect(vec3(0.0, 0.0, -1.0), n), normalize(vec3(-0.45, 0.75, 0.6)))), 24.0) * 0.55 + rim * base * 0.8;
  if (k == 0) c += uCharge * uOn * (0.10 + 0.35 * rim);
  if (k == 3) c += base * 0.35;
  c *= exp(-vDeep * 0.75);
  color = vec4(c, a);
}`;
const BOND_VERT = /* glsl */ `
in vec2 corner; in vec3 from; in vec3 to;
uniform float uNm, uShow; out float across; flat out float vDeep; flat out float vFade;
void main() {
  vec4 a = modelViewMatrix * vec4(from, 1.0), b = modelViewMatrix * vec4(to, 1.0);
  vec2 d = normalize(b.xy - a.xy + 1e-6), s = vec2(-d.y, d.x) * 0.026 * uNm;
  a.z -= 0.115 * uNm; b.z -= 0.115 * uNm;           // sticks start behind the balls they join
  vec4 m = mix(a, b, corner.y * 0.5 + 0.5); m.xy += s * corner.x; across = corner.x; vDeep = from.y; vFade = uShow;
  gl_Position = projectionMatrix * m;
}`;
const BOND_FRAG = /* glsl */ `
precision highp float; in float across; flat in float vDeep; flat in float vFade; out vec4 color;
void main() { float z = sqrt(max(0.0, 1.0 - across * across)); color = vec4(vec3(0.14, 0.20, 0.33) * (0.25 + z) * exp(-vDeep * 0.75), vFade); }`;
const SPARK_VERT = /* glsl */ `
in vec2 corner; in vec4 spark;           // x, z in nm, brightness, sign
uniform float uSize, uNm; out vec2 q; flat out vec2 v;
void main() { q = corner; v = spark.zw; vec4 mv = modelViewMatrix * vec4(spark.x, 0.0, spark.y, 1.0); mv.xy += corner * uSize * uNm; gl_Position = projectionMatrix * mv; }`;
const SPARK_FRAG = /* glsl */ `
precision highp float; in vec2 q; flat in vec2 v; uniform float uSoft, uShow; out vec4 color;
void main() {
  float r = length(q); if (r > 1.0) discard;
  // Electrons are bright points. Holes, the gaps they leave, are drawn as rings.
  float dot_ = exp(-r * r * mix(9.0, 3.2, uSoft)), off = (r - 0.42) * 7.0, ring = exp(-off * off) * 0.9;
  vec3 c = v.y > 0.0 ? vec3(0.45, 0.88, 1.0) * dot_ + vec3(0.7) * exp(-r * r * 40.0) * (1.0 - uSoft) : vec3(1.0, 0.45, 0.62) * mix(ring, dot_, uSoft);
  color = vec4(c * v.x * uShow * (1.0 - 0.80 * uSoft) * (1.0 - smoothstep(0.7, 1.0, r)), 0.0);
}`;

const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('corner', new THREE.Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};
const hash = (a: number, b: number, c: number, d = 0) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647) ^ Math.imul(d | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Silicon seen along [110]: the repeating box is 0.384 x 0.384 x 0.543 nm and holds four atoms. */
const AX = 0.384,
  AY = 0.384,
  AZ = 0.5431,
  MAX_ATOMS = 120000,
  MAX_BONDS = 24000,
  MAX_SPARKS = 900;
const CELL = [
  [0, 0, 0],
  [0.5, 0.5, 0.5],
  [0.5, 0, 0.25],
  [0, 0.5, 0.75],
];
/** The marked atom sits this far under the gate's glass. */
export const DEPTH = 1.5,
  GAP = 9.6;

export class Deep {
  readonly group = new THREE.Group();
  /** where nanometre coordinates start: on the slice, at the silicon surface; metres */
  readonly anchor = { x: 0, y: 0, z: DIE.z + SURFACE * 1e-6 };
  regions: Region[] = [];
  private readonly die: Die;
  private readonly slice = new Float32Array(WIN * 4);
  private readonly sliceTex: THREE.DataTexture;
  private readonly face: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly lid: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly atoms: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly bonds: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly sparks: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly shell: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private readonly tiles = new Map<number, ReturnType<Die['tiler']['build']>>();
  private madeAt = { x: 1e9, y: 0, d: 0, cut: 0 };
  private bondsOn = false;
  private time = 0;
  private cutAt = -1;
  /** electrons and holes: x, depth, speed, charge sign */
  private readonly px = new Float32Array(MAX_SPARKS * 4);
  private readonly bright = new Float32Array(MAX_SPARKS);

  constructor(die: Die) {
    this.die = die;
    this.sliceTex = new THREE.DataTexture(this.slice, WIN, 1, THREE.RGBAFormat, THREE.FloatType);
    const mat = (v: string, f: string, u: Record<string, unknown>, more: THREE.ShaderMaterialParameters = {}) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: v,
        fragmentShader: f,
        uniforms: Object.fromEntries(Object.entries(u).map(([k, value]) => [k, { value }])),
        ...more,
      });
    this.face = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2),
      mat(
        FACE_VERT,
        FACE_FRAG,
        {
          uSlice: this.sliceTex,
          uState: die.stateTex,
          uBits: die.bitTex,
          uX0: 0,
          uPx: 1,
          uShow: 1,
          uTime: 0,
          uAtoms: 0,
          uMid: new THREE.Vector4(),
        },
        { alphaToCoverage: true, side: THREE.DoubleSide },
      ),
    );
    this.lid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x0b1119, transparent: true }));
    const alloc = (g: THREE.InstancedBufferGeometry, name: string, n: number, size: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
    };
    const ga = quad();
    alloc(ga, 'atom', MAX_ATOMS, 4);
    alloc(ga, 'look', MAX_ATOMS, 2);
    ga.instanceCount = 0;
    this.atoms = new THREE.Mesh(
      ga,
      mat(
        ATOM_VERT,
        ATOM_FRAG,
        { uTime: 0, uShow: 1, uNm: 1, uOn: 0, uLift: 0, uCharge: new THREE.Color(0x59d9ff) },
        { alphaToCoverage: true },
      ),
    );
    const gb = quad();
    alloc(gb, 'from', MAX_BONDS, 3);
    alloc(gb, 'to', MAX_BONDS, 3);
    gb.instanceCount = 0;
    this.bonds = new THREE.Mesh(gb, mat(BOND_VERT, BOND_FRAG, { uNm: 1, uShow: 1 }, { alphaToCoverage: true, side: THREE.DoubleSide }));
    const gs = quad();
    alloc(gs, 'spark', MAX_SPARKS, 4);
    gs.instanceCount = 0;
    this.sparks = new THREE.Mesh(
      gs,
      mat(
        SPARK_VERT,
        SPARK_FRAG,
        { uSize: 1, uNm: 1, uSoft: 0, uShow: 1 },
        {
          transparent: true,
          depthWrite: false,
          depthTest: false,
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneFactor,
        },
      ),
    );
    // The marked atom: a bubble with something inside.
    this.shell = new THREE.Mesh(
      new THREE.SphereGeometry(0.17, 48, 32),
      mat(
        'out vec3 n; out vec3 v; void main(){ n = normalMatrix * normal; vec4 mv = modelViewMatrix * vec4(position, 1.0); v = -mv.xyz; gl_Position = projectionMatrix * mv; }',
        'precision highp float; in vec3 n; in vec3 v; uniform float uShow; out vec4 color; void main(){ float f = 1.0 - max(0.0, dot(normalize(n), normalize(v))); float spec = pow(max(0.0, dot(normalize(n), normalize(vec3(-0.4, 0.8, 0.7)))), 60.0); color = vec4(vec3(1.0, 0.74, 0.28) * (0.10 + 1.1 * f * f * f) + spec, (0.20 + 0.8 * f * f) * uShow); }',
        { uShow: 1 },
        { transparent: true, depthWrite: false },
      ),
    );
    for (const m of [this.face, this.lid, this.atoms, this.bonds, this.sparks, this.shell]) {
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.face.renderOrder = 12;
    this.lid.renderOrder = 11;
    this.bonds.renderOrder = 13;
    this.atoms.renderOrder = 14;
    this.sparks.renderOrder = 15;
    this.shell.renderOrder = 16;
    for (let i = 0; i < MAX_SPARKS; i++) this.px[i * 4] = NaN;
  }

  /** Read off which bits of silicon lie along the line y = `y` (layout units), near x. */
  private cut(cx: number, y: number): void {
    const T = this.die.tiler,
      x0 = cx - WIN / 2,
      kind = new Uint8Array(WIN),
      net = new Int32Array(WIN).fill(65535),
      well = new Uint8Array(WIN),
      gates = new Int32Array(WIN).fill(-1);
    const ty = Math.floor(y / TILE);
    const wanted = new Set<number>();
    // Cells are filed under the tile their corner is in, so look one tile further out as well.
    for (let j = ty - 1; j <= ty; j++)
      for (let i = Math.floor((x0 - 4000) / TILE); i <= Math.floor((x0 + WIN) / TILE); i++)
        if (i >= 0 && j >= 0 && i < T.nx && j < T.ny) wanted.add(j * T.nx + i);
    for (const k of this.tiles.keys()) if (!wanted.has(k)) this.tiles.delete(k);
    for (const k of wanted) {
      const i = k % T.nx,
        j = Math.floor(k / T.nx),
        t = this.tiles.get(k) ?? this.tiles.set(k, T.build(i, j)).get(k)!,
        r = t.rects[0],
        info = t.info[0],
        ox = i * TILE - x0,
        oy = y - j * TILE;
      for (let n = 0; n < info.length; n++) {
        const l = (info[n] >> 18) & 31;
        if (l > LAYER.pgate) continue;
        if (r[n * 4 + 1] > oy || r[n * 4 + 3] <= oy) continue;
        const a = Math.max(0, Math.round(r[n * 4] + ox)),
          b = Math.min(WIN, Math.round(r[n * 4 + 2] + ox)),
          id = info[n] & 0x3ffff;
        const what =
          l === LAYER.nsd
            ? Kind.N
            : l === LAYER.psd
              ? Kind.P
              : l === LAYER.ntap
                ? Kind.NTap
                : l === LAYER.ptap
                  ? Kind.PTap
                  : l === LAYER.ngate
                    ? Kind.NGate
                    : l === LAYER.pgate
                      ? Kind.PGate
                      : -1;
        for (let u = a; u < b; u++) {
          if (what < 0) well[u] = 8;
          else if (what >= Kind.NGate) {
            gates[u] = id;
            kind[u] = what;
          } else if (gates[u] < 0) {
            kind[u] = what;
            net[u] = id;
          }
        }
      }
    }
    this.regions = [];
    for (let u = 0; u < WIN; u++) {
      const id = gates[u] >= 0 ? gates[u] : net[u],
        last = this.regions[this.regions.length - 1],
        x = (u + x0) * UNIT_NM - this.nmX;
      if (last && last.kind === kind[u] && last.net === id) last.x1 = x + UNIT_NM;
      else this.regions.push({ kind: kind[u] as Kind, x0: x, x1: x + UNIT_NM, net: id, well: !!well[u] });
    }
    // Distances to the nearest source/drain edge and to the nearest trench edge, negative inside.
    const dist = (inside: (u: number) => boolean, out: number) => {
      const d = new Float32Array(WIN).fill(4000);
      let from = -4000,
        was = inside(0);
      const s = this.slice;
      for (let u = 0; u < WIN; u++) {
        const now = inside(u);
        if (now !== was) {
          from = u;
          was = now;
        }
        d[u] = (u - from + 0.5) * 5;
      }
      from = WIN + 4000;
      was = inside(WIN - 1);
      for (let u = WIN - 1; u >= 0; u--) {
        const now = inside(u);
        if (now !== was) {
          from = u + 1;
          was = now;
        }
        d[u] = Math.min(d[u], (from - u - 0.5) * 5);
        s[u * 4 + out] = now ? -d[u] : d[u];
      }
    };
    for (let u = 0; u < WIN; u++) {
      this.slice[u * 4] = kind[u] + well[u];
      this.slice[u * 4 + 1] = gates[u] >= 0 ? gates[u] : net[u];
    }
    dist((u) => kind[u] >= 1 && kind[u] <= 4, 2);
    dist((u) => kind[u] !== 0, 3);
    this.sliceTex.needsUpdate = true;
    this.face.material.uniforms.uX0.value = this.nmX - x0 * UNIT_NM;
  }
  /** the anchor in nanometres from the left edge of the chip */
  private nmX = 0;

  /** Pick a new place to slice; both in layout units. */
  slicing(x: number, y: number): void {
    const { layout } = this.die;
    if (this.cutAt >= 0 && Math.abs(y - this.cutY) < 0.4 && Math.abs(x * UNIT_NM - this.nmX) < 2200) return;
    this.nmX = x * UNIT_NM;
    this.cutY = y;
    this.cutAt = 1;
    this.anchor.x = DIE.x + (x - layout.w / 2) * UNIT_NM * NM;
    this.anchor.y = DIE.y + (y - layout.h / 2) * UNIT_NM * NM;
    this.cut(Math.round(x), Math.floor(y));
    this.madeAt.x = 1e9;
    for (let i = 0; i < MAX_SPARKS; i++) this.px[i * 4] = NaN;
  }
  cutY = 0;

  /** The marked atom nearest to a place, in metres. There is one every ten nanometres or so. */
  siteNear(x: number): { x: number; y: number; z: number } {
    const n = Math.round((x - this.anchor.x) / NM / GAP);
    return { x: this.anchor.x + n * GAP * NM, y: this.anchor.y, z: this.anchor.z - DEPTH * NM };
  }
  /** What the slice is made of at a place (nm from the anchor). */
  at(x: number): Region | undefined {
    return this.regions.find((r) => x >= r.x0 && x < r.x1);
  }
  private volt(n: number): number {
    return n < 2
      ? n
      : n >= BIT_BASE
        ? this.die.bit((n - BIT_BASE) >> 1) ^ (n & 1)
        : n >= this.die.volts.length
          ? 0
          : this.die.volts[n] / 255;
  }

  update(rig: Rig, dt: number, height: number): void {
    const d = rig.dist;
    this.group.visible = d < 4.5e-6;
    const sweep = along(d, [
        [1.7e-6, 0],
        [3.8e-6, 1],
      ]),
      u = this.die.u;
    // The slice sweeps back from the viewer's edge of the picture as you come closer.
    u.uCut.value = d < 4.2e-6 && this.cutAt >= 0 ? this.cutY - (sweep * 5 * d) / (UNIT_NM * NM) : -1e9;
    if (!this.group.visible || this.cutAt < 0) return;
    const atomic = along(d, [
        [3.4e-8, 1],
        [6e-8, 0],
      ]),
      leaving = along(d, [
        [0.62e-9, 0],
        [1.5e-9, 1],
      ]);
    if (atomic > 0) u.uCut.value += 1.4 / UNIT_NM; // room for the atoms in front of the drawn shapes
    this.time += dt;
    rig.place(this.group, this.anchor.x, this.anchor.y, this.anchor.z, NM);
    const tx = (rig.target.x - this.anchor.x) / NM,
      dn = d / NM,
      px = rig.pixel(height) / NM,
      uf = this.face.material.uniforms,
      open = 1 - sweep;
    // the cut face
    this.face.visible = open > 0.02 && d > 2e-9;
    const top = 180,
      bottom = -Math.min(2600, dn * 3.2),
      w = dn * 9;
    this.face.scale.set(w, 1, top - bottom);
    this.face.position.set(tx, atomic > 0 ? 1.3 : -dn * 4e-4 - sweep * 5 * dn, (top + bottom) / 2);
    // The shader wants positions in nanometres, so undo the stretch there.
    uf.uPx.value = px;
    uf.uTime.value = this.time;
    uf.uAtoms.value = atomic;
    uf.uShow.value = Math.min(1, open * 1.6);
    this.face.material.uniforms.uMid.value.set(tx, (top + bottom) / 2, w, top - bottom);
    this.lid.visible = open > 0.02 && d > 2.5e-8;
    this.lid.scale.set(w, dn * 9, 1);
    this.lid.position.set(tx, dn * 4.5 + Math.max(0, this.face.position.y), -3);
    this.lid.material.opacity = open;
    // atoms
    const lattice = atomic * leaving;
    this.atoms.visible = lattice > 0.01;
    this.bonds.visible = this.atoms.visible && d < 2.6e-8;
    if (this.atoms.visible) {
      const m = this.madeAt;
      if (Math.abs(tx - m.x) > dn * 0.22 || d / m.d > 1.25 || d / m.d < 0.72) this.grow(tx, dn, rig.camera.aspect);
      const g = this.at(tx),
        v = g ? this.volt(g.net) : 0,
        on = g?.kind === Kind.NGate ? v : g?.kind === Kind.PGate ? 1 - v : 0,
        ua = this.atoms.material.uniforms;
      ua.uTime.value = this.time;
      ua.uShow.value = lattice;
      ua.uNm.value = NM / d;
      ua.uOn.value = on * on;
      (ua.uCharge.value as THREE.Color).set(g?.kind === Kind.PGate ? 0xff6f9a : 0x59d9ff);
      this.bonds.material.uniforms.uNm.value = NM / d;
      this.bonds.material.uniforms.uShow.value =
        lattice *
        along(d, [
          [1.4e-8, 1],
          [2.6e-8, 0],
        ]);
    }
    this.flow(
      tx,
      dn,
      dt,
      along(d, [
        [1e-9, 0],
        [3e-9, 0.6],
        [2e-8, 1],
        [9e-7, 1],
        [2.2e-6, 0],
      ]),
    );
    const us = this.sparks.material.uniforms;
    us.uNm.value = NM / d;
    us.uSize.value = Math.max(px * 7, Math.min(1.5, dn * 0.1));
    us.uSoft.value = along(d, [
      [1.2e-8, 1],
      [6e-8, 0],
    ]);
    // the one with a console in it
    const site = this.siteNear(rig.target.x);
    this.shell.visible = d < 6e-8 && d > 0.6e-9;
    this.shell.position.set((site.x - this.anchor.x) / NM, 0, -DEPTH);
    this.shell.material.uniforms.uShow.value = along(d, [
      [0.6e-9, 0],
      [1.3e-9, 1],
      [3e-8, 1],
      [6e-8, 0],
    ]);
  }

  /** Fill the view with atoms: crystal below, glass above it, then the grainy silicon of the gate. */
  private grow(tx: number, dn: number, aspect: number): void {
    const half = Math.min(60, dn * 0.27 * Math.max(1, aspect) * 1.5 + 0.8),
      tall = Math.min(46, dn * 0.27 * 1.7 + 0.8),
      mid = -DEPTH,
      z0 = mid - tall,
      z1 = mid + tall;
    const layers = dn < 14 ? 5 : dn < 30 ? 3 : 2,
      atom = this.atoms.geometry.getAttribute('atom') as THREE.InstancedBufferAttribute,
      look = this.atoms.geometry.getAttribute('look') as THREE.InstancedBufferAttribute;
    const A = atom.array as Float32Array,
      K = look.array as Float32Array;
    let n = 0;
    const put = (x: number, y: number, z: number, kind: number, r: number) => {
      if (n >= MAX_ATOMS || Math.abs(x - tx) > half || z < z0 || z > z1) return;
      A[n * 4] = x;
      A[n * 4 + 1] = y;
      A[n * 4 + 2] = z;
      A[n * 4 + 3] = hash(n, 7, 3) * 6.28;
      K[n * 2] = kind;
      K[n * 2 + 1] = r;
      n++;
    };
    const marked = (x: number, z: number, y: number) =>
      y < 0.05 && Math.abs(z + DEPTH) < 0.05 && Math.abs(x / GAP - Math.round(x / GAP)) * GAP < 0.05;
    this.bondsOn = dn < 26;
    const from = this.bonds.geometry.getAttribute('from') as THREE.InstancedBufferAttribute,
      to = this.bonds.geometry.getAttribute('to') as THREE.InstancedBufferAttribute;
    let b = 0;
    const link = (x: number, y: number, z: number, X: number, Y: number, Z: number) => {
      if (b < MAX_BONDS && Z < 0.02) {
        from.setXYZ(b, x, y, z);
        to.setXYZ(b, X, Y, Z);
        b++;
      }
    };
    // Rows are counted from the marked atom, so that it is one of the lattice's own.
    for (let j = Math.floor((z0 + DEPTH) / AZ) - 1; j * AZ - DEPTH < Math.min(z1, 0); j++)
      for (let i = Math.floor((tx - half) / AX) - 1; i <= Math.ceil((tx + half) / AX); i++)
        for (let k = 0; k < layers; k++)
          for (let c = 0; c < 4; c++) {
            const [cx, cy, cz] = CELL[c],
              x = (i + cx) * AX,
              y = (k * 0.5 + cy) * AY,
              z = (j + cz) * AZ - DEPTH;
            if (z > 0 || (cy === 0.5) !== (k % 2 === 1)) continue;
            const Y = Math.floor((k + 1) / 2) * AY + (cy ? -AY / 2 : 0),
              yy = k % 2 ? Y : k * 0.5 * AY;
            void y;
            if (this.at(x)?.kind === Kind.Trench) continue;
            const special = marked(x, z, yy);
            if (!special) put(x, yy, z, 0, 0.098);
            if (this.bondsOn && c < 2) {
              link(x, yy, z, x + AX / 2, yy, z + AZ / 4);
              link(x, yy, z, x - AX / 2, yy, z + AZ / 4);
              link(x, yy, z, x, yy + AY / 2, z - AZ / 4);
              if (yy > 0.05) link(x, yy, z, x, yy - AY / 2, z - AZ / 4);
            }
          }
    // Glass has no pattern: silicon and oxygen, joined up any old how.
    const S = 0.36;
    for (let j = Math.floor(z0 / S); j * S < Math.min(z1, 40); j++)
      for (let i = Math.floor((tx - half) / S); i <= (tx + half) / S; i++)
        for (let k = 0; k < Math.min(3, layers); k++) {
          const r = this.at(i * S),
            gate = !!r && r.kind >= Kind.NGate,
            z = 0.2 + j * S;
          if (j < 0 && r && r.kind !== Kind.Trench) break;
          if (gate && z > 3.95) break;
          if (!gate && z > 14) break;
          const x = (i + hash(i, j, k, 1) * 0.6) * S,
            zz = z + (hash(i, j, k, 2) - 0.5) * 0.16,
            y = k * S + hash(i, j, k, 3) * 0.14;
          put(x, y, zz, 1, 0.085);
          for (let o = 0; o < 2; o++) {
            const a = hash(i, j, k, 4 + o) * 6.28,
              e = hash(i, j, k, 6 + o) - 0.5;
            put(x + Math.cos(a) * 0.16, Math.max(0, y + e * 0.16), zz + Math.sin(a) * 0.16, 2, 0.066);
          }
        }
    // The gate: silicon again, but in grains that point every which way.
    const ca = Math.cos(0.47),
      sa = Math.sin(0.47);
    if (z1 > 4.1)
      for (let j = Math.floor((-half * 1.5) / AZ); j * AZ < (z1 + half) * 1.4; j++)
        for (let i = Math.floor((tx - half * 2.2) / AX); i <= (tx + half * 2.2) / AX; i++)
          for (let k = 0; k < layers; k++)
            for (let c = 0; c < 4; c++) {
              const [cx, cy, cz] = CELL[c];
              if ((cy === 0.5) !== (k % 2 === 1)) continue;
              const u = (i + cx) * AX - tx,
                v = (j + cz) * AZ,
                x = tx + u * ca - v * sa,
                z = 4.2 + u * sa + v * ca;
              if (z < 4.15 || z > z1) continue;
              const r = this.at(x);
              if (r && r.kind >= Kind.NGate) put(x, (k * AY) / 2, z, 4, 0.098);
            }
    this.atoms.geometry.instanceCount = n;
    atom.needsUpdate = true;
    look.needsUpdate = true;
    this.bonds.geometry.instanceCount = b;
    from.needsUpdate = true;
    to.needsUpdate = true;
    Object.assign(this.madeAt, { x: tx, d: dn * NM });
  }

  /** Move the charges about. They jitter on their own and stream when there is a slope to run down. */
  private flow(tx: number, dn: number, dt: number, show: number): void {
    this.sparks.visible = show > 0.01;
    this.sparks.material.uniforms.uShow.value = show;
    if (!this.sparks.visible) return;
    const reach = Math.min(1500, Math.max(12, dn * 0.62)),
      P = this.px,
      a = this.sparks.geometry.getAttribute('spark') as THREE.InstancedBufferAttribute,
      pace = Math.min(1, dn / 700);
    let n = 0;
    const count = Math.min(MAX_SPARKS, 26 + dn * 1.7);
    const deep = (r: Region) => (r.kind >= Kind.NGate ? 5 : 92);
    for (let i = 0; i < count; i++) {
      const o = i * 4;
      let r = this.at(P[o]);
      if (Number.isNaN(P[o]) || Math.abs(P[o] - tx) > reach * 1.15 || !r || r.kind === Kind.Trench) {
        // put it somewhere it is allowed to be
        for (let t = 0; t < 6; t++) {
          P[o] = tx + (Math.random() * 2 - 1) * reach;
          r = this.at(P[o]);
          if (r && r.kind !== Kind.Trench && (r.kind < Kind.NGate || this.open(r) > 0.5)) break;
          r = undefined;
        }
        if (!r) {
          P[o] = NaN;
          continue;
        }
        P[o + 1] = Math.pow(Math.random(), 1.6) * Math.min(deep(r), dn * 0.5 + 4);
        P[o + 2] = 0;
        this.bright[i] = 0;
      }
      const hole = r!.kind === Kind.P || r!.kind === Kind.PGate || r!.kind === Kind.PTap;
      let push = 0;
      if (r!.kind >= Kind.NGate) {
        const k = this.regions.indexOf(r!),
          l = this.regions[k - 1],
          q = this.regions[k + 1];
        if (l && q) push = (this.volt(q.net) - this.volt(l.net)) * (hole ? -1 : 1);
      }
      const kick = (Math.random() - 0.5) * 520 * pace * Math.sqrt(dt * 60);
      P[o + 2] = P[o + 2] * Math.exp(-dt * 9) + kick + push * 5200 * pace * dt;
      const nx = P[o] + P[o + 2] * dt,
        to = this.at(nx);
      const shut = !to || to.kind === Kind.Trench || (to !== r && to.kind >= Kind.NGate && this.open(to) < 0.4 + Math.random() * 0.2);
      if (shut) P[o + 2] *= -0.6;
      else {
        P[o] = nx;
        r = to;
      }
      const limit = Math.min(deep(r!), dn * 0.5 + 4),
        want =
          r!.kind >= Kind.NGate ? Math.min(P[o + 1], 0.8 + 4 * ((i * 0.618) % 1)) : P[o + 1] + (Math.random() - 0.48) * 170 * pace * dt * 6;
      P[o + 1] = Math.min(limit, Math.max(0.6, want));
      const lit = r!.kind >= Kind.NGate ? this.open(r!) : 0.62;
      this.bright[i] += (lit - this.bright[i]) * Math.min(1, dt * 6);
      a.setXYZW(n++, P[o], -P[o + 1], this.bright[i], hole ? -1 : 1);
    }
    this.sparks.geometry.instanceCount = n;
    a.needsUpdate = true;
  }
  /** How open is the channel under this gate? */
  private open(r: Region): number {
    const v = this.volt(r.net);
    return r.kind === Kind.NGate ? v : 1 - v;
  }
}
