import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BODY, MM, Z } from './places.ts';
import type { Rig } from './rig.ts';

/** Light, backdrop and lens. Up here it is a bright morning; down there it is dark and things glow. */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly renderer: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  private readonly sky: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly floor: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly sun = new THREE.DirectionalLight(0xfff1da, 2.6);
  /** the browser is drawing with the processor, not with a graphics card */
  readonly soft: boolean;
  height = 1;
  day = 1;
  /** less glow, for when a great deal is glowing at once */
  calm = 0;

  constructor(canvasParent: HTMLElement, camera: THREE.Camera) {
    let made: THREE.WebGLRenderer;
    try {
      made = new THREE.WebGLRenderer({ powerPreference: 'high-performance', antialias: false });
    } catch {
      throw new Error('This page draws with WebGL, and this browser would not start it.');
    }
    const r = (this.renderer = made);
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1;
    canvasParent.append(r.domElement);
    const gl = r.getContext(),
      who = gl.getExtension('WEBGL_debug_renderer_info');
    this.soft = !!who && /swiftshader|llvmpipe|basic render/i.test(String(gl.getParameter(who.UNMASKED_RENDERER_WEBGL)));
    this.scene.environment = daylight(r);
    // A browser may throw a page's pictures away while nobody is looking. Most are drawn anew as they are needed; the light is not.
    r.domElement.addEventListener('webglcontextrestored', () => {
      this.scene.environment = daylight(r);
    });
    this.sun.position.set(-0.5, 0.9, 1.6);
    this.scene.add(this.sun);

    this.sky = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: { uDay: { value: 1 }, uAspect: { value: 1 } },
        vertexShader: 'varying vec2 p; void main(){ p = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `varying vec2 p; uniform float uDay, uAspect;
        float h(vec2 q){ return fract(sin(dot(q, vec2(12.9898, 78.233))) * 43758.5453); }
        void main(){ vec2 q = vec2(p.x * uAspect, p.y);
          vec3 a = vec3(0.62, 0.86, 0.83), b = vec3(0.30, 0.52, 0.72), s = vec3(1.0, 0.82, 0.62);
          vec3 day = mix(b, a, smoothstep(-1.1, 1.0, q.y + q.x * 0.25));
          day = mix(day, s, 0.65 * exp(-1.6 * dot(q - vec2(-0.55, 0.75), q - vec2(-0.55, 0.75))));
          vec3 night = mix(vec3(0.0045, 0.0065, 0.012), vec3(0.012, 0.024, 0.034), exp(-1.1 * dot(q, q)));
          vec3 c = mix(night, day * 0.94, uDay * uDay);
          gl_FragColor = vec4(c + (h(gl_FragCoord.xy) - 0.5) / 255.0, 1.0); }`,
      }),
    );
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -100;
    this.scene.add(this.sky);

    // A table top that is only there where the shadow falls. Light through green plastic lands green.
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(420, 420),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uDay: { value: 1 } },
        vertexShader:
          'varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec2 p; uniform float uDay;
        float box(vec2 q, vec2 b, float r){ vec2 d = abs(q) - b + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
        void main(){ vec2 b = vec2(${(BODY.w / 2).toFixed(1)}, ${(BODY.h / 2).toFixed(1)});
          float soft = 1.0 - smoothstep(-16.0, 46.0, box(p - vec2(9.0, -15.0), b, 17.0));
          float tight = 1.0 - smoothstep(-6.0, 9.0, box(p - vec2(1.5, -2.5), b, 17.0));
          float glow = exp(-pow(max(0.0, box(p - vec2(16.0, -24.0), b * 0.9, 17.0)) / 17.0, 2.0)) * (1.0 - tight);
          vec3 c = mix(vec3(0.06, 0.13, 0.17), vec3(0.18, 0.72, 0.56), glow * 0.55);
          gl_FragColor = vec4(c, (soft * soft * 0.42 + tight * 0.38) * uDay); }`,
      }),
    );
    this.floor.renderOrder = -50;
    this.scene.add(this.floor);

    this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.6, 1.0);
    this.composer.addPass(new RenderPass(this.scene, camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  /** no glow and no smoothing of edges, for a machine that has nothing to spare */
  private plain = false;
  resize(w: number, h: number, ratio: number, camera: THREE.PerspectiveCamera, plain = false): void {
    this.height = h;
    if (plain && !this.plain)
      for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
        t.samples = 0;
        t.dispose();
      }
    this.plain = plain;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    this.sky.material.uniforms.uAspect.value = Math.min(1.8, Math.max(0.6, w / h));
  }

  update(rig: Rig): void {
    // It is morning up at the console, and again in the atom that holds the next one.
    const ramp = (d: number, a: number, b: number) => {
      const t = Math.min(1, Math.max(0, Math.log(d / a) / Math.log(b / a)));
      return t * t * (3 - 2 * t);
    };
    this.day = rig.home.s === 1 ? ramp(rig.dist, 0.014, 0.11) : ramp(rig.far, 2.4, 0.75);
    this.sky.material.uniforms.uDay.value = this.day;
    this.floor.material.uniforms.uDay.value = this.day;
    rig.placeHome(this.floor, 0, 0, (Z.ground - 0.4) * MM, MM);
    this.floor.visible = this.day > 0.01;
    this.sun.intensity = 0.22 + 2.08 * this.day;
    this.scene.environmentIntensity = 0.22 + 0.5 * this.day;
    this.bloom.strength =
      0.5 * (1 - this.day) * (1 - 0.75 * ramp(rig.dist, 0.006, 0.02)) * (1 - 0.62 * this.calm * ramp(rig.dist, 2e-5, 2e-4));
    this.bloom.enabled = this.day < 0.98 && !this.plain;
    this.renderer.toneMappingExposure = 1.25 - 0.25 * this.day;
  }
  render(): void {
    this.composer.render();
  }
}

/** A photographer's light tent: white all round, two bright panels, a hint of sea and sand. */
function daylight(r: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene(),
    pm = new THREE.PMREMGenerator(r);
  s.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(20, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader:
          'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'varying vec3 d; void main(){ vec3 n = normalize(d); vec3 c = mix(vec3(0.30, 0.42, 0.50), vec3(0.86, 0.95, 0.96), smoothstep(-0.5, 0.9, n.y * 0.7 + n.z * 0.5)); gl_FragColor = vec4(c * 0.75, 1.0); }',
      }),
    ),
  );
  const panel = (w: number, h: number, x: number, y: number, z: number, c: number, i: number) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide }),
    );
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(5, 9, -11, 8, 7, 0xfff3e0, 5);
  panel(2.5, 14, 13, 3, 5, 0xe4f4ff, 4);
  panel(16, 2.4, 0, -9, 9, 0xfff0da, 2.4);
  panel(3, 3, 3, 13, 5, 0xffffff, 5);
  const t = pm.fromScene(s, 0.02).texture;
  pm.dispose();
  return t;
}
