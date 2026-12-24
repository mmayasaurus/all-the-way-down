import * as THREE from 'three';
import type { MemoryMap } from '../data/memory.ts';

/** Sparks on every memory cell that holds something different in the other console, and along wires that are wrong. From high up those are smaller than a pixel. */
const MOST = 8192;
export class Embers {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly at: THREE.BufferAttribute;
  private readonly spots = new Map<number, { x: number; y: number }>();
  private readonly memory: MemoryMap;

  constructor(memory: MemoryMap, height: number) {
    this.memory = memory;
    this.at = new THREE.BufferAttribute(new Float32Array(MOST * 3), 3);
    this.at.setUsage(THREE.DynamicDrawUsage);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.at);
    g.setDrawRange(0, 0);
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uSize: { value: 4 }, uShow: { value: 0 } },
        vertexShader:
          'uniform float uSize; void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uSize; }',
        fragmentShader:
          'precision highp float; uniform float uShow; out vec4 c; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; c = vec4(vec3(0.30, 1.0, 0.92) * (exp(-r * r * 3.0) * 1.3) * uShow, 1.0); }',
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 40;
    this.points.position.z = height;
  }
  /** `ram` has a 1 for every bit that differs, laid out as the simulator keeps it. `trail` is a list of other places, x and y in turn. */
  set(ram: Uint8Array | undefined, trail: readonly number[] = []): void {
    let n = 0;
    for (; n < MOST / 2 && n * 2 < trail.length; n++) this.at.setXY(n, trail[n * 2], trail[n * 2 + 1]);
    if (ram)
      for (let a = 0; a < 8192 && n < MOST; a++) {
        const v = ram[this.memory.simByte(a)];
        if (!v) continue;
        for (let b = 0; b < 8 && n < MOST; b++)
          if ((v >> b) & 1) {
            const k = a * 8 + b,
              s = this.spots.get(k) ?? this.spots.set(k, this.memory.spot(k)).get(k)!;
            this.at.setXY(n++, s.x, s.y);
          }
      }
    this.points.geometry.setDrawRange(0, n);
    this.at.needsUpdate = n > 0;
  }
  /** `dist` in metres; `ratio` is device pixels per pixel. */
  update(dist: number, ratio: number): void {
    const u = this.points.material.uniforms,
      k = Math.min(1, Math.max(0, (dist - 6e-5) / 1.5e-4));
    u.uShow.value = k;
    this.points.visible = k > 0;
    u.uSize.value = ratio * (dist > 1e-3 ? 5 : 7);
  }
}
