import * as THREE from 'three';
import { BODY, BUTTONS, DPAD, MM, PCB, SCREEN, Z } from './places.ts';

/** The console: a see-through plastic toy with a real circuit board inside. Everything here is in millimetres. */

const rounded = (w: number, h: number, r: number, x = 0, y = 0): THREE.Shape => {
  const s = new THREE.Shape(),
    a = x - w / 2,
    b = y - h / 2,
    c = x + w / 2,
    d = y + h / 2;
  s.moveTo(a + r, b);
  s.lineTo(c - r, b);
  s.absarc(c - r, b + r, r, -Math.PI / 2, 0);
  s.lineTo(c, d - r);
  s.absarc(c - r, d - r, r, 0, Math.PI / 2);
  s.lineTo(a + r, d);
  s.absarc(a + r, d - r, r, Math.PI / 2, Math.PI);
  s.lineTo(a, b + r);
  s.absarc(a + r, b + r, r, Math.PI, Math.PI * 1.5);
  return s;
};
const slab = (s: THREE.Shape, depth: number, bevel = 0, seg = 3, curve = 24) =>
  new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: seg,
    curveSegments: curve,
  });
const circle = (x: number, y: number, r: number) => {
  const p = new THREE.Path();
  p.absarc(x, y, r, 0, Math.PI * 2, true);
  return p;
};

export interface ConsoleHooks {
  stateTex: THREE.Texture;
  /** 1 = show what differs between two consoles */ apart: THREE.IUniform;
  netOf: (pin: string) => number;
  /** landing pads on the chip, in millimetres from its middle */ pads: { x: number; y: number; side: string }[];
}

/** Shell colours, from the first console inwards: sea green, grape, atomic orange, ice blue, raspberry. */
const SHELLS = [0x1fae8c, 0x7a55c7, 0xe07a2c, 0x3f8fd6, 0xd0476f];

export class Handheld {
  readonly group = new THREE.Group();
  /** parts that melt away as the camera goes through them */
  private readonly shell = new THREE.Group();
  private readonly shellMats: { m: THREE.MeshPhysicalMaterial; o: number; color?: THREE.Color }[] = [];
  readonly screenTex: THREE.DataTexture;
  private readonly screenData = new Uint8Array(128 * 128);
  private readonly palTex: THREE.DataTexture;
  private readonly palData = new Uint8Array(16 * 4);
  readonly screenMat: THREE.ShaderMaterial;
  private readonly traceMat: THREE.ShaderMaterial;
  private readonly caps: THREE.Object3D[] = [];
  private readonly capZ: number[] = [];
  private readonly leds: { m: THREE.MeshStandardMaterial; net: number; color: THREE.Color }[] = [];
  private readonly label: { ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture };

