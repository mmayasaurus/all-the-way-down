import '@fontsource-variable/recursive/full.css';
import * as THREE from 'three';
import { Finder } from './data/find.ts';
import { Layout, Nodes, STACK, UNIT_NM } from './data/layout.ts';
import { MemoryMap } from './data/memory.ts';
import { pads as landings } from './data/pads.ts';
import { CARTS, type Cart } from './games/index.ts';
import { sizeOf } from './lang/ast.ts';
import { compile } from './lang/index.ts';
import { type Chip, drivers } from './sim/chip.ts';
import { clockTree } from './sim/gatesim.ts';
import type { FromSim, SimFrame, ToSim } from './sim/worker.ts';
import { about } from './ui/about.ts';
import { BitMarks } from './ui/bits.ts';
import { Breaker } from './ui/breaker.ts';
import { Editor, fromLink, titleOf } from './ui/editor.ts';
import { Hud, TURTLE } from './ui/hud.ts';
import { PlaceNames } from './ui/places.ts';
import { Shelf } from './ui/shelf.ts';
import { blockOf, wordsFor } from './ui/words.ts';
import { Speaker } from './ui/sound.ts';
import { countTransistors, describe } from './ui/story.ts';
import { Handheld } from './world/console.ts';
import { Die } from './world/die/die.ts';
import { Deep } from './world/deep.ts';
import { Dive, along } from './world/dive.ts';
import { Inner } from './world/inner.ts';
import { DIE, KEYS, MM, Z } from './world/places.ts';
import { Rig } from './world/rig.ts';
import { Tour } from './world/tour.ts';
import { Stage } from './world/stage.ts';
import { FULL, paceAt, secondOf } from './world/time.ts';

const UNIT = UNIT_NM * 1e-9;
const app = document.getElementById('app')!;
const loading = document.createElement('div'); loading.className = 'load'; loading.innerHTML = `${TURTLE}<p>Unpacking a chip…</p>`; document.body.append(loading);
const grab = async (path: string): Promise<Response> => { const r = await fetch(path); if (!r.ok) throw new Error(`could not load ${path} (${r.status})`); return r; };

/** The layout is squeezed for the trip. Some servers unsqueeze it on the way, so look before you leap. */
const unpack = async (r: Response): Promise<ArrayBuffer> => {
  const b = await r.arrayBuffer(), h = new Uint8Array(b, 0, 2);
  return h[0] === 0x1f && h[1] === 0x8b ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b;
};

