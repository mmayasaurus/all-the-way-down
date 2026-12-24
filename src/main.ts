import '@fontsource-variable/recursive/full.css';
import { Layout, Nodes, UNIT_NM } from './data/layout.ts';
import demo from './games/hello.c?raw';
import { compile } from './lang/index.ts';
import type { Chip } from './sim/chip.ts';
import type { FromSim, SimFrame, ToSim } from './sim/worker.ts';
import { Handheld } from './world/console.ts';
import { Die } from './world/die/die.ts';
import { Dive, along } from './world/dive.ts';
import { DIE, MM } from './world/places.ts';
import { Rig } from './world/rig.ts';
import { Stage } from './world/stage.ts';

const app = document.getElementById('app')!;
document.body.style.cssText = 'margin:0;overflow:hidden;background:#cfe8e6;touch-action:none;overscroll-behavior:none';

async function start() {
  const [chip, buf] = await Promise.all([
    fetch('chip/logic.json').then((r) => r.json() as Promise<Chip>), fetch('chip/layout.bin').then((r) => r.arrayBuffer()),
    document.fonts.load('600 40px "Recursive Variable"'), document.fonts.load('900 40px "Recursive Variable"')]);
  const layout = new Layout(buf), nodes = new Nodes(chip, layout), rig = new Rig(), stage = new Stage(app, rig.camera), die = new Die(layout, nodes);
  Object.assign(die.centre, DIE);
  const netOf = (pin: string) => { const m = /^(.*?)(\d+)$/.exec(pin), p = chip.ports[pin] ?? (m && chip.ports[m[1]]); return p ? p.nets[m && !chip.ports[pin] ? Number(m[2]) : 0] ?? -1 : -1; };
  const toy = new Handheld({ stateTex: die.stateTex, netOf });
  toy.setCart('hello', '#2f8f7e', '#f7b63f');
  stage.scene.add(toy.group, die.group);
  const dive = new Dive(rig, (layout.w * UNIT_NM) / 1e9, (layout.h * UNIT_NM) / 1e9);

  const size = () => stage.resize(innerWidth, innerHeight, Math.min(2, devicePixelRatio), rig.camera);
  window.addEventListener('resize', size); size();

  const worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
  const send = (m: ToSim) => worker.postMessage(m);
  let last: SimFrame | undefined, keys = 0;
  worker.onmessage = (e: MessageEvent<FromSim>) => {
    const m = e.data;
    if (m.t === 'error') throw new Error(m.message);
    if (m.t !== 'frame') return;
    last = m; die.setState(m.level, m.busy, m.ram); toy.setScreen(m.px, m.palette); toy.setLeds(m.level); Object.assign(window, { sim: m });
  };
  send({ t: 'init', chip, program: compile(demo).bytes });

  const at = (e: { clientX: number; clientY: number }) => [(e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2] as const;
  window.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = at(e); dive.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.02 : 0.006)), x, y); }, { passive: false });
  const touches = new Map<number, PointerEvent>(); let vx = 0, vy = 0;
  stage.renderer.domElement.addEventListener('pointerdown', (e) => { touches.set(e.pointerId, e); stage.renderer.domElement.setPointerCapture(e.pointerId); vx = vy = 0; });
  window.addEventListener('pointermove', (e) => {
    const was = touches.get(e.pointerId); if (!was) return;
    const dx = e.clientX - was.clientX, dy = e.clientY - was.clientY;
    if (touches.size === 1) { if (e.buttons & 2 || e.shiftKey) { dive.turnBy -= dx * 0.006; dive.leanBy += dy * 0.004; } else { dive.pan(dx, dy, innerHeight); vx = vx * 0.5 + dx * 0.5; vy = vy * 0.5 + dy * 0.5; } }
    else if (touches.size === 2) {
      const o = [...touches.values()].find((p) => p.pointerId !== e.pointerId)!, a = Math.hypot(was.clientX - o.clientX, was.clientY - o.clientY), b = Math.hypot(e.clientX - o.clientX, e.clientY - o.clientY);
      const [mx, my] = at({ clientX: (e.clientX + o.clientX) / 2, clientY: (e.clientY + o.clientY) / 2 });
      dive.zoom(a / b, mx, my); dive.pan(dx / 2, dy / 2, innerHeight);
      dive.turnBy += Math.atan2(e.clientY - o.clientY, e.clientX - o.clientX) - Math.atan2(was.clientY - o.clientY, was.clientX - o.clientX);
    }
    touches.set(e.pointerId, e);
  });
  const up = (e: PointerEvent) => { if (touches.delete(e.pointerId) && !touches.size) dive.fling(vx, vy, innerHeight); };
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  const MAP: Record<string, number> = { ArrowLeft: 1, ArrowRight: 2, ArrowUp: 4, ArrowDown: 8, z: 16, x: 32, Enter: 64, Shift: 128 };
  const key = (down: boolean) => (e: KeyboardEvent) => { const b = MAP[e.key]; if (!b) return; e.preventDefault(); keys = down ? keys | b : keys & ~b; send({ t: 'keys', bits: keys }); };
  window.addEventListener('keydown', key(true)); window.addEventListener('keyup', key(false));

  Object.assign(window, { rig, die, dive, toy, stage, send, last: () => last });
  let then = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - then) / 1000); then = now;
    dive.update(dt); rig.apply(); stage.update(rig);
    toy.group.visible = rig.dist > 1e-3; toy.melt(1 - along(rig.dist, [[0.03, 0], [0.085, 1]])); toy.press(keys);
    rig.place(toy.group, 0, 0, 0, MM);
    die.paintMap(stage.renderer, 6); die.update(rig, innerHeight);
    stage.render(); requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
start().catch((e: unknown) => { app.textContent = String(e); });
