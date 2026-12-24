import * as THREE from 'three';
import { Layout, Nodes } from './data/layout.ts';
import { compile } from './lang/index.ts';
import type { Chip } from './sim/chip.ts';
import type { FromSim, ToSim } from './sim/worker.ts';
import { Die } from './world/die/die.ts';
import { Rig } from './world/rig.ts';
import demo from './games/hello.c?raw';

const app = document.getElementById('app')!;
document.body.style.cssText = 'margin:0;overflow:hidden;background:#0c1016;touch-action:none';

async function start() {
  const [chip, buf] = await Promise.all([fetch('chip/logic.json').then((r) => r.json() as Promise<Chip>), fetch('chip/layout.bin').then((r) => r.arrayBuffer())]);
  const layout = new Layout(buf), nodes = new Nodes(chip, layout), die = new Die(layout, nodes), rig = new Rig();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NoToneMapping;
  app.append(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0c1016);
  scene.add(die.group);
  const size = () => { renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(innerWidth, innerHeight); rig.camera.aspect = innerWidth / innerHeight; rig.camera.updateProjectionMatrix(); };
  window.addEventListener('resize', size); size();
  rig.dist = 0.003; rig.pitch = 0.5;

  const worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
  const send = (m: ToSim) => worker.postMessage(m);
  worker.onmessage = (e: MessageEvent<FromSim>) => { const m = e.data; if (m.t === 'frame') { die.setState(m.level, m.busy, m.ram); Object.assign(window, { sim: m }); } else if (m.t === 'error') document.title = m.message; };
  send({ t: 'init', chip, program: compile(demo).bytes });

  window.addEventListener('wheel', (e) => {
    e.preventDefault();
    const nx = (e.clientX / innerWidth) * 2 - 1, ny = 1 - (e.clientY / innerHeight) * 2, h = rig.hit(nx, ny, 0), k = Math.exp(e.deltaY * 0.0015);
    if (h && k < 1) { rig.target.x += (h.x - rig.target.x) * (1 - k); rig.target.y += (h.y - rig.target.y) * (1 - k); }
    rig.dist = Math.min(0.02, Math.max(50e-9, rig.dist * k));
  }, { passive: false });
  Object.assign(window, { rig, die, send, renderer, scene });
  const loop = () => { rig.apply(); die.update(rig, innerHeight); renderer.render(scene, rig.camera); requestAnimationFrame(loop); };
  loop();
}
start().catch((e: unknown) => { app.textContent = String(e); });