  constructor(h: ConsoleHooks) {
    this.group.add(this.shell);
    this.screenTex = new THREE.DataTexture(this.screenData, 128, 128, THREE.RedFormat, THREE.UnsignedByteType);
    this.palTex = new THREE.DataTexture(this.palData, 16, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.screenMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { uPx: { value: this.screenTex }, uPal: { value: this.palTex }, uOn: { value: 1 }, uMm: { value: 1 } },
      vertexShader:
        'out vec2 vUv; out vec3 vN; out vec3 vV; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalMatrix * normal; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }',
      fragmentShader: SCREEN_FRAG,
    });
    this.traceMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { uState: { value: h.stateTex }, uDay: { value: 1 }, uApart: h.apart },
      vertexShader:
        'in float net; flat out float vNet; out float vAlong; in float along; void main(){ vNet = net; vAlong = along; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `precision highp float; flat in float vNet; in float vAlong; uniform sampler2D uState; uniform float uDay, uApart; out vec4 c;
        void main(){ int n = int(vNet + 0.5); vec4 s = n < 0 ? vec4(0.0) : texelFetch(uState, ivec2(n & 511, n >> 9), 0);
          vec3 copper = vec3(0.105, 0.055, 0.20); vec3 hot = vec3(1.0, 0.62, 0.26);
          vec3 k = mix(copper, hot, s.r * 0.75) + hot * s.g * 1.2;
          c = vec4(mix(k * (1.0 - 0.7 * uApart), vec3(0.35, 1.0, 0.95) * 2.4, s.b * uApart), 1.0); }`,
    });
    this.board(h);
    this.chip(h.pads);
    this.screen();
    this.buttons();
    this.body();
    this.cartridge();
    this.label = this.cartLabel();
  }

  /** 0 = whole, 1 = gone */
  melt(k: number): void {
    this.shell.visible = k < 0.99;
    for (const { m, o } of this.shellMats) m.opacity = o * (1 - k);
  }
  private readonly tints = SHELLS.map((c) => new THREE.Color(c));
  private painted = 0;
  /** Each console further in is moulded in another colour, so that you can tell you have arrived somewhere new. */
  paint(level: number): void {
    const n = SHELLS.length,
      k = ((level % n) + n) % n;
    if (k === this.painted) return;
    this.painted = k;
    const from = { h: 0, s: 0, l: 0 },
      to = { h: 0, s: 0, l: 0 },
      c = { h: 0, s: 0, l: 0 };
    this.tints[0].getHSL(from);
    this.tints[k].getHSL(to);
    for (const { m, color } of this.shellMats)
      if (color) {
        color.getHSL(c);
        m.color.setHSL(c.h + to.h - from.h, Math.min(1, c.s * (to.s / from.s)), Math.min(1, c.l * (to.l / from.l)));
      }
  }
  press(bits: number): void {
    this.caps.forEach((c, i) => {
      const want = this.capZ[i] - ((bits >> i) & 1 ? 1.1 : 0);
      c.position.z += (want - c.position.z) * 0.4;
    });
    const d = this.dpad,
      tx = ((bits & 1 ? 1 : 0) - (bits & 2 ? 1 : 0)) * -0.09,
      ty = ((bits & 4 ? 1 : 0) - (bits & 8 ? 1 : 0)) * -0.09;
    if (d) {
      d.rotation.y += (tx - d.rotation.y) * 0.4;
      d.rotation.x += (ty - d.rotation.x) * 0.4;
    }
  }
  private dpad?: THREE.Group;

  setScreen(px: Uint8Array, palette: Uint16Array): void {
    this.screenData.set(px);
    this.screenTex.needsUpdate = true;
    for (let i = 0; i < 16; i++) {
      const c = palette[i];
      this.palData[i * 4] = (c >> 8) * 17;
      this.palData[i * 4 + 1] = ((c >> 4) & 15) * 17;
      this.palData[i * 4 + 2] = (c & 15) * 17;
      this.palData[i * 4 + 3] = 255;
    }
    this.palTex.needsUpdate = true;
  }
  setLeds(level: Uint8Array): void {
    for (const l of this.leds) {
      const v = l.net >= 0 ? level[l.net] / 255 : 0;
      l.m.emissiveIntensity = v * 5;
      l.m.color.copy(l.color).multiplyScalar(0.25 + 0.75 * v);
    }
  }
  private readonly cart = new THREE.Group();
  private swap: { at: number; title: string; a: string; b: string; done: () => void; half: boolean } | undefined;
  /** Pull out the cartridge and push in another. `done` is called as it clicks home. */
  setCart(title: string, a: string, b: string, done?: () => void): void {
    if (!done) {
      drawLabel(this.label.ctx, title, a, b);
      this.label.tex.needsUpdate = true;
      return;
    }
    this.swap = { at: this.swap?.at ?? 0, title, a, b, done, half: false };
  }
  /** Move whatever is on the move. */
  update(dt: number): void {
    const s = this.swap;
    if (!s) return;
    s.at = Math.min(1, s.at + dt * 1.9);
    if (s.at >= 0.5 && !s.half) {
      s.half = true;
      drawLabel(this.label.ctx, s.title, s.a, s.b);
      this.label.tex.needsUpdate = true;
    }
    const k = s.at < 0.5 ? 1 - (1 - s.at * 2) ** 3 : 1 - ((s.at - 0.5) * 2) ** 3;
    this.cart.position.y = k * 62;
    this.cart.rotation.x = -k * 0.35;
    if (s.at >= 1) {
      this.cart.position.y = 0;
      this.cart.rotation.x = 0;
      this.swap = undefined;
      s.done();
    }
  }

  private add(
    g: THREE.BufferGeometry,
    m: THREE.Material | THREE.Material[],
    x = 0,
    y = 0,
    z = 0,
    to: THREE.Object3D = this.group,
  ): THREE.Mesh {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    to.add(o);
    return o;
  }

  private body(): void {
    const plastic = (color: number, o: number, extra: THREE.MeshPhysicalMaterialParameters = {}) => {
      const m = new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.16,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.08,
        transparent: true,
        opacity: o,
        depthWrite: false,
        envMapIntensity: 0.55,
        specularIntensity: 0.8,
        ...extra,
      });
      this.shellMats.push({ m, o, color: m.color.clone() });
      return m;
    };
    const { w, h, r } = BODY,
      glass = SHELLS[0];
    const front = rounded(w, h, r);
    front.holes.push(
      new THREE.Path(
        rounded(SCREEN.size + 9, SCREEN.size + 9, 5, SCREEN.x, SCREEN.y)
          .getPoints(12)
          .reverse(),
      ),
    );
    front.holes.push(
      circle(DPAD.x, DPAD.y, 14.4),
      circle(BUTTONS.x + 6.6, BUTTONS.y + 4.4, 6.5),
      circle(BUTTONS.x - 6.6, BUTTONS.y - 4.4, 6.5),
    );
    front.holes.push(
      new THREE.Path(rounded(9, 4, 2, 6.5, -57).getPoints(8).reverse()),
      new THREE.Path(rounded(9, 4, 2, -6.5, -57).getPoints(8).reverse()),
    );
    // The speaker grille is a turtle's back: one plate in the middle, six round it.
    for (let i = 0; i < 7; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6,
        R = i < 6 ? 4.1 : 0,
        p = new THREE.Path();
      for (let k = 0; k <= 6; k++) {
        const q = (-k * Math.PI) / 3,
          X = Math.cos(a) * R + Math.cos(q) * 1.9,
          Y = -68 + Math.sin(a) * R + Math.sin(q) * 1.9;
        if (k) p.lineTo(X, Y);
        else p.moveTo(X, Y);
      }
      front.holes.push(p);
    }
    const f = this.add(slab(front, Z.frontTop - Z.front - 0.7, 0.7), plastic(glass, 0.26), 0, 0, Z.front, this.shell);
    f.renderOrder = 30;
    const ring = rounded(w, h, r);
    ring.holes.push(
      new THREE.Path(
        rounded(w - 3.4, h - 3.4, r - 1.7)
          .getPoints(24)
          .reverse(),
      ),
    );
    const wall = this.add(
      slab(ring, Z.front - Z.back, 0.35, 2),
      plastic(0x14967a, 0.4, { side: THREE.DoubleSide }),
      0,
      0,
      Z.back,
      this.shell,
    );
    wall.renderOrder = 28;
    const back = this.add(slab(rounded(w, h, r), 1, 0.5), plastic(0x0f6f60, 0.94, { depthWrite: true }), 0, 0, Z.back - 1, this.shell);
    back.renderOrder = 2;
    // four posts and their screws
    const post = plastic(glass, 0.35),
      steel = new THREE.MeshStandardMaterial({ color: 0xc9ced6, metalness: 1, roughness: 0.3 });
    for (const [x, y] of [
      [-38, 70],
      [38, 70],
      [-38, -70],
      [38, -70],
    ]) {
      const p = this.add(new THREE.CylinderGeometry(2.6, 3, Z.front - Z.back - 1, 20), post, x, y, (Z.front + Z.back) / 2, this.shell);
      p.rotation.x = Math.PI / 2;
      p.renderOrder = 26;
      const s = this.add(new THREE.CylinderGeometry(1.5, 1.5, 0.8, 20), steel, x, y, Z.boardTop + 0.3);
      s.rotation.x = Math.PI / 2;
    }
  }

  private board(h: ConsoleHooks): void {
    const s = rounded(PCB.w, PCB.h, 14);
    for (const [x, y] of [
      [-38, 70],
      [38, 70],
      [-38, -70],
      [38, -70],
    ])
      s.holes.push(circle(x, y, 3.2));
    const top = boardArt(),
      g = slab(s, Z.boardTop - Z.board - 0.02, 0.01, 1);
    const uv = g.getAttribute('uv'),
      pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / PCB.w + 0.5, pos.getY(i) / PCB.h + 0.5);
    const face = new THREE.MeshPhysicalMaterial({
      map: top.color,
      metalnessMap: top.metal,
      roughnessMap: top.metal,
      metalness: 1,
      roughness: 1,
      clearcoat: 0.35,
      clearcoatRoughness: 0.35,
    });
    this.add(g, [face, new THREE.MeshStandardMaterial({ color: 0x9c8a55, roughness: 0.8 })], 0, 0, Z.board);

    // Copper that knows what it is carrying.
    const v: number[] = [],
      net: number[] = [],
      along: number[] = [];
    for (const r of PCB.routes) {
      const id = h.netOf(r.net);
      let dist = 0;
      for (let i = 1; i < r.pts.length; i++) {
        const [ax, ay, az] = r.pts[i - 1],
          [bx, by, bz] = r.pts[i],
          L = Math.hypot(bx - ax, by - ay);
        if (az !== bz || !L) continue;
        const half = az ? 0.16 : 0.24,
          nx = (-(by - ay) / L) * half,
          ny = ((bx - ax) / L) * half,
          ex = ((bx - ax) / L) * half * 0.4,
          ey = ((by - ay) / L) * half * 0.4,
          z = Z.boardTop + (az ? 0.012 : 0.03);
        const q = [
          [ax - ex + nx, ay - ey + ny],
          [ax - ex - nx, ay - ey - ny],
          [bx + ex - nx, by + ey - ny],
          [bx + ex + nx, by + ey + ny],
        ];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          v.push(q[k][0], q[k][1], z);
          net.push(id);
          along.push(k < 2 ? dist : dist + L);
        }
        dist += L;
      }
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    tg.setAttribute('net', new THREE.Float32BufferAttribute(net, 1));
    tg.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
    this.add(tg, this.traceMat);

    // Small parts: capacitors by the power pins, a crystal, resistors, two lights.
    const tan = new THREE.MeshStandardMaterial({ color: 0xb98d5e, roughness: 0.5 }),
      tin = new THREE.MeshStandardMaterial({ color: 0xd8dade, metalness: 1, roughness: 0.45, envMapIntensity: 0.8 }),
      dark = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.45 });
    const smd = (x: number, y: number, w: number, d: number, hgt: number, body: THREE.Material, flip = false) => {
      const g2 = new THREE.Group();
      g2.position.set(x, y, Z.boardTop);
      if (flip) g2.rotation.z = Math.PI / 2;
      this.group.add(g2);
      this.add(new THREE.BoxGeometry(w * 0.6, d, hgt), body, 0, 0, hgt / 2, g2);
      for (const e of [-1, 1]) this.add(new THREE.BoxGeometry(w * 0.2, d * 1.02, hgt * 1.03), tin, e * w * 0.4, 0, hgt / 2, g2);
    };
    for (const [x, y, f] of [
      [-19, 6, 0],
      [-22.5, -4, 1],
      [-22.5, -10, 1],
      [20, -26, 0],
      [-8, -33, 0],
      [27, -12, 1],
      [27, -16, 1],
      [22, 3, 0],
    ] as const)
      smd(x, y, 2.2, 1.25, 1.1, tan, !!f);
    for (const [x, y, f] of [
      [33, 6, 0],
      [33, 1.5, 0],
      [-30, 62, 1],
      [-26.5, 62, 1],
      [5.4, -61.5, 1],
      [-5.4, -61.5, 1],
      [16.5, -30, 0],
    ] as const)
      smd(x, y, 2, 1.1, 0.6, dark, !!f);
    const xtal = this.add(slab(rounded(8.4, 3.6, 1.75), 2.2, 0.25), tin, 12, -38.5, Z.boardTop + 0.2);
    xtal.renderOrder = 1;
    const led = (net: string, color: number, x: number, y: number) => {
      const c = new THREE.Color(color),
        m = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0, roughness: 0.25 });
      this.add(new THREE.BoxGeometry(1.8, 1.1, 0.9), m, x, y, Z.boardTop + 0.45);
      this.leds.push({ m, net: h.netOf(net), color: c });
    };
    led('heart', 0x46ff9a, 37, 6);
    led('halted', 0xff3020, 37, 1.5);
    // speaker
    const sp = this.add(new THREE.CylinderGeometry(7.6, 7.6, 2.6, 48), dark, 0, -68, Z.boardTop + 1.3);
    sp.rotation.x = Math.PI / 2;
    const cone = this.add(
      new THREE.SphereGeometry(9, 40, 12, 0, Math.PI * 2, 0, 0.72),
      new THREE.MeshStandardMaterial({ color: 0x3a3f49, roughness: 0.35, metalness: 0.4 }),
      0,
      -68,
      Z.boardTop - 4.4,
    );
    cone.rotation.x = Math.PI / 2;
    // cartridge slot
    this.add(new THREE.BoxGeometry(60, 6, 5), dark, 0, 66.5, Z.boardTop + 2.2);
  }

  private chip(pads: ConsoleHooks['pads']): void {
    const [cx, cy] = PCB.chip,
      g = new THREE.Group();
    g.position.set(cx, cy, 0);
    this.group.add(g);
    const base = Z.boardTop + 0.25,
      top = Z.chipTop,
      floor = Z.dieTop - 0.06;
    const ceramic = new THREE.MeshPhysicalMaterial({ color: 0x5c4460, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xffc766, metalness: 1, roughness: 0.34, envMapIntensity: 1.1 }),
      floorGold = new THREE.MeshStandardMaterial({ color: 0xc98f3e, metalness: 1, roughness: 0.62, envMapIntensity: 0.7 });
    const R = 4.6; // the window
    this.add(slab(rounded(24, 24, 1.2), floor - 0.2 - base, 0), ceramic, 0, 0, base, g);
    const lid = rounded(24, 24, 1.2);
    lid.holes.push(circle(0, 0, R));
    this.add(slab(lid, top - floor + 0.05, 0.12, 2, 64), ceramic, 0, 0, floor - 0.2, g);
    const rim = new THREE.Shape();
    rim.absarc(0, 0, R + 1.15, 0, Math.PI * 2, false);
    rim.holes.push(circle(0, 0, R - 0.02));
    this.add(slab(rim, 0.12, 0.05, 2, 72), gold, 0, 0, top - 0.02, g);
    this.add(new THREE.CircleGeometry(R + 0.6, 64), floorGold, 0, 0, floor - 0.13, g); // the die sits on a gold floor
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.02,
      transparent: true,
      opacity: 0.1,
      clearcoat: 1,
      clearcoatRoughness: 0,
      depthWrite: false,
    });
    this.shellMats.push({ m: glass, o: 0.1 });
    const win = this.add(new THREE.CircleGeometry(R, 64), glass, 0, 0, top - 0.25, g);
    win.renderOrder = 20;

    // Legs, bond fingers and the gold wires between them and the pads of the die.
    const legs = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: 0xffc766, metalness: 1, roughness: 0.5, envMapIntensity: 0.85 }),
        80,
      ),
      m4 = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      zAxis = new THREE.Vector3(0, 0, 1);
    const wires: number[] = [],
      idx: number[] = [];
    let n = 0;
    const dirs: [side: 'n' | 'e' | 's' | 'w', ang: number][] = [
      ['s', 0],
      ['e', Math.PI / 2],
      ['n', Math.PI],
      ['w', -Math.PI / 2],
    ];
    const fingers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), gold, 40);
    for (const [s, ang] of dirs)
      for (let i = 0; i < 10; i++) {
        q.setFromAxisAngle(zAxis, ang);
        const t = (s === 's' || s === 'e' ? 1 : -1) * (i - 4.5);
        const put = (mesh: THREE.InstancedMesh, k: number, along: number, out: number, z: number, w: number, d: number, hgt: number) => {
          const p = new THREE.Vector3(along, -out, z).applyQuaternion(q);
          mesh.setMatrixAt(k, m4.compose(p, q, new THREE.Vector3(w, d, hgt)));
          return p;
        };
        put(legs, n, t * PCB.lead, 12.6, base + 0.7, 0.8, 1.6, 0.16);
        put(legs, n + 1, t * PCB.lead, 14.1, base - 0.12, 0.8, 1.7, 0.16);
        const f = put(fingers, n / 2, t * 0.42, 3.15, floor + 0.36, 0.24, 1.25, 0.05);
        n += 2;
        // from the pad on the die (see die geometry) up, over and down to the finger
        const along = s === 'n' || s === 's' ? 'x' : 'y',
          here = pads.filter((p) => p.side === s).sort((p, r) => p[along] - r[along])[i] ?? { x: 0, y: 0 };
        const pad = new THREE.Vector3(here.x, here.y, Z.dieTop + 0.008);
        const tip = new THREE.Vector3(t * 0.42, -2.7, floor + 0.385).applyQuaternion(q);
        const c = new THREE.CubicBezierCurve3(
          pad,
          pad
            .clone()
            .lerp(tip, 0.1)
            .setZ(Z.dieTop + 0.34),
          pad
            .clone()
            .lerp(tip, 0.55)
            .setZ(Z.dieTop + 0.38),
          tip,
        );
        tube(c, 0.0127, wires, idx);
        void f;
      }
    // a shelf inside the cavity for the fingers
    const shelf = new THREE.Shape();
    shelf.absarc(0, 0, R + 0.5, 0, Math.PI * 2, false);
    shelf.holes.push(new THREE.Path(rounded(4.7, 4.7, 0.3).getPoints(6).reverse()));
    this.add(slab(shelf, 0.42, 0, 1, 64), ceramic, 0, 0, floor - 0.1, g);
    g.add(legs, fingers);
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
    wg.setIndex(idx);
    wg.computeVertexNormals();
    this.add(wg, gold, 0, 0, 0, g);
    const dot = this.add(new THREE.CircleGeometry(0.7, 32), gold, -10.2, 10.2, top + 0.13, g);
    dot.renderOrder = 1;
    const mark = canvasTexture(1024, 256, (c) => {
      c.fillStyle = '#ffd68a';
      c.textAlign = 'center';
      c.font = '600 118px "Recursive Variable", sans-serif';
      c.fillText('TURTLE‑1', 512, 118);
      c.font = '400 62px "Recursive Variable", sans-serif';
      c.fillText('RV32E  8 KB  2026', 512, 208);
    });
    const text = this.add(
      new THREE.PlaneGeometry(17, 4.25),
      new THREE.MeshStandardMaterial({ map: mark, transparent: true, metalness: 0.9, roughness: 0.35 }),
      0,
      -9.0,
      top + 0.125,
      g,
    );
    text.renderOrder = 1;
  }

  private screen(): void {
    const s = SCREEN.size,
      dark = new THREE.MeshPhysicalMaterial({ color: 0x0b0d11, roughness: 0.35, clearcoat: 0.6 });
    this.add(slab(rounded(s + 6, s + 6, 2.5, SCREEN.x, SCREEN.y), 3.2, 0.3), dark, 0, 0, Z.screen - 3.8);
    const flex = this.add(
      new THREE.BoxGeometry(26, 6, 0.25),
      new THREE.MeshStandardMaterial({ color: 0xc88a2e, roughness: 0.45 }),
      0,
      7.6,
      Z.boardTop + 0.9,
    );
    flex.rotation.x = 0.35;
    this.add(
      new THREE.BoxGeometry(27, 3, 1.5),
      new THREE.MeshStandardMaterial({ color: 0xe8e6df, roughness: 0.6 }),
      0,
      6.2,
      Z.boardTop + 0.7,
    );
    this.add(new THREE.PlaneGeometry(s, s), this.screenMat, SCREEN.x, SCREEN.y, Z.screen);
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x9fd8d0,
      transparent: true,
      opacity: 0.05,
      roughness: 0.03,
      envMapIntensity: 0.35,
      specularIntensity: 0.5,
      depthWrite: false,
    });
    this.shellMats.push({ m: glass, o: 0.05 });
    const g = this.add(slab(rounded(s + 8.6, s + 8.6, 4.8, SCREEN.x, SCREEN.y), 0.5, 0.2), glass, 0, 0, Z.front + 0.3, this.shell);
    g.renderOrder = 31;
  }

  private buttons(): void {
    const cap = (color: number) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2 });
    const sand = cap(0xf3e3c4);
    const pad = new THREE.Group();
    pad.position.set(DPAD.x, DPAD.y, Z.front + 0.4);
    this.group.add(pad);
    this.dpad = pad;
    const x = new THREE.Shape(),
      a = 3.9,
      b = 12.4,
      r = 1.1;
    x.moveTo(-a + r, -b);
    for (const [px, py] of [
      [a - r, -b],
      [a, -b + r],
      [a, -a],
      [b - r, -a],
      [b, -a + r],
      [b, a - r],
      [b - r, a],
      [a, a],
      [a, b - r],
      [a - r, b],
      [-a + r, b],
      [-a, b - r],
      [-a, a],
      [-b + r, a],
      [-b, a - r],
      [-b, -a + r],
      [-b + r, -a],
      [-a, -a],
      [-a, -b + r],
    ])
      x.lineTo(px, py);
    this.add(slab(x, 1.9, 0.6, 4), sand, 0, 0, 0, pad);
    this.add(new THREE.CylinderGeometry(8, 8, 6, 24).rotateX(Math.PI / 2), sand, 0, 0, -3.4, pad);
    const dish = this.add(new THREE.SphereGeometry(6, 32, 8, 0, Math.PI * 2, 0, 0.5), sand, 0, 0, -2.95, pad);
    dish.rotation.x = Math.PI / 2;
    for (let i = 0; i < 4; i++) {
      const o = new THREE.Object3D();
      this.caps.push(o);
      this.capZ.push(0);
    }
    const round = (color: number, letter: string, px: number, py: number) => {
      const g = new THREE.Group();
      g.position.set(px, py, Z.front + 0.6);
      this.group.add(g);
      this.add(new THREE.CylinderGeometry(5.9, 6, 7, 96).rotateX(Math.PI / 2), cap(color), 0, 0, -1.6, g);
      // The dome wears its letter: the map is laid flat across it, and only darkens the plastic.
      const top = cap(color);
      top.map = canvasTexture(256, 256, (c) => {
        c.fillStyle = '#fff';
        c.fillRect(0, 0, 256, 256);
        c.fillStyle = 'rgba(96, 24, 40, 0.42)';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = '800 118px "Recursive Variable", sans-serif';
        c.fillText(letter, 128, 136);
      });
      const dome = new THREE.SphereGeometry(10.2, 96, 16, 0, Math.PI * 2, 0, 0.617).rotateX(Math.PI / 2),
        at = dome.getAttribute('position'),
        uv = dome.getAttribute('uv');
      for (let i = 0; i < at.count; i++) uv.setXY(i, at.getX(i) / 12 + 0.5, at.getY(i) / 12 + 0.5);
      this.add(dome, top, 0, 0, -6.45, g);
      this.caps.push(g);
      this.capZ.push(g.position.z);
    };
    round(0xf26d5b, 'A', BUTTONS.x + 6.6, BUTTONS.y + 4.4);
    round(0xf7b63f, 'B', BUTTONS.x - 6.6, BUTTONS.y - 4.4);
    for (const px of [6.5, -6.5]) {
      const m = this.add(slab(rounded(8.2, 3.2, 1.6), 1.2, 0.35, 3), sand, px, -57, Z.front + 0.1);
      this.caps.push(m);
      this.capZ.push(m.position.z);
    }
  }

  private cartridge(): void {
    const g = new THREE.Group();
    g.position.set(0, 78, 2.6);
    this.cart.add(g);
    this.group.add(this.cart);
    const body = new THREE.MeshPhysicalMaterial({ color: 0xf26d5b, roughness: 0.42, clearcoat: 0.3 });
    this.add(slab(rounded(58, 24, 3), 6.2, 0.6), body, 0, -2, -3.4, g);
    for (let i = 0; i < 5; i++) this.add(new THREE.BoxGeometry(20, 0.7, 0.5), body, 0, 7.6 - i * 1.3, 3.5, g);
  }
  private cartLabel() {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 220;
    const ctx = c.getContext('2d')!;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.add(new THREE.PlaneGeometry(50, 10.7), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 }), 0, 74.4, 6.05, this.cart);
    return { ctx, tex };
  }
}

function tube(c: THREE.Curve<THREE.Vector3>, r: number, v: number[], idx: number[]): void {
  const base = v.length / 3,
    S = 14,
    K = 6,
    p = c.getPoints(S);
  for (let i = 0; i <= S; i++) {
    const t = p[Math.min(S, i + 1)]
        .clone()
        .sub(p[Math.max(0, i - 1)])
        .normalize(),
      a = new THREE.Vector3(0, 0, 1).cross(t).normalize(),
      b = t.clone().cross(a);
    for (let k = 0; k < K; k++) {
      const w = (k / K) * Math.PI * 2,
        o = a
          .clone()
          .multiplyScalar(Math.cos(w) * r)
          .addScaledVector(b, Math.sin(w) * r)
          .add(p[i]);
      v.push(o.x, o.y, o.z);
    }
  }
  for (let i = 0; i < S; i++)
    for (let k = 0; k < K; k++) {
      const a = base + i * K + k,
        b = base + i * K + ((k + 1) % K);
      idx.push(a, b, a + K, b, b + K, a + K);
    }
}

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Solder mask, gold pads and white lettering. */
function boardArt(): { color: THREE.Texture; metal: THREE.Texture } {
  const S = 14,
    W = PCB.w * S,
    H = PCB.h * S,
    X = (x: number) => (x + PCB.w / 2) * S,
    Y = (y: number) => (PCB.h / 2 - y) * S;
  const pads = (c: CanvasRenderingContext2D, fill: string) => {
    c.fillStyle = fill;
    const [cx, cy] = PCB.chip;
    for (let i = 0; i < 10; i++) {
      const t = (i - 4.5) * PCB.lead;
      for (const s of [-1, 1]) {
        c.fillRect(X(cx + t) - 0.5 * S, Y(cy + s * 14.4) - 1.1 * S, S, 2.2 * S);
        c.fillRect(X(cx + s * 14.4) - 1.1 * S, Y(cy + t) - 0.5 * S, 2.2 * S, S);
      }
    }
    for (const [x, y] of Object.values(PCB.goal)) {
      c.beginPath();
      c.arc(X(x), Y(y), 0.55 * S, 0, 7);
      c.fill();
    }
    for (const r of PCB.routes)
      r.pts.forEach((p, i) => {
        if (i && p[2] !== r.pts[i - 1][2]) {
          c.beginPath();
          c.arc(X(p[0]), Y(p[1]), 0.38 * S, 0, 7);
          c.fill();
        }
      });
    for (const [x, y] of [
      [DPAD.x - 7, DPAD.y],
      [DPAD.x + 7, DPAD.y],
      [DPAD.x, DPAD.y + 7],
      [DPAD.x, DPAD.y - 7],
      [BUTTONS.x + 6.6, BUTTONS.y + 4.4],
      [BUTTONS.x - 6.6, BUTTONS.y - 4.4],
    ]) {
      c.beginPath();
      c.arc(X(x), Y(y), 3.4 * S, 0, 7);
      c.fill();
    }
    for (const [x, y] of [
      [-38, 70],
      [38, 70],
      [-38, -70],
      [38, -70],
    ]) {
      c.beginPath();
      c.arc(X(x), Y(y), 3.9 * S, 0, 7);
      c.fill();
    }
  };
  const color = canvasTexture(W, H, (c) => {
    c.fillStyle = '#1b0f33';
    c.fillRect(0, 0, W, H);
    // ground pour, with a faint hatch
    c.strokeStyle = 'rgba(120, 84, 190, 0.13)';
    c.lineWidth = 2;
    for (let i = -H; i < W; i += 13) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i + H, H);
      c.stroke();
    }
    pads(c, '#ffcf6e');
    c.fillStyle = 'rgba(240, 236, 255, 0.92)';
    c.strokeStyle = c.fillStyle;
    c.lineWidth = 2.4;
    const t = (s: string, x: number, y: number, px: number, align: CanvasTextAlign = 'left') => {
      c.font = `600 ${px}px "Recursive Variable", sans-serif`;
      c.textAlign = align;
      c.fillText(s, X(x), Y(y));
    };
    t('Turtle', -38, -30, 54);
    t('it goes all the way down', -38, -33.2, 21);
    t('heart', 39.5, 8.2, 19, 'right');
    t('crash', 39.5, -1.6, 19, 'right');
    t('U1', -13.5, 3.8, 22);
    t('Y1', 17.2, -40, 20);
    t('J1 cartridge', -38, 61.2, 20);
    t('J2 screen', 14.5, 5.6, 20);
    t('LS1', 9, -63, 20);
    c.strokeRect(X(-13), Y(0), 26 * S, 26 * S);
    turtleOutline(c, X(33.5), Y(-29), 4.4 * S);
  });
  const metal = canvasTexture(
    W,
    H,
    (c) => {
      c.fillStyle = 'rgb(0, 120, 0)';
      c.fillRect(0, 0, W, H);
      pads(c, 'rgb(0, 72, 255)');
    },
    false,
  );
  return { color, metal };
}

function turtleOutline(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.save();
  c.translate(x, y);
  c.lineWidth = r * 0.07;
  c.lineJoin = 'round';
  c.beginPath();
  c.ellipse(0, 0, r, r * 1.15, 0, 0, 7);
  c.stroke();
  const hex = (R: number) => {
    c.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6;
      c.lineTo(Math.cos(a) * R, Math.sin(a) * R * 1.12);
    }
    c.stroke();
  };
  hex(r * 0.5);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    c.beginPath();
    c.moveTo(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.56);
    c.lineTo(Math.cos(a) * r, Math.sin(a) * r * 1.15);
    c.stroke();
  }
  c.beginPath();
  c.ellipse(0, -r * 1.5, r * 0.34, r * 0.42, 0, 0, 7);
  c.stroke();
  for (const [a, b, w] of [
    [-1, -0.75, -0.7],
    [1, -0.75, 0.7],
    [-0.92, 0.85, 0.75],
    [0.92, 0.85, -0.75],
  ]) {
    c.beginPath();
    c.ellipse(a * r, b * r, r * 0.5, r * 0.2, w, 0, 7);
    c.stroke();
  }
  c.restore();
}

function drawLabel(c: CanvasRenderingContext2D, title: string, a: string, b: string) {
  const { width: w, height: h } = c.canvas,
    g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#fff8ea';
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.font = '900 124px "Recursive Variable", sans-serif';
  c.fillText(title, 46, h / 2 + 6);
  c.strokeStyle = '#fff8ea';
  turtleOutline(c, w - 110, h / 2 + 16, 46);
}

const SCREEN_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv; in vec3 vN; in vec3 vV;
uniform sampler2D uPx, uPal; uniform float uOn;
out vec4 c;
vec3 at(ivec2 p) { int i = int(texelFetch(uPx, clamp(p, ivec2(0), ivec2(127)), 0).r * 255.0 + 0.5); vec3 q = texelFetch(uPal, ivec2(i & 15, 0), 0).rgb; return pow(q, vec3(2.2)); }
void main() {
  vec2 g = vec2(vUv.x, 1.0 - vUv.y) * 128.0; ivec2 p = ivec2(floor(g)); vec2 f = fract(g);
  vec2 w = fwidth(g); float px = max(w.x, w.y);
  // Far away: smooth between pixels just enough to avoid shimmer. Close up: the three stripes of each pixel.
  vec2 e = clamp((f - 0.5) / max(w, vec2(1e-4)) + 0.5, 0.0, 1.0);
  vec2 s = smoothstep(vec2(0.0), max(w, vec2(1e-4)), f) ;
  vec3 flat_ = mix(mix(at(p + ivec2(-1, -1)), at(p + ivec2(0, -1)), s.x), mix(at(p + ivec2(-1, 0)), at(p), s.x), s.y);
  vec3 col = at(p);
  float third = f.x * 3.0; int k = int(third); float inx = fract(third);
  float aa = max(px * 3.0, 0.004);
  float stripe = smoothstep(0.10, 0.10 + aa, inx) * (1.0 - smoothstep(0.90 - aa, 0.90, inx)) * smoothstep(0.07, 0.07 + aa, f.y) * (1.0 - smoothstep(0.93 - aa, 0.93, f.y));
  vec3 mask = k == 0 ? vec3(1.0, 0.03, 0.01) : k == 1 ? vec3(0.02, 1.0, 0.05) : vec3(0.02, 0.06, 1.0);
  vec3 sub = (col + 0.004) * mask * stripe * 1.7 + vec3(0.004, 0.005, 0.007);
  float near = 1.0 - smoothstep(0.05, 0.20, px);
  vec3 o = mix(flat_, sub, near) * 1.25;
  float view = pow(max(dot(normalize(vN), normalize(vV)), 0.0), 0.5);
  c = vec4(o * uOn * (0.35 + 0.65 * view), 1.0);
}`;
export { MM };
