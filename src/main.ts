import '@fontsource-variable/recursive/full.css';
import * as THREE from 'three';
import { loadChip, loadLively } from './app/files.ts';
import { Hands } from './app/hands.ts';
import { Links, parse } from './app/links.ts';
import { GATES_SHOW, Probe } from './app/probe.ts';
import { Program } from './app/program.ts';
import { Sharpness } from './app/sharpness.ts';
import { type FetSpot, Finder } from './data/find.ts';
import { Layout, Nodes, STACK, UNIT_NM } from './data/layout.ts';
import { MemoryMap } from './data/memory.ts';
import { pads as landings } from './data/pads.ts';
import { CARTS, type Cart } from './games/index.ts';
import { WAIT } from './games/jobs.ts';
import type { Exhibit } from './games/museum.ts';
import { compile } from './lang/index.ts';
import { clockTree } from './sim/gatesim.ts';
import { type FromSim, SLOW, type SimFrame, type ToSim } from './sim/messages.ts';
import { about } from './ui/about.ts';
import { BitMarks } from './ui/bits.ts';
import { Breaker } from './ui/breaker.ts';
import { Editor, fromLink, toLink } from './ui/editor.ts';
import { Hud, type ToolName, TURTLE } from './ui/hud.ts';
import { PlaceNames } from './ui/places.ts';
import { Repair } from './ui/repair.ts';
import { Shelf } from './ui/shelf.ts';
import { Speaker } from './ui/sound.ts';
import { countTransistors, describe } from './ui/story.ts';
import { Trips } from './ui/trips.ts';
import { Atlas, UNIT } from './world/atlas.ts';
import { Handheld } from './world/console.ts';
import { Deep } from './world/deep.ts';
import { Die } from './world/die/die.ts';
import { Dive, along } from './world/dive.ts';
import { Embers } from './world/embers.ts';
import { Inner } from './world/inner.ts';
import type { Journey } from './world/journey.ts';
import { DIE, MM } from './world/places.ts';
import { Press } from './world/press.ts';
import { Rig } from './world/rig.ts';
import { Stage } from './world/stage.ts';
import { FULL, paceAt, secondOf } from './world/time.ts';
import { Tour } from './world/tour.ts';

const NARROW = 720;
/** Do panels open beside the picture, rather than under it? A small phone on its side has no room under it. */
const beside = () => innerWidth > NARROW || (innerWidth > 560 && innerHeight < 480);
const app = document.getElementById('app')!;
const loading = document.createElement('div');
loading.className = 'load';
loading.innerHTML = `${TURTLE}<p>Unpacking a chip…</p>`;
document.body.append(loading);