async function start() {
  const [chip, buf, delay] = await Promise.all([
    grab('chip/logic.json').then((r) => r.json() as Promise<Chip>), grab('chip/layout.bin.gz').then(unpack), grab('chip/delay.bin').then((r) => r.arrayBuffer()),
    document.fonts.load('600 40px "Recursive Variable"'), document.fonts.load('900 40px "Recursive Variable"')]);
  const layout = new Layout(buf), nodes = new Nodes(chip, layout), memory = new MemoryMap(chip, layout), rig = new Rig(), stage = new Stage(app, rig.camera), die = new Die(layout, nodes, memory.simBank);
  const find = new Finder(layout, nodes, chip), inner = new Inner(layout, nodes, chip, find);
  Object.assign(die.centre, DIE);
  const netOf = (pin: string) => { const m = /^(.*?)(\d+)$/.exec(pin), p = chip.ports[pin] ?? (m && chip.ports[m[1]]); return p ? p.nets[m && !chip.ports[pin] ? Number(m[2]) : 0] ?? -1 : -1; };
  const toy = new Handheld({ stateTex: die.stateTex, netOf, pads: landings(layout).map((p) => ({ x: (p.x - layout.w / 2) * UNIT / MM, y: (p.y - layout.h / 2) * UNIT / MM, side: p.side })) });
  stage.scene.add(toy.group, die.group);
  const dive = new Dive(rig, layout.w * UNIT, layout.h * UNIT), deep = new Deep(die), tour = new Tour(rig, dive, chip, layout, find); stage.scene.add(deep.group);
  dive.pilot = (dt) => { if (!tour.on) return false; tour.fly(dt); return true; };
  tour.onEnd = () => { hud.press('tour', false); document.body.classList.remove('touring'); };

  let shiftX = 0, shiftY = 0;
  /** Sharpness gives way before smoothness does. */
  let sharp = 1, slowFor = 0;
  const size = () => stage.resize(innerWidth, innerHeight, Math.min(2, devicePixelRatio) * sharp, rig.camera);
  const adapt = (dt: number, real: number) => {
    if (document.hidden || real > 0.4) return;                       // came back from another tab
    slowFor = real > 0.0235 ? slowFor + dt : Math.max(0, slowFor - dt * 2);
    if (slowFor > 1.2 && sharp > 0.4) { sharp *= 0.8; slowFor = 0; size(); }
  };
  window.addEventListener('resize', size); size();

  // --- the simulation ---
  const speaker = new Speaker(), worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
  const send = (m: ToSim) => worker.postMessage(m);
  let last: SimFrame | undefined, keys = 0, paused = false, breaking = false, rushing = false, rewinding = false;
  worker.onmessage = (e: MessageEvent<FromSim>) => {
    const m = e.data;
    if (m.t === 'error') { fail(m.message); return; }
    if (m.t === 'sound') { speaker.play(m.samples); return; }
    if (m.t !== 'frame') return;
    last = m; die.setState(m.level, m.busy, m.ram); toy.setScreen(m.px, m.palette); toy.setLeds(m.level);
  };
  const linked = await fromLink(location.hash), mine = (source: string): Cart => ({ id: 'own', title: titleOf(source), source, a: '#274a86', b: '#67b7d1', how: 'Your own program.' });
  let cart = linked === undefined ? CARTS[0] : mine(linked), built = compile(CARTS[0].source);
  try { built = compile(cart.source); } catch { /* the editor will say what is wrong with it */ }
  toy.setCart(cart.title, cart.a, cart.b);
  send({ t: 'init', chip, delay: new Uint8Array(delay), program: built.bytes });
  /** What does the running program keep at this address? */
  const whatIs = (a: number): string => {
    if (a >= built.codeStart && a < built.bytes.length) { const f = [...built.fnStart].filter(([, at]) => at <= a).sort((p, q) => q[1] - p[1])[0]; return f ? `the instructions of ${f[0]}()` : 'the program'; }
    const s = built.symbols.filter((k) => k.addr <= a && a < k.addr + sizeOf(k.t)).pop(); if (s) return s.name.startsWith('__') ? 'the library’s own notes' : `the variable ${s.name}`;
    return a < built.codeStart ? 'the program’s artwork and tables' : a > 0x1f00 ? 'the stack, or nothing at all' : 'nothing in particular';
  };

  const canvas = stage.renderer.domElement; canvas.className = 'world';
  // --- words and tools ---
  const viewWidth = () => rig.dist * 2 * Math.tan((rig.camera.fov * Math.PI) / 360);
  /** Far enough away to see the whole console, with room for the words underneath on a tall screen. */
  const far = () => (innerWidth < 720 && innerHeight > innerWidth ? 0.485 : 0.43);
  rig.dist = dive.goal = far();
  const fly = (width: number) => { dive.goal = width / (2 * Math.tan((rig.camera.fov * Math.PI) / 360)); dive.aim(width < 2e-3 ? undefined : { x: 0, y: 0 }); };
  const hud = new Hud(document.body, {
    fly, home: () => { dive.goal = far(); dive.aim({ x: 0, y: 0 }); }, pause: () => { paused = !paused; }, rush: () => { rushing = !rushing; }, rewind: (on) => { if (on !== rewinding) { rewinding = on; send({ t: 'rewind', on }); } }, step: () => send({ t: 'step' }),
    tool: (name, on) => {
      if (on && name !== 'sound') for (const other of ['games', 'break', 'code', 'tour', 'about']) if (other !== name && hud.tools.get(other)!.getAttribute('aria-pressed') === 'true') { hud.press(other, false); shut(other); }
      if (name === 'tour') { if (on) { paused = false; const seen: SimFrame[] = [], look = setInterval(() => { if (last) seen.push(last); if (seen.length < 6) return; clearInterval(look); if (hud.tools.get('tour')!.getAttribute('aria-pressed') === 'true' && tour.start(seen, seen[5])) document.body.classList.add('touring'); }, 130); } else tour.stop(); }
      if (name === 'break' && on && !breaker.lively.length) grab('chip/lively.json').then((r) => r.json() as Promise<[number, number][]>).then((l) => { breaker.lively = l; }).catch(() => { /* then any transistor will do */ });
      if (name === 'about') aboutPanel.hidden = !on;
      if (name === 'games') shelf.show(on);
      if (name === 'code') { if (!on) marks.clear(); editor.show(on).catch((e: unknown) => fail(e instanceof Error ? e.message : String(e))); if (on) editor.open(cart.source); }
      document.body.classList.toggle('busy', ['games', 'break', 'code', 'about'].some((t) => hud.tools.get(t)!.getAttribute('aria-pressed') === 'true'));
      hud.hint(undefined);
      if (name === 'sound') { send({ t: 'sound', on }); if (on) { hud.hint('Now point at any wire inside the chip to hear it'); speaker.start().catch((e: unknown) => { hud.press('sound', false); hud.hint(`No sound: ${e instanceof Error ? e.message : String(e)}`); }); } else speaker.stop(); }
      if (name === 'break') { breaking = on; canvas.style.cursor = on ? 'crosshair' : ''; breaker.show(on); } },
  });
  const breaker = new Breaker(hud.root, chip, find, inner, layout.get('instType').length, { send, visit: (x, y) => dive.visit(place(x, y), 1.9e-6), project: (x, y) => project(x, y), transistors: countTransistors(layout) });
  const shut = (name: string) => { if (name === 'tour') tour.stop(); if (name === 'games') shelf.show(false); if (name === 'about') aboutPanel.hidden = true; if (name === 'code') { void editor.show(false); marks.clear(); } if (name === 'break') { breaking = false; canvas.style.cursor = ''; breaker.show(false); } };
  const insert = (c: Cart, made = compile(c.source)) => {
    const program = made.bytes, same = c.id === 'own' && cart.id === 'own' && c.title === cart.title; cart = c; shelf.mark(c);
    const go = () => { built = made; send({ t: 'cart', program }); };
    if (same) go(); else toy.setCart(c.title, c.a, c.b, go);
  };
  const shelf = new Shelf(hud.root, (c) => { insert(c); if (location.hash) history.replaceState(null, '', location.pathname + location.search); }, () => { hud.press('games', false); shelf.show(false); hud.tools.get('code')!.click(); });
  shelf.mark(cart);
  const aboutPanel = about(hud.root), names = new PlaceNames(document.body, chip, layout, find);
  const marks = new BitMarks(document.body, memory);
  const editor = new Editor(hud.root, memory, {
    run: (made) => insert(mine(editor.source), made), close: () => hud.tools.get('code')!.click(),
    visit: (address, size) => { const s = marks.show(address, size); dive.visit(place(s.x, s.y), 2.1e-4); },
  });
  if (linked !== undefined) setTimeout(() => hud.tools.get('code')!.click(), 900);
  hud.hint(matchMedia('(pointer: coarse)').matches ? 'Pinch to fall in' : 'Scroll to fall in');

  // --- hands ---
  const at = (e: { clientX: number; clientY: number }) => [(e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2] as const;
  window.addEventListener('wheel', (e) => { if ((e.target as Element).closest('.panel')) return; e.preventDefault(); tour.stop(); const [x, y] = at(e); dive.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.02 : 0.006)), x, y); hud.hint(undefined); }, { passive: false });
  const touches = new Map<number, PointerEvent>(), pads = new Map<number, number>(); let vx = 0, vy = 0, travelled = 0, downAt = 0, pointer: { clientX: number; clientY: number; pointerType: string } | undefined;
  const padKeys = () => { let b = 0; for (const v of pads.values()) b |= v; return b; };
  /** Which of the console's buttons is here? */
  const button = (e: PointerEvent): number => {
    if (rig.dist < 0.12) return 0;
    const h = rig.hit(...at(e), Z.frontTop * MM); if (!h) return 0;
    const x = h.x / MM, y = h.y / MM; let best = 0, near = 1.25;
    for (const [bit, bx, by, r] of KEYS) { const d = Math.hypot(x - bx, y - by) / r; if (d < near) { near = d; best = 1 << bit; } }
    return best;
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const b = button(e); if (b) { pads.set(e.pointerId, b); return; }
    if (e.pointerType === 'touch') pointer = e;
    tour.stop(); touches.set(e.pointerId, e); vx = vy = 0; travelled = 0; downAt = performance.now();
  });
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' || e.pointerType === 'touch' && touches.has(e.pointerId)) pointer = e;
    if (pads.has(e.pointerId)) { const b = button(e); pads.set(e.pointerId, b); return; }
    const was = touches.get(e.pointerId); if (!was) return;
    const dx = e.clientX - was.clientX, dy = e.clientY - was.clientY; travelled += Math.abs(dx) + Math.abs(dy);
    if (touches.size === 1) {
      // Up here you are turning a toy in your hands; down there you are sliding a map around.
      if (e.buttons & 2 || e.shiftKey || rig.dist > 0.13) { dive.turnBy -= dx * 0.006; dive.leanBy += dy * 0.004; }
      else { dive.pan(dx, dy, innerHeight); vx = vx * 0.5 + dx * 0.5; vy = vy * 0.5 + dy * 0.5; }
    } else if (touches.size === 2) {
      const o = [...touches.values()].find((p) => p.pointerId !== e.pointerId)!, a = Math.hypot(was.clientX - o.clientX, was.clientY - o.clientY), b = Math.hypot(e.clientX - o.clientX, e.clientY - o.clientY);
      const [mx, my] = at({ clientX: (e.clientX + o.clientX) / 2, clientY: (e.clientY + o.clientY) / 2 });
      dive.zoom(a / Math.max(1, b), mx, my); dive.pan(dx / 2, dy / 2, innerHeight); hud.hint(undefined);
      dive.turnBy += Math.atan2(e.clientY - o.clientY, e.clientX - o.clientX) - Math.atan2(was.clientY - o.clientY, was.clientX - o.clientX);
    }
    touches.set(e.pointerId, e);
  });
  const up = (e: PointerEvent) => {
    if (e.pointerType === 'touch') pointer = undefined;
    if (pads.delete(e.pointerId)) return;
    if (!touches.delete(e.pointerId) || touches.size) return;
    if (travelled < 7 && performance.now() - downAt < 400) tap(...at(e)); else if (rig.dist <= 0.13) dive.fling(vx, vy, innerHeight);
  };
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  const MAP: Record<string, number> = { ArrowLeft: 1, ArrowRight: 2, ArrowUp: 4, ArrowDown: 8, z: 16, x: 32, ' ': 16, Enter: 64, Shift: 128 };
  const key = (down: boolean) => (e: KeyboardEvent) => {
    if (e.key === 'r' && !(e.target as Element).closest('.panel') && !e.metaKey && !e.ctrlKey) { if (rewinding !== down) { rewinding = down; send({ t: 'rewind', on: down }); } return; }
    if ((e.target as Element).closest('.panel') || e.metaKey || e.ctrlKey) return;
    if (down && (e.key === '+' || e.key === '=' || e.key === '-')) { tour.stop(); dive.zoom(e.key === '-' ? 1.6 : 0.62); hud.hint(undefined); }
    const b = MAP[e.key]; if (!b || (e.key === ' ' && e.target instanceof HTMLButtonElement)) return; e.preventDefault(); keys = down ? keys | b : keys & ~b;
  };
  window.addEventListener('keydown', key(true)); window.addEventListener('keyup', key(false)); window.addEventListener('blur', () => { keys = 0; pads.clear(); if (rewinding) { rewinding = false; send({ t: 'rewind', on: false }); } });

  /** Chip coordinates, in layout units, of a point in the world. */
  const spot = (p: { x: number; y: number }) => [(p.x - DIE.x) / UNIT + layout.w / 2, (p.y - DIE.y) / UNIT + layout.h / 2] as const;
  const place = (x: number, y: number) => ({ x: DIE.x + (x - layout.w / 2) * UNIT, y: DIE.y + (y - layout.h / 2) * UNIT });
  const v3 = new THREE.Vector3();
  /** Where a spot on the chip appears on the screen, in pixels. */
  function project(x: number, y: number): { x: number; y: number } | undefined {
    if (rig.home.s !== 1 && rig.dist < 2e-9) return undefined;
    const p = place(x, y); v3.set((p.x - rig.target.x) / rig.dist, (p.y - rig.target.y) / rig.dist, (DIE.z + 0.33e-6 - rig.target.z) / rig.dist).project(rig.camera);
    return Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1 && v3.z < 1 ? { x: (v3.x + 1) / 2 * innerWidth, y: (1 - v3.y) / 2 * innerHeight } : undefined;
  }
  function tap(nx: number, ny: number) {
    if (rig.dist > 1.5e-3) { dive.zoom(0.35, nx, ny); return; }
    const h = rig.hit(nx, ny, DIE.z + STACK.poly[0] * 1e-6); if (!h) return;
    const [x, y] = spot(h);
    if (breaking && rig.dist < 3e-5) {
      const f = find.fetNear(x, y, 60); if (!f) return;
      breaker.toggle(f); return;
    }
    dive.zoom(0.45, nx, ny);
  }

  // Zooming in, drift towards something worth seeing: a gate, a memory cell, and at last one transistor.
  dive.magnet = (x, y) => {
    if (rig.dist < 2e-8) return dive.site;
    const [u, v] = spot({ x, y }), here = find.memoryAt(u, v) >= 0 ? find.bitNear(u, v) : undefined, f = here ?? find.fetNear(u, v, 500) ?? find.fetNear(u, v, 2600) ?? find.fetNear(u, v, 9000); if (!f) return undefined;
    return 'x0' in f ? place((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2) : place(f.x, f.y);
  };

  { const f = find.fetNear(layout.w * 0.47, layout.h * 0.5, 900)!; deep.slicing((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2); dive.site = deep.siteNear(deep.anchor.x); }

  // --- what is in the middle of the view ---
  const outline = new THREE.LineLoop(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(12, 3)), new THREE.LineBasicMaterial({ color: 0x8ff5e4, transparent: true, depthTest: false }));
  outline.frustumCulled = false; outline.renderOrder = 50; die.group.add(outline);
  let inst = -1, sentPace = 0, sentKeys = -1, sentWatch = '';
  function focus() {
    const d = rig.dist; if (d > 6e-5 || !dive.onDie) { inst = -1; return; }
    const [x, y] = spot(rig.target), near = find.cellsNear(x, y, 200).filter((i) => find.chipCell(i));
    if (!near.includes(inst) || near[0] !== inst && Math.hypot(...middle(near[0], x, y)) < Math.hypot(...middle(inst, x, y)) * 0.8) inst = near[0] ?? -1;
  }
  const middle = (i: number, x: number, y: number): [number, number] => { const b = find.cellBox(i); return [Math.max(b[0] - x, 0, x - b[2]) + 1, Math.max(b[1] - y, 0, y - b[3]) + 1]; };

  hud.root.classList.add('on'); loading.classList.add('off'); setTimeout(() => loading.remove(), 800);
  Object.assign(window, { rig, tour, die, deep, dive, toy, stage, send, find, inner, chip, layout, nodes, hud, sim: () => last, focusCell: () => inst });
  let then = performance.now();
  const loop = (now: number) => {
    const real = (now - then) / 1000, dt = Math.min(0.05, real); then = now; if (now > 6000) adapt(dt, real);
    slide(dt); sway(now); dive.update(dt); rig.apply(); stage.update(rig);
    const bits = keys | padKeys(); if (bits !== sentKeys) { sentKeys = bits; send({ t: 'keys', bits }); }
    toy.group.visible = rig.far > 1e-3 && (rig.home.s === 1 || rig.dist < 4e-9); toy.melt(1 - along(rig.far, [[0.06, 0], [0.12, 1]])); toy.press(bits); toy.update(dt);
    rig.placeHome(toy.group, 0, 0, 0, MM);

    focus();
    const cell = inst >= 0 ? find.chipCell(inst) : undefined, hz = paused ? 0 : rushing ? FULL : paceAt(rig.dist), watch = hz < 3 && cell?.p ? cell.p.filter((n) => n > 1 && !clockish.has(n)) : [], wk = watch.join();
    if (hz !== sentPace || wk !== sentWatch) { sentPace = hz; sentWatch = wk; send({ t: 'pace', hz, watch }); }
    if (rig.dist < 5e-5) { const [x, y] = spot(rig.target); inner.solve(find.cellsNear(x, y, (rig.dist / UNIT) * 0.75), last?.level ?? new Uint8Array(chip.nets.length), (n, v) => die.setNode(n, v)); }
    die.ease(dt, hz > 200 ? 0 : Math.min(0.32, Math.max(0.03, 0.0011 / Math.max(hz, 1e-4))));
    if (rig.dist < 5e-6 && rig.dist > 2e-8) { const [x, y] = spot(rig.target); deep.slicing(x, y); }
    if (rig.dist < 2e-7 && rig.dist > 3e-9) dive.site = deep.siteNear(rig.target.x);
    deep.update(rig, dt, innerHeight);
    die.over += ((find.memoryAt(...spot(rig.target)) >= 0 ? 1 : 0) - die.over) * Math.min(1, dt * 5);
    die.group.visible = rig.dist > 5e-9; die.paintMap(stage.renderer, 6); if (die.group.visible) die.update(rig, innerHeight);

    const o = along(rig.dist, [[1.2e-6, 0], [2.4e-6, 1], [1.6e-5, 1], [4e-5, 0]]), bitHere = o > 0.01 && inst < 0 ? find.bitNear(...spot(rig.target)) : undefined; outline.visible = (inst >= 0 || !!bitHere) && o > 0.01;
    if (outline.visible) { const b = bitHere?.box ?? find.cellBox(inst), z = (STACK.li1[0] + 0.15) * 1000 / UNIT_NM, p = outline.geometry.getAttribute('position'); [[0, 1], [2, 1], [2, 3], [0, 3]].forEach(([i, j], k) => p.setXYZ(k, b[i], b[j], z)); p.needsUpdate = true; outline.material.opacity = o * 0.8; }

    if (last) {
      const m = inst < 0 && rig.dist < 9e-5 && rig.dist > 1e-7 ? find.bitNear(...spot(rig.target)) : undefined;
      let bit: { value: number; what: string } | undefined;
      if (m) { const at = memory.address(find.memoryAt(...spot(rig.target)), m.bit); bit = { value: last.ram[memory.simByte(at.byte)] >> at.bit & 1, what: whatIs(at.byte) }; }
      hud.say(tour.saying ?? describe({ width: viewWidth(), dist: rig.dist, target: rig.target, chip, layout, find, inst, volts: die.volts, last, spot: spot(rig.target), broken: inner.count, bit, gate: rig.dist < 3.2e-6 ? gateHere() : undefined }));
      hud.screen(last, rig.far < 0.028 || rig.home.s !== 1 && rig.dist > 1.6e-9);
    }
    if (last) { editor.update(last, paused || hz < 100); marks.update(last, project, rig.dist < 1.2e-3 && rig.dist > 1.5e-6); }
    hud.update(now, viewWidth(), viewWidth() / rig.home.s, stage.day, rewinding && last ? `${Math.max(0, Math.round(last.history))} seconds of the past left` : paused ? 'Time is stopped' : hz >= FULL * 0.98 ? speed() : cap(secondOf(hz)), paused, rushing, paceAt(rig.dist) < FULL * 0.9);
    hover(); breaker.update(); names.update(rig.dist, project, rig.home.s === 1 && !tour.on);
    stage.render(); requestAnimationFrame(loop);
  };
  let kept = 1;
  /** What the clock is really doing. A slow device may not manage full speed, and should say so. */
  function speed(): string {
    kept += ((last ? last.hz : FULL) / FULL - kept) * 0.02; const ok = kept > 0.93;
    return ok ? `${innerWidth > 720 ? 'Real time: ' : ''}${FULL.toLocaleString('en')} ticks a second` : `${(Math.round((kept * FULL) / 5000) * 5000).toLocaleString('en')} ticks a second, all this device can manage`;
  }
  /** The transistor in the middle of the view, and whether it is conducting. */
  function gateHere(): { p: boolean; on: boolean; cut: boolean } | undefined {
    const [x, y] = spot(rig.target), f = find.fetNear(x, y, 40); if (!f) return undefined;
    const v = f.g < die.volts.length ? die.volts[f.g] > 127 : f.g === 1, cut = !!inner.broken.get(f.inst)?.get(f.fet); return { p: f.p, on: !cut && v !== f.p, cut };
  }
  const clockish = clockTree(chip); for (const c of chip.cells) { const t = chip.types[c.t]; if (t.ff && c.p) clockish.add(c.p[t.pins.findIndex(([p]) => p === t.ff!.clock)]); }
  let touched = matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (const t of ['pointerdown', 'wheel', 'keydown']) window.addEventListener(t, () => { if (!touched) { touched = true; } }, { passive: true, capture: true });
  /** Until somebody picks it up, the console turns a little this way and that. */
  function sway(now: number) { if (touched || rig.dist < 0.3) return; const t = now / 1000; dive.turnBy = Math.sin(t * 0.55) * 0.16; dive.leanBy = Math.sin(t * 0.41 + 1) * 0.07; }
  /** Move the picture over so that an open panel does not cover what you are looking at. */
  function slide(dt: number) {
    const p = document.querySelector<HTMLElement>('.panel:not([hidden])'), r = p?.getBoundingClientRect(), wide = innerWidth > 720;
    const x = !wide ? 0 : r ? r.right / 2 : innerHeight < 480 ? innerWidth * 0.1 : 0, y = wide ? 0 : r ? (r.top - innerHeight) / 2 : -innerHeight * 0.115, k = 1 - Math.exp(-dt * 7);
    if (Math.abs(x - shiftX) + Math.abs(y - shiftY) < 0.3 && shiftX === x && shiftY === y) return;
    shiftX = Math.abs(x - shiftX) < 0.3 ? x : shiftX + (x - shiftX) * k; shiftY = Math.abs(y - shiftY) < 0.3 ? y : shiftY + (y - shiftY) * k;
    dive.middle = { nx: (2 * shiftX) / innerWidth, ny: (-2 * shiftY) / innerHeight };
    if (shiftX || shiftY) rig.camera.setViewOffset(innerWidth, innerHeight, -shiftX, -shiftY, innerWidth, innerHeight); else rig.camera.clearViewOffset();
  }
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  const fanout = new Uint16Array(chip.nets.length); for (const c of chip.cells) c.p?.forEach((n, i) => { if (n > 1 && chip.types[c.t].pins[i][1] === 'i' && !/diode/.test(chip.types[c.t].name)) fanout[n]++; });
  const drv = drivers(chip); let lit = -1;
  const light = (net: number) => { if (net === lit) return; if (lit >= 0) die.mark(lit, 0); lit = net; if (net >= 0) die.mark(net, 255); };
  let probed = -1, wanted = -1, wantedAt = 0;
  /** Clip the probe to a wire once the pointer has rested on it for a moment. */
  function probe(net: number): void {
    const now = performance.now(); if (net !== wanted) { wanted = net; wantedAt = now; }
    if (wanted !== probed && now - wantedAt > (net < 0 ? 300 : 60)) { probed = net; send({ t: 'probe', net }); }
  }
  /** Say what is under the pointer; if it is a wire, light it from end to end. */
  function hover() {
    if (!pointer || touches.size > 1 || touches.size && pointer.pointerType === 'mouse' || breaking && rig.dist < 3e-5 || rig.dist > 6e-4 || rig.dist < 1.5e-6 || !dive.onDie || document.elementFromPoint(pointer.clientX, pointer.clientY) !== canvas) { hud.label(undefined); light(-1); probe(-1); return; }
    const h = rig.hit(...at(pointer), DIE.z + dive.dieFocus(rig.dist)); if (!h) { hud.label(undefined); light(-1); probe(-1); return; }
    const [x, y] = spot(h), show = die.u.uShow.value as number[]; let high = 19; while (high > 9 && show[high] < 0.4) high--;
    const net = rig.dist < 2.6e-4 ? find.wireAt(x, y, 9, high) : -1; light(net); probe(net);
    const finger = pointer.pointerType === 'touch', px = pointer.clientX + (finger ? -90 : 14), py = pointer.clientY + (finger ? -110 : 16);
    if (net < 0 && show[19] > 0.4 && find.drawing(x, y, 0)) { hud.label('<b>A turtle.</b> It is not connected to anything', px, py); return; }
    if (net >= 0 && clockish.has(net)) { hud.label('<i class="hot"></i><b>The clock</b>, up and down 245,760 times a second', px, py); return; }
    if (net >= 0) {
      const d = drv[net], from = d ? chip.cells[d[0]] : undefined, src = from ? `${wordsFor(chip, from).name.toLowerCase().replace(/^(nand|nor|and|or|not)\b/, (m) => m.toUpperCase())} in ${blockOf(chip, from.m)[0]}` : 'outside the chip', on = die.volts[net] > 127;
      hud.label(`<i class="${on ? 'hot' : ''}"></i><b>${on ? 1 : 0}</b> from a ${src}, to ${fanout[net]} ${fanout[net] === 1 ? 'gate' : 'gates'}`.replace('from a outside', 'from outside'), px, py, probed === net && last?.probe === net && !clockish.has(net) ? last.trace : undefined, last!.phase >= 0); return;
    }
    if (find.memoryAt(x, y) >= 0) { hud.label(undefined); return; }
    const i = find.cellsNear(x, y, rig.dist > 1e-4 ? 900 : 12).find((k) => find.chipCell(k)), c = i === undefined ? undefined : find.chipCell(i);
    if (c) { const [block] = blockOf(chip, c.m); hud.label(rig.dist > 6e-5 ? `<b>${cap(block)}</b>` : `<b>${wordsFor(chip, c).name}</b> in ${block}`, px, py); } else hud.label(undefined);
  }
  requestAnimationFrame(loop);
}
function fail(message: string) { const p = document.createElement('p'); p.style.cssText = 'position:fixed;inset:auto 0 40% 0;text-align:center;padding:0 24px;font-weight:600'; p.textContent = `Something broke that was not a transistor. ${message}`; document.body.append(p); }
start().catch((e: unknown) => { loading.remove(); fail(e instanceof Error ? e.message : String(e)); });