async function start() {
  const files = await loadChip(),
    chip = files.chip;
  const layout = new Layout(files.layout),
    nodes = new Nodes(chip, layout),
    memory = new MemoryMap(chip, layout),
    find = new Finder(layout, nodes, chip);

  // --- the world ---
  const rig = new Rig(),
    stage = new Stage(app, rig.camera),
    atlas = new Atlas(rig, layout);
  const die = new Die(layout, nodes, memory.simBank);
  Object.assign(die.centre, DIE);
  const toy = new Handheld({
    stateTex: die.stateTex,
    apart: die.u.uApart,
    netOf: (pin) => netOf(pin),
    pads: landings(layout).map((p) => ({ x: ((p.x - layout.w / 2) * UNIT) / MM, y: ((p.y - layout.h / 2) * UNIT) / MM, side: p.side })),
  });
  const dive = new Dive(rig, layout.w * UNIT, layout.h * UNIT),
    deep = new Deep(die),
    inner = new Inner(layout, nodes, chip, find),
    tour = new Tour(rig, dive, chip, layout, find);
  const embers = new Embers(memory, (STACK.met5[0] * 1000) / UNIT_NM);
  die.group.add(embers.points);
  stage.scene.add(toy.group, die.group, deep.group);
  const canvas = stage.renderer.domElement;
  canvas.className = 'world';
  canvas.addEventListener('webglcontextrestored', () => die.repaint());
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'A see-through game console, drawn in 3D. The words beside it say what is in view.');

  /** The wire behind a pin of the chip, such as "lcd_d3". */
  function netOf(pin: string): number {
    if (chip.ports[pin]) return chip.ports[pin].nets[0] ?? -1;
    const m = /^(.*?)(\d+)$/.exec(pin);
    return (m && chip.ports[m[1]]?.nets[Number(m[2])]) ?? -1;
  }

  // --- the chip, running on its own thread ---
  const speaker = new Speaker(),
    worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
  const send = (m: ToSim) => worker.postMessage(m);
  let last: SimFrame | undefined,
    paused = false,
    rushing = false,
    rewinding = false,
    breaking = false;
  worker.onmessage = (e: MessageEvent<FromSim>) => {
    const m = e.data;
    if (m.t === 'error') fail(m.message);
    else if (m.t === 'sound') speaker.play(m.samples);
    else if (m.t === 'there') {
      if (repair.on) repair.there(m.ticks, m.lands);
      else press.there(m.ticks, m.lands);
    } else if (m.t === 'frame') {
      last = m;
      damage(m);
      breaker.watch(m.other, !pressing() && !repair.on);
      const lit = (pressing() && press.touched) || (breaker.lit && !guide.on) || repair.lit ? m.other : undefined;
      die.setState(m.level, m.busy, m.ram, lit);
      die.apart = lit ? 1 : 0;
      embers.set(lit?.ram, repair.lit ? sparks : undefined);
      toy.setScreen(m.px, m.palette);
      toy.setLeds(m.level);
    }
  };
  const linked = await fromLink(location.hash),
    program = new Program(
      linked,
      CARTS.find((c) => c.id === parse(location.hash)?.game),
    );
  toy.setCart(program.cart.title, program.cart.a, program.cart.b);
  send({ t: 'init', chip, delay: new Uint8Array(files.delay), program: program.built.bytes });
  function rewind(on: boolean) {
    if (on === rewinding || (on && repair.on)) return;
    if (on) halt();
    rewinding = on;
    send({ t: 'rewind', on });
  }

  /** Put a cartridge in. A program that is being worked on is swapped without the ceremony. */
  function insert(cart: Cart, made = compile(cart.source)) {
    const late = staged;
    staged = undefined;
    late?.lost?.();
    repair.drop();
    before = undefined;
    const again = cart.id === 'own' && program.cart.id === 'own' && cart.title === program.cart.title;
    const go = () => send({ t: 'cart', program: made.bytes });
    program.cart = cart;
    program.built = made;
    if (cart.id === 'own') shelf.keep(cart);
    shelf.mark(cart);
    if (again) go();
    else toy.setCart(cart.title, cart.a, cart.b, go);
  }

  /** A console that is about to be broken: once its game has been running for `wait` seconds, make these cuts. `lost`: another cartridge got there first. */
  let staged:
    | {
        cuts: [number, number][];
        wait: number;
        /** ticks on the clock when the cartridge was changed */ from: number;
        exhibit?: Exhibit;
        then?: () => void;
        lost?: () => void;
      }
    | undefined;
  /** Every cut there is, and those on their way. */
  const cuts = () => [...breaker.list, ...(staged?.cuts ?? []).filter((c) => !breaker.has(c))];
  function damage(f: SimFrame) {
    if (!staged) return;
    if (f.clocks < staged.from) staged.from = 0;
    if (staged.from || f.clocks < staged.wait * FULL) return;
    const s = staged;
    staged = undefined;
    for (const [i, t] of s.cuts) breaker.cut(i, t, s.exhibit);
    s.then?.();
  }
  function exhibit(e: Exhibit) {
    halt();
    plainAddress();
    breaker.mend();
    paused = rushing = false;
    dive.goal = home();
    dive.aim({ x: 0, y: 0 });
    insert(CARTS.find((c) => c.id === e.cart)!);
    staged = { cuts: [e.cut], wait: e.wait, from: last?.clocks ?? 0, exhibit: e, lost: () => breaker.hush() };
  }

  /** Whoever is showing the visitor around: one of the two tours. */
  const press = new Press(rig, dive, chip, layout, find, {
    send,
    frame: () => last,
    restart: () => {
      // Cuts still on their way count as made: the visitor gets them back afterwards, with the rest.
      const s = staged;
      staged = undefined;
      for (const [i, t] of s?.cuts ?? []) breaker.cut(i, t, s!.exhibit);
      repair.drop();
      paused = rushing = false;
      breaker.rest(true);
      const c = CARTS[0];
      if (program.cart === c) send({ t: 'cart', program: program.built.bytes });
      else {
        own = [program.cart, program.built];
        insert(c);
      }
    },
    // The game loads on a chip in one piece, as it did the first time, and is damaged once it is running.
    restore: () => {
      const hurt = breaker.list.length > 0;
      if (own || hurt) insert(...(own ?? [program.cart, program.built]));
      own = undefined;
      const back = () => breaker.rest(false);
      if (hurt) staged = { cuts: [], wait: breaker.patience, from: last?.clocks ?? 0, then: back, lost: back };
    },
  });
  /** what the visitor had in the console before the repair shop needed it */
  let before:
    | {
        cart: Cart;
        built: Program['built'];
        cuts: [number, number][];
        wait: number;
        /** the address, if their own program is in it */ code: string;
      }
    | undefined;
  /** what the visitor had in the console before a tour borrowed it */
  let own: [Cart, Program['built']] | undefined;
  let guide: Journey = tour;
  const pressing = () => guide === press && guide.on;
  /** Whatever tour is going on, or about to, stops here. */
  let look: ReturnType<typeof setInterval> | undefined;
  function halt() {
    if (look !== undefined) {
      clearInterval(look);
      look = undefined;
      hud.press('tour', false);
    }
    guide.stop();
  }

  // --- words and tools ---
  const viewHeight = () => rig.dist * 2 * Math.tan((rig.camera.fov * Math.PI) / 360);
  /** Far enough away to see the whole console, with room for the words underneath on a tall screen. */
  const home = () => (innerWidth < NARROW && innerHeight > innerWidth ? 0.485 : 0.43);
  rig.dist = dive.goal = home();
  const hud = new Hud(document.body, {
    fly: (height) => {
      halt();
      dive.goal = (rig.dist * height) / viewHeight();
      dive.aim(height < 2e-3 ? undefined : { x: 0, y: 0 });
    },
    home: () => {
      halt();
      dive.goal = home();
      dive.aim({ x: 0, y: 0 });
    },
    pause: () => {
      paused = !paused;
    },
    rush: () => {
      rushing = !rushing;
    },
    step: () => send({ t: 'step' }),
    rewind,
    tool,
  });
  /** Whatever place or program the address bar named, it is no longer the one on show. */
  const plainAddress = () => {
    links.forget();
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  };
  const shelf = new Shelf(
    hud.root,
    (c) => {
      insert(c);
      plainAddress();
    },
    () => hud.click('code'),
  );
  const editor = new Editor(hud.root, memory, {
    run: (made) => insert(Program.own(editor.source), made),
    close: () => hud.click('code'),
    visit: (address, size) => {
      const s = marks.show(address, size);
      dive.visit(atlas.place(s.x, s.y), 2.1e-4);
    },
  });
  const breaker = new Breaker(hud.root, chip, find, inner, layout.get('instType').length, {
    send,
    visit: (x, y) => dive.visit(atlas.place(x, y), 1.9e-6),
    project: atlas.project,
    stage: exhibit,
    cancel: () => {
      staged = undefined;
    },
    link: async () => {
      const place = links.hash(cuts(), game()),
        code = program.cart.id === 'own' ? await toLink(program.cart.source) : '';
      if (code) history.replaceState(null, '', code + place.replace('#', '&'));
      return new URL(code ? location.hash : place || '#', location.href).href;
    },
    transistors: countTransistors(layout),
  });
  const repair = new Repair(hud.root, chip, find, inner, layout.get('instType').length, {
    send,
    transistors: countTransistors(layout),
    freeze: (on) => {
      paused = on;
      sentPace = -1;
    },
    frame: (wires) => frameWires(wires),
    bench: (j, n) => {
      const mine = before ?? {
        cart: program.cart,
        built: program.built,
        cuts: cuts(),
        wait: breaker.patience,
        code: /^#code=[\w-]+/.exec(location.hash)?.[0] ?? '',
      };
      halt();
      breaker.keep([]);
      paused = rushing = false;
      dive.goal = home();
      dive.aim({ x: 0, y: 0 });
      insert(CARTS.find((c) => c.id === j.cart)!);
      hud.hint(undefined);
      before = mine;
      history.replaceState(null, '', `#fix=${n}`);
      staged = { cuts: [], wait: WAIT, from: last?.clocks ?? 0, then: () => repair.begin(), lost: () => repair.drop() };
    },
    visit: (inst) => {
      const b = find.cellBox(inst);
      dive.visit(atlas.place((b[0] + b[2]) / 2, (b[1] + b[3]) / 2), 2.2e-5);
    },
    reveal: (cut) => {
      breaker.cut(...cut);
      const f = find.fets(cut[0])[cut[1]];
      dive.visit(atlas.place((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2), 1.9e-6);
    },
    mended: (fresh) => {
      breaker.keep([]);
      links.forget();
      dive.goal = home();
      dive.aim({ x: 0, y: 0 });
      if (fresh) {
        const mine = before;
        insert(program.cart, program.built);
        before = mine;
      }
    },
    close: (broken) => {
      const mine = before;
      before = undefined;
      if (!mine || (!broken && mine.cart === program.cart && !mine.cuts.length)) return;
      const cut = () => {
        for (const c of mine.cuts) breaker.cut(...c);
      };
      insert(mine.cart, mine.built);
      if (mine.code) history.replaceState(null, '', mine.code);
      if (mine.cuts.length) staged = { cuts: mine.cuts, wait: mine.wait, from: last?.clocks ?? 0, lost: cut };
    },
    leave: () => {
      breaker.keep([]);
      plainAddress();
    },
  });
  /** places along the wires that are wrong */
  let sparks: number[] = [];
  /** Fly to where all of these wires can be seen at once. */
  function frameWires(wires: number[]) {
    const set = new Set(wires),
      box = layout.get('wireBox'),
      net = layout.get('wireNet');
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    sparks = [];
    const taken = new Set<number>();
    const add = (a: number, b: number, c: number, d: number) => {
      x0 = Math.min(x0, a);
      y0 = Math.min(y0, b);
      x1 = Math.max(x1, c);
      y1 = Math.max(y1, d);
    };
    for (let i = 0; i < net.length; i++)
      if (set.has(net[i])) {
        const [a, b, c, d] = box.subarray(i * 4, i * 4 + 4),
          long = Math.max(c - a, d - b);
        add(a, b, c, d);
        // Sixty wires side by side would make one blinding light, so there is room for only one spark in every spot.
        if (long > 1200)
          for (let k = 0, n = Math.ceil(long / 2400); k <= n; k++) {
            const x = c - a > d - b ? a + ((c - a) * k) / n : (a + c) / 2,
              y = c - a > d - b ? (b + d) / 2 : b + ((d - b) * k) / n,
              spot = Math.round(x / 2400) * 4096 + Math.round(y / 2400);
            if (!taken.has(spot)) {
              taken.add(spot);
              sparks.push(x, y);
            }
          }
      }
    // A wire that never leaves its row of gates is too short to be on that list. Go by the gate it comes from.
    chip.cells.forEach((c, k) => {
      if (chip.types[c.t].pins.some(([, d], i) => d === 'o' && c.p && set.has(c.p[i]))) {
        const at = layout.get('instCell').indexOf(k);
        if (at >= 0) add(...find.cellBox(at));
      }
    });
    if (!(x1 > x0)) return;
    // They have to fit in the part of the window that is free: beside the panel, or on a phone between the two screens and the panel, and clear of the depth gauge.
    const r = repair.panel.getBoundingClientRect(),
      wide = beside(),
      m = hud.mini.getBoundingClientRect(),
      top = wide || m.top > innerHeight / 3 ? 0 : m.bottom,
      foot = wide || !r.height ? innerHeight - 80 : r.top;
    const w = innerWidth - (wide ? r.right : 0) - 130,
      h = foot - top - 50;
    const each = Math.max(((x1 - x0) * UNIT) / Math.max(120, w), ((y1 - y0) * UNIT) / Math.max(120, h)),
      dist = Math.min(3.6e-3, Math.max(6e-5, (each * innerHeight * rig.dist) / viewHeight()));
    const at = atlas.place((x0 + x1) / 2, (y0 + y1) / 2);
    dive.visit({ x: at.x, y: at.y + ((top / 2) * viewHeight() * dist) / rig.dist / innerHeight }, dist);
  }
  const trips = new Trips(hud.root, (t) => {
    halt();
    repair.drop();
    hud.press('tour', true);
    hud.focus('tour');
    document.body.classList.remove('busy');
    if (t === 'press') {
      guide = press;
      if (!press.start()) hud.press('tour', false);
    } else {
      guide = tour;
      startTour();
    }
  });
  const aboutPanel = about(hud.root),
    names = new PlaceNames(document.body, chip, layout, find),
    marks = new BitMarks(document.body, memory);
  if (program.cart.id === 'own') shelf.keep(program.cart);
  shelf.mark(program.cart);

  /** A tool has been picked up or put down. Only one of them can be open at a time, apart from the sound. */
  function tool(name: ToolName, on: boolean) {
    if (on && name !== 'sound')
      for (const other of hud.open())
        if (other !== name && other !== 'sound') {
          hud.press(other, false);
          use(other, false);
        }
    use(name, on);
    document.body.classList.toggle(
      'busy',
      hud.open().some((t) => t !== 'sound' && (t !== 'tour' || !trips.panel.hidden)),
    );
  }
  function use(name: ToolName, on: boolean) {
    hud.hint(undefined);
    if (name === 'tour') {
      if (!on) halt();
      trips.show(on);
    }
    if (name === 'about') aboutPanel.hidden = !on;
    if (name === 'games') shelf.show(on);
    if (name === 'code') {
      if (!on) marks.clear();
      editor.show(on).catch(broken);
      if (on) editor.open(program.cart.source);
    }
    if (name === 'fix') {
      canvas.style.cursor = on ? 'crosshair' : '';
      repair.show(on);
    }
    if (name === 'break') {
      breaking = on;
      canvas.style.cursor = on ? 'crosshair' : '';
      breaker.show(on);
      if (on && !breaker.lively.length)
        loadLively()
          .then((l) => {
            breaker.lively = l;
          })
          .catch(() => {
            /* then any transistor will do */
          });
    }
    if (name === 'sound') {
      send({ t: 'sound', on });
      if (!on) {
        speaker.stop();
        return;
      }
      hud.hint('Now point at any wire inside the chip to hear it');
      speaker.start().catch((e: unknown) => {
        hud.press('sound', false);
        hud.hint(`No sound: ${e instanceof Error ? e.message : String(e)}`);
      });
    }
  }
  /** The tour begins with a dot that is holding still, so watch the screen for a moment first. */
  function startTour() {
    paused = rushing = false;
    const seen: SimFrame[] = [];
    look = setInterval(() => {
      if (last) seen.push(last);
      if (seen.length < 6) return;
      clearInterval(look);
      look = undefined;
      tour.start(seen, seen[5]);
    }, 130);
  }
  tour.onEnd = press.onEnd = (lost) => {
    hud.press('tour', false);
    if (lost) hud.hint('The tour has lost its way. Pick it again to start over.');
  };
  dive.pilot = (dt) => {
    if (!guide.on) return false;
    guide.fly(dt);
    return true;
  };
  if (linked !== undefined) setTimeout(() => hud.click('code'), 900);
  if (stage.soft)
    hud.hint(
      'Your browser is drawing this without the graphics card. Switch on hardware acceleration in its settings, and it will run smoothly.',
      true,
    );
  else
    hud.hint(
      matchMedia('(pointer: coarse)').matches
        ? 'Pinch to fall in, or press A to play'
        : innerWidth > 1320
          ? 'Scroll to fall in, or play with the arrow keys and A'
          : 'Scroll to fall in, or press A to play',
    );
  let greeting = !stage.soft;

  // --- hands ---
  const hands = new Hands(canvas, rig, dive, {
    took: halt,
    zoomed: () => {
      greeting = false;
      hud.hint(undefined);
    },
    rewind,
    tap,
  });
  const probe = new Probe({
    wrong: (n) => (repair.lit || (breaker.lit && paused)) && (last?.other?.odd[n] ?? 0) > 127,
    chip,
    find,
    die,
    dive,
    rig,
    atlas,
    hud,
    hands,
    canvas,
    send,
  });
  function tap(nx: number, ny: number) {
    if (rig.dist > 1.5e-3) {
      dive.zoom(0.35, nx, ny);
      return;
    } // from here, the chip is small, and the tap is meant for all of it
    const at = atlas.under(nx, ny, Atlas.GATES);
    if (!at) return;
    if (repair.on && rig.dist < GATES_SHOW) {
      const i = find.cellsNear(...at, 120).find((k) => find.chipCell(k)?.p);
      if (i !== undefined) repair.pick(i, last);
      return;
    }
    if (breaking && rig.dist < 3e-5) {
      const f = find.fetNear(...at, 60);
      if (f) breaker.toggle(f);
    } else dive.zoom(0.45, nx, ny);
  }

  // --- links to places ---
  const links = new Links(rig, dive, atlas),
    game = () => (program.cart.id === 'own' || program.cart === CARTS[0] ? undefined : program.cart.id);
  /** `fresh`: the program that belongs to this link has only just been put in. */
  function goTo(hash: string, fresh = false) {
    const job = /^#fix=(\d{1,3})$/.exec(hash);
    if (job) {
      if (!hud.open().includes('fix')) hud.click('fix');
      repair.take(Number(job[1]));
      benchAddress();
      return;
    }
    const code = hash.startsWith('#code='),
      to = parse(hash) ?? (code ? { cuts: [] } : undefined);
    if (!to) return;
    halt();
    const wreck = repair.on;
    const { at } = to,
      go = () => {
        if (at) {
          hud.hint(undefined);
          dive.visit(atlas.place(at.x, at.y), at.dist);
        }
        benchAddress();
      };
    // A link that names a game or a cut describes the whole console. One that is only a place leaves the console alone.
    const whole = code || !!to.game || to.cuts.length > 0,
      cart = whole && !code ? (CARTS.find((c) => c.id === to.game) ?? CARTS[0]) : undefined,
      swap = fresh || (!!cart && (wreck || cart !== program.cart));
    if (whole) {
      repair.drop();
      before = undefined;
      breaker.keep(swap ? [] : to.cuts);
    }
    if (swap && cart) insert(cart);
    const more = to.cuts.filter((c) => !breaker.has(c));
    if (!swap && !more.length) {
      go();
      return;
    }
    // Damage from the very first moment would spoil the loading of the game.
    paused = rushing = false;
    staged = { cuts: more, wait: 2.2, from: swap ? (last?.clocks ?? 0) : 0, then: go };
  }
  /** While there is a console on the bench, the address is the one of that console. */
  function benchAddress() {
    if (repair.number) history.replaceState(null, '', `#fix=${repair.number}`);
  }
  async function follow() {
    const { hash } = location,
      source = await fromLink(hash);
    if (source === undefined) {
      goTo(hash);
      return;
    }
    halt();
    let fresh = true;
    try {
      insert(Program.own(source));
    } catch {
      fresh = false;
      program.cart = Program.own(source); /* the editor will say what is wrong with it */
    }
    goTo(hash, fresh);
    if (hud.open().includes('code')) editor.open(source);
    else hud.click('code');
  }
  let arrived = false;
  setTimeout(() => {
    goTo(location.hash);
    arrived = true;
  }, 1300);
  window.addEventListener('hashchange', () => {
    follow().catch(broken);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    const open = hud.open().find((t) => t !== 'sound');
    if (open) {
      hud.click(open);
      hud.focus(open);
    }
  });
  document.addEventListener('visibilitychange', () => send({ t: 'sleep', on: document.hidden }));

  /** Among the pads? There is plenty to see there without going looking for a gate. */
  const ring = (u: number, v: number) => Math.min(u, v, layout.w - u, layout.h - v) < 42000;
  // Zooming in, drift towards something worth seeing: a gate, a memory cell, and at last one transistor.
  const conducts = (f: FetSpot) => (f.g < die.volts.length ? die.volts[f.g] > 127 : f.g === 1) !== f.p;
  let live: FetSpot | undefined;
  dive.magnet = (x, y, any) => {
    if (rig.dist < 2e-8) return dive.site;
    if (!any || rig.dist > 4e-5) live = undefined;
    else if (live && (rig.dist < 5e-6 || conducts(live))) return atlas.place((live.x0 + live.x1) / 2, (live.y0 + live.y1) / 2);
    const [u, v] = atlas.spot({ x, y }),
      bit = find.memoryAt(u, v) >= 0 ? find.bitNear(u, v) : undefined;
    if (bit) return atlas.place(bit.x, bit.y);
    const f =
      find.fetNear(u, v, 500) ??
      find.gateNear(u, v, 2600) ??
      find.gateNear(u, v, 9000) ??
      (ring(u, v) ? undefined : find.gateNear(u, v, 60000));
    // When any transistor will do, take one that is conducting: every gate has some. The widest makes the best picture.
    if (f && any && rig.dist < 2.5e-5) {
      const wide = (k: FetSpot) => (k.x1 - k.x0) * (k.y1 - k.y0);
      live = conducts(f)
        ? f
        : (find
            .fets(f.inst)
            .filter((k) => k.sideways && conducts(k))
            .sort((a, b) => wide(b) - wide(a))[0] ?? f);
    }
    if (f) return atlas.place((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2);
    const m = ring(u, v) ? undefined : find.memoryNear(u, v, 60000),
      cell = m && find.bitNear(m.x, m.y);
    return cell && atlas.place(cell.x, cell.y);
  };
  {
    const f = find.fetNear(layout.w * 0.47, layout.h * 0.5, 900)!;
    deep.slicing((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2);
    dive.site = deep.siteNear(deep.anchor.x);
  }
  // A fall that nobody steers leads to a transistor behind the colours of the screen, and in the consoles further in, to other parts.
  const hearts = [tour.target(), ...['program counter', 'multiplier', 'sound', 'registers', 'adder'].map((n) => names.where(n))].flatMap(
    (t) => (t ? [atlas.place(t.x, t.y)] : []),
  );
  if (hearts.length) dive.heart = hearts[0];

  // --- the size of the picture ---
  const sharpness = new Sharpness(stage.soft);
  const size = () => stage.resize(innerWidth, innerHeight, Math.min(2, devicePixelRatio) * sharpness.scale, rig.camera, sharpness.plain);
  window.addEventListener('resize', size);
  size();
  /** Move the picture over so that an open panel does not cover what you are looking at. */
  const shift = { x: 0, y: 0 };
  function slide(dt: number) {
    const r = document.querySelector<HTMLElement>('.panel:not([hidden])')?.getBoundingClientRect(),
      wide = beside(),
      k = 1 - Math.exp(-dt * 7);
    const x = !wide ? 0 : r ? r.right / 2 : innerHeight < 480 ? innerWidth * 0.1 : 0,
      y = wide ? 0 : r ? (r.top - innerHeight) / 2 : -innerHeight * 0.115;
    if (shift.x === x && shift.y === y) return;
    shift.x = Math.abs(x - shift.x) < 0.3 ? x : shift.x + (x - shift.x) * k;
    shift.y = Math.abs(y - shift.y) < 0.3 ? y : shift.y + (y - shift.y) * k;
    dive.middle = { nx: (2 * shift.x) / innerWidth, ny: (-2 * shift.y) / innerHeight };
    if (shift.x || shift.y) rig.camera.setViewOffset(innerWidth, innerHeight, -shift.x, -shift.y, innerWidth, innerHeight);
    else rig.camera.clearViewOffset();
  }
  /** Until somebody picks it up, the console turns a little this way and that. */
  let touched = matchMedia('(prefers-reduced-motion: reduce)').matches;
  for (const t of ['pointerdown', 'wheel', 'keydown'])
    window.addEventListener(
      t,
      () => {
        touched = true;
      },
      { passive: true, capture: true },
    );
  function sway(now: number) {
    if (touched || rig.dist < 0.3) return;
    const t = now / 1000;
    dive.turnBy = Math.sin(t * 0.55) * 0.16;
    dive.leanBy = Math.sin(t * 0.41 + 1) * 0.07;
  }

  // --- what is in the middle of the view ---
  const outline = new THREE.LineLoop(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(12, 3)),
    new THREE.LineBasicMaterial({ color: 0x8ff5e4, transparent: true, depthTest: false }),
  );
  outline.frustumCulled = false;
  outline.renderOrder = 50;
  die.group.add(outline);
  /** the placed cell in the middle, or -1 */
  let inst = -1;
  function focus() {
    if (rig.dist > 6e-5 || !dive.onDie) {
      inst = -1;
      return;
    }
    const [x, y] = atlas.here,
      near = find.cellsNear(x, y, 200).filter((i) => find.chipCell(i));
    if (near.includes(inst) && near[0] === inst) return;
    const far = (i: number) => {
      const b = find.cellBox(i);
      return Math.hypot(Math.max(b[0] - x, 0, x - b[2]) + 1, Math.max(b[1] - y, 0, y - b[3]) + 1);
    };
    if (!near.includes(inst) || far(near[0]) < far(inst) * 0.8) inst = near[0] ?? -1;
  }
  function drawOutline() {
    const o = along(rig.dist, [
        [1.2e-6, 0],
        [2.4e-6, 1],
        [1.6e-5, 1],
        [4e-5, 0],
      ]),
      box = o < 0.01 ? undefined : inst >= 0 ? find.cellBox(inst) : find.bitNear(...atlas.here)?.box;
    outline.visible = !!box;
    if (!box) return;
    const z = ((STACK.li1[0] + 0.15) * 1000) / UNIT_NM,
      p = outline.geometry.getAttribute('position');
    [
      [0, 1],
      [2, 1],
      [2, 3],
      [0, 3],
    ].forEach(([i, j], k) => p.setXYZ(k, box[i], box[j], z));
    p.needsUpdate = true;
    outline.material.opacity = o * 0.8;
  }
  /** The memory cell in the middle of the view: what it holds, and what the program calls it. */
  function bitHere(f: SimFrame): { value: number; what: string } | undefined {
    if (inst >= 0 || rig.dist > 9e-5 || rig.dist < 1e-7) return undefined;
    const m = find.bitNear(...atlas.here);
    if (!m) return undefined;
    const at = memory.address(find.memoryAt(...atlas.here), m.bit);
    return { value: (f.ram[memory.simByte(at.byte)] >> at.bit) & 1, what: program.whatIs(at.byte) };
  }
  /** The transistor in the middle of the view, and whether it is conducting. */
  function gateHere(): { p: boolean; on: boolean; cut: boolean } | undefined {
    const f = rig.dist < 3.2e-6 ? find.fetNear(...atlas.here, 40) : undefined;
    if (!f) return undefined;
    const cut = !!inner.broken.get(f.inst)?.get(f.fet);
    return { p: f.p, on: !cut && conducts(f), cut };
  }

  /** How many atoms we have fallen through. */
  let level = 0;
  dive.looped = (way) => {
    level += way;
    if (hearts.length) dive.heart = hearts[Math.abs(level) % hearts.length];
  };

  // --- time ---
  const clocks = clockTree(chip);
  for (const c of chip.cells) {
    const t = chip.types[c.t];
    if (t.ff && c.p) clocks.add(c.p[t.pins.findIndex(([p]) => p === t.ff!.clock)]);
  }
  let kept = 1,
    sentPace = -1,
    sentKeys = -1,
    sentWatch = '';
  /** Tell the simulator how fast to go. Very deep down, it waits for the gate in view to do something. */
  function pace(): number {
    const hz = paused ? 0 : ((guide.on ? guide.pace : undefined) ?? (rushing || staged ? FULL : paceAt(rig.dist))),
      cell = inst >= 0 ? find.chipCell(inst) : undefined;
    const watch = hz < 3 && !guide.on && cell?.p ? cell.p.filter((n) => n > 1 && !clocks.has(n)) : [],
      key = watch.join();
    if (hz !== sentPace || key !== sentWatch) {
      sentPace = hz;
      sentWatch = key;
      send({ t: 'pace', hz, watch });
    }
    return hz;
  }
  function paceWords(hz: number, f: SimFrame): string {
    if (rewinding) return `${Math.max(0, Math.round(f.history))} seconds of the past left`;
    if (paused || hz === 0) return 'Time is stopped';
    if (hz < FULL * 0.98) {
      const s = secondOf(hz);
      return s[0].toUpperCase() + s.slice(1);
    }
    // A slow device may not manage full speed, and should say so.
    kept += (f.hz / FULL - kept) * 0.02;
    return kept > 0.93
      ? `${innerWidth > NARROW ? 'Real time: ' : ''}${FULL.toLocaleString('en')} ticks a second`
      : `${(Math.round((kept * FULL) / 5000) * 5000).toLocaleString('en')} ticks a second, all this device can manage`;
  }

  // --- sixty times a second ---
  let then = performance.now(),
    painted = false,
    frames = 0;
  const loop = (now: number) => {
    const real = (now - then) / 1000,
      dt = Math.min(0.05, real);
    then = now;
    if ((painted ? now > 6000 : now > 25000) && !document.hidden && sharpness.frame(real)) size();
    slide(dt);
    sway(now);
    hands.walk(dt);
    dive.update(dt);
    rig.apply();
    stage.update(rig);
    focus();
    const keys = guide.on ? guide.keys : hands.bits;
    if (keys !== sentKeys) {
      sentKeys = keys;
      send({ t: 'keys', bits: keys });
      if (keys && greeting) {
        greeting = false;
        hud.hint(undefined);
      }
    }
    const hz = pace(),
      inside = rig.home.s !== 1;

    toy.paint(level + (inside ? 1 : 0));
    toy.group.visible = rig.far > 1e-3 && (!inside || rig.dist < 4e-9);
    toy.melt(
      1 -
        along(rig.far, [
          [0.06, 0],
          [0.12, 1],
        ]),
    );
    toy.press(keys);
    toy.update(dt);
    rig.placeHome(toy.group, 0, 0, 0, MM);

    if (rig.dist < 5e-5 && last)
      inner.solve(find.cellsNear(...atlas.here, (rig.dist / UNIT) * 0.75), last.level, (n, v) => die.setNode(n, v));
    die.ease(dt, hz > 200 ? 0 : Math.min(0.32, Math.max(0.03, 0.0011 / Math.max(hz, 1e-4))));
    if (rig.dist < 5e-6 && rig.dist > 2e-8) deep.slicing(...atlas.here);
    if (rig.dist < 2e-7 && rig.dist > 3e-9) dive.site = deep.siteNear(rig.target.x);
    deep.update(rig, dt, innerHeight);
    die.over += ((find.memoryAt(...atlas.here) >= 0 ? 1 : 0) - die.over) * Math.min(1, dt * 5);
    stage.calm = die.u.uMany.value as number;
    embers.update(rig.dist, stage.renderer.getPixelRatio());
    die.group.visible = rig.dist > 5e-9;
    if (!stage.soft || ++frames % 5 === 0) painted = die.paintMap(stage.renderer, real > 0.1 ? 0.1 : 6); // small helpings, for somebody who is struggling
    if (die.group.visible) die.update(rig, innerHeight);
    drawOutline();

    if (last) {
      hud.say(
        guide.saying ??
          describe({
            width: viewHeight(),
            dist: rig.dist,
            target: rig.target,
            chip,
            layout,
            find,
            inst,
            volts: die.volts,
            last,
            spot: atlas.here,
            broken: inner.count,
            bit: bitHere(last),
            gate: gateHere(),
            level,
            finished: program.finished(last.pc),
          }),
      );
      hud.tally(pressing() ? last.other : undefined, press.note);
      hud.running(hz < SLOW && !guide.on && rig.dist > 1e-7 && !inside ? program.whereIs(last.pc) : undefined);
      hud.screen(
        last,
        !!last.other || rig.far < 0.028 || (inside && rig.dist > 1.6e-9),
        rig.dist > 0.12,
        pressing()
          ? press.touched
            ? ['A pressed', 'left alone']
            : ['one', 'the other']
          : repair.on
            ? ['broken', 'healthy']
            : ['yours', 'healthy'],
      );
      hud.update(
        now,
        viewHeight(),
        viewHeight() / rig.home.s,
        stage.day,
        paceWords(hz, last),
        paused,
        rushing,
        paceAt(rig.dist) < FULL * 0.9,
      );
      editor.update(last, paused || hz < SLOW);
      marks.update(last, atlas.project, rig.dist < 1.2e-3 && rig.dist > 1.5e-6);
    }
    document.body.classList.toggle('guided', guide.on);
    probe.update(last, guide.on || (breaking && rig.dist < 3e-5));
    breaker.update();
    repair.update(rig.dist < 4e-5 ? inst : -1, last);
    names.update(rig.dist, atlas.project, !inside && !guide.on);
    if (arrived && !guide.on && !repair.on) links.update(dt, cuts(), game());
    stage.render();
    requestAnimationFrame(loop);
  };

  hud.root.classList.add('on');
  loading.classList.add('off');
  setTimeout(() => loading.remove(), 800);
  // For the curious, and for the scripts that photograph this page.
  Object.assign(window, {
    rig,
    tour,
    press,
    repair,
    breaker,
    probe,
    speaker,
    die,
    deep,
    dive,
    toy,
    stage,
    sharpness,
    program,
    send,
    find,
    inner,
    chip,
    layout,
    nodes,
    hud,
    atlas,
    sim: () => last,
    focusCell: () => inst,
  });
  requestAnimationFrame(loop);
}

const broken = (e: unknown) => fail(e instanceof Error ? e.message : String(e));
function fail(message: string) {
  const p = document.createElement('p');
  p.className = 'fail';
  p.textContent = `Something broke that was not a transistor. ${message}`;
  document.body.append(p);
}
start().catch((e: unknown) => {
  loading.remove();
  broken(e);
});
