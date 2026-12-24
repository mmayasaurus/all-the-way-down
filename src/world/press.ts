import type { Finder } from '../data/find.ts';
import { type Layout, UNIT_NM } from '../data/layout.ts';
import { pads } from '../data/pads.ts';
import type { Chip } from '../sim/chip.ts';
import type { SimFrame, ToSim } from '../sim/messages.ts';
import type { Dive } from './dive.ts';
import { Journey } from './journey.ts';
import { DIE, KEYS, MM, PCB, Z } from './places.ts';
import type { Rig } from './rig.ts';
import { FULL } from './time.ts';

/**
 * The other guided tour: what happens when you press a button? There are two consoles, alike down to
 * the last bit, and only one of them is touched. What lights up is what differs between them, worked
 * out by running both. The route is not written down anywhere: it goes where the difference goes.
 */

const A = 4; // the button
interface Flop {
  cell: number;
  q: number;
  x: number;
  y: number;
}
export interface PressHooks {
  send(m: ToSim): void;
  /** a sound chip and a fresh game */ restart(): void;
  /** everything back as it was */ restore(): void;
  frame(): SimFrame | undefined;
}

export class Press extends Journey {
  private readonly chip: Chip;
  private readonly layout: Layout;
  private readonly hooks: PressHooks;
  /** the flip-flop that drives each wire */
  private readonly flops = new Map<number, Flop>();
  private readonly chain: Flop[] = [];
  private lands: number[] | undefined;
  /** seconds since the other console was last seen, once there is meant to be one */
  private alone: number | undefined;
  /** a remark for the tally: how long nothing happened, and so on */
  note = '';
  /** somebody has pressed the button */
  touched = false;

  constructor(rig: Rig, dive: Dive, chip: Chip, layout: Layout, find: Finder, hooks: PressHooks) {
    super(rig, dive);
    this.chip = chip;
    this.layout = layout;
    this.hooks = hooks;
    const inst = layout.get('instCell'),
      where = new Map<number, number>();
    inst.forEach((c, i) => where.set(c, i));
    chip.cells.forEach((c, cell) => {
      const t = chip.types[c.t],
        i = where.get(cell);
      if (!t.ff || !c.p || i === undefined) return;
      const b = find.cellBox(i);
      t.pins.forEach(([, d], k) => {
        if (d === 'o' && c.p![k] > 1) this.flops.set(c.p![k], { cell, q: c.p![k], x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 });
      });
    });
    // From the button's pad through whatever buffers there are to the first flip-flop, and from there to the second.
    let wires = new Set([chip.ports.key.nets[A]]);
    for (let hop = 0; hop < 2; hop++) {
      let next: Flop | undefined;
      for (let grew = true; grew && !next;) {
        grew = false;
        for (const c of chip.cells) {
          const t = chip.types[c.t];
          if (!c.p || !t.pins.some(([, d], k) => d === 'i' && wires.has(c.p![k]))) continue;
          const out = t.pins.flatMap(([, d], k) => (d === 'o' && c.p![k] > 1 ? [c.p![k]] : []));
          if (t.ff) {
            next = this.flops.get(out[0]);
            break;
          }
          for (const n of out)
            if (!wires.has(n)) {
              wires.add(n);
              grew = true;
            }
        }
      }
      if (!next) break;
      this.chain.push(next);
      wires = new Set([next.q]);
    }
  }

  /** `until` has found where the two part ways. */
  there(ticks: number, lands: number[]): void {
    if (this.on && !lands.length) {
      this.stop(true);
      return;
    }
    this.lands = lands;
    if (ticks > 1) this.note = `${ticks.toLocaleString('en')} ticks later`;
  }

  /** Without a second console there is no story to tell. */
  override fly(dt: number): void {
    if (this.alone !== undefined && (this.alone = this.hooks.frame()?.other ? 0 : this.alone + dt) > 8) {
      this.stop(true);
      return;
    }
    super.fly(dt);
  }

  start(): boolean {
    const { chip, layout: L, hooks, chain } = this;
    if (chain.length < 2) return false;
    const U = UNIT_NM * 1e-9,
      on = (p: { x: number; y: number }) => ({ x: DIE.x + (p.x - L.w / 2) * U, y: DIE.y + (p.y - L.h / 2) * U }),
      zd = (d: number) => DIE.z + this.dive.dieFocus(d);
    const near = (dt: number, p: { x: number; y: number }, close: number, more: Parameters<Journey['add']>[5] = {}) => {
      const d = close * (close < 3e-4 ? this.back : 1);
      this.add(dt, p.x, p.y, zd(d), d, more);
    };
    const differs = (n: number) => (hooks.frame()?.other?.odd[n] ?? 0) > 127;
    const go = (nets: Iterable<number>, early = false) => {
      this.lands = undefined;
      hooks.send({ t: 'until', nets: [...nets], early });
    };
    const [, kx, ky] = KEYS[A],
      [f1, f2] = chain,
      p1 = on(f1),
      p2 = on(f2),
      pad = on(pads(L).find((k) => k.cell >= 0 && chip.cells[k.cell].n === `io_key${A}`) ?? { x: 0, y: L.h / 2 });
    this.begin();
    this.note = '';
    this.touched = false;
    this.alone = undefined;
    hooks.restart();
    const title = 'What happens when you press a button?';
    this.add(2.4, 0, 0, 0, this.home, {
      say: {
        title,
        body: 'Here are two consoles, alike down to the last bit. In a moment somebody presses A on one of them and leaves the other alone.',
      },
      until: () => {
        const f = hooks.frame();
        return !!f?.ready && f.clocks > 330000;
      },
    });
    this.add(3.6, 0, 0, 0, this.home, {
      act: () => {
        this.alone = 0;
        hooks.send({ t: 'whatif', alone: 1 << A });
      },
    });
    this.add(2.6, (kx - 4) * MM, (ky + 1) * MM, 0, 0.115 * this.back, {
      act: () => {
        this.pace = 0;
        this.keys = 1 << A;
        this.touched = true;
        this.alone = 0;
        hooks.send({ t: 'whatif', alone: 1 << A });
      },
    });
    // Along the copper, to the chip.
    const route = PCB.routes.find((r) => r.net === `key${A}`)!,
      from = (p: number[]) => Math.hypot(p[0] - PCB.chip[0], p[1] - PCB.chip[1]),
      pts = from(route.pts[0]) < from(route.pts[route.pts.length - 1]) ? [...route.pts].reverse() : route.pts,
      zb = Z.boardTop * MM;
    // Start where the copper comes out from under the button.
    const [p, q] = pts,
      len = Math.hypot(q[0] - p[0], q[1] - p[1]),
      k = Math.min(1, 11 / len),
      path = [[p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k], ...pts.slice(k < 1 ? 1 : 2)];
    this.add(4.0, path[0][0] * MM, path[0][1] * MM, zb, 0.034, {
      say: {
        title: 'One finger',
        body: 'Time is standing still. From now on only one thing is lit: whatever is different in the console that was touched. So far, that is a single strip of copper.',
      },
    });
    path.slice(1).forEach(([x, y], i) => {
      const [a, b] = path[i],
        far = Math.hypot(x - a, y - b);
      if (far > 0.4) this.add(Math.max(0.3, far / 15), x * MM, y * MM, zb, 0.03);
    });
    const end = path[path.length - 1];
    this.add(2.0, (pad.x + end[0] * MM) / 2, (pad.y + end[1] * MM) / 2, DIE.z, 0.019, {
      say: { title: 'Knock, knock', body: 'Up a leg of the chip, along a gold wire, on to a pad, and in.' },
    });
    this.add(2.6, pad.x, pad.y, DIE.z, 0.0016);
    near(3.0, { x: (pad.x + p1.x) / 2, y: (pad.y + p1.y) / 2 }, Math.max(2.4e-4, Math.hypot(pad.x - p1.x, pad.y - p1.y) * 1.15));
    near(3.0, p1, 1.5e-5, {
      say: {
        title: 'Nobody has noticed yet',
        body: 'The news has got as far as the door of a flip-flop. But a flip-flop only looks up when the clock ticks, and the clock has stopped. Let us give it a push.',
      },
    });
    // Once the tick has come, stop the clock, or the next one would arrive before it has been introduced.
    const caught = (n: number) => {
      if (!differs(n)) return false;
      this.pace = 0;
      return true;
    };
    near(5.6, p1, 1.2e-5, {
      act: () => {
        this.pace = 0.42;
      },
      until: () => caught(f1.q),
    });
    near(5.0, p1, 1.2e-5, { say: { title: 'Tick', body: 'It has copied the 1 at its door, and will hold on to it until the next tick.' } });
    near(4.0, p2, 1.2e-5, {
      say: {
        title: 'Once more, to be sure',
        body: 'Fingers do not keep time. If one lands just as the clock ticks, a flip-flop can dither. So a second one asks the first, a tick later, when it has made up its mind.',
      },
      act: () => {
        this.pace = 0.42;
      },
      until: () => caught(f2.q),
    });
    near(3.0, p2, 1.3e-5, {
      act: () => {
        this.pace = 0;
      },
    });
    near(3.0, p2, 2.4e-4, {
      say: {
        title: 'Then, nothing',
        body: 'The game only looks at its buttons once per picture. Until it does, this one bit is all the difference there is.',
      },
      act: () => {
        const mine = new Set(chain.map((f) => f.q));
        go(
          [...this.flops.keys()].filter((n) => !mine.has(n)),
          true,
        );
      },
      until: () => !!this.lands,
    });
    near(2.8, p2, 2.4e-4, { act: () => this.asked(near, on, go) });
    this.on = true;
    return true;
  }

  /** The program is about to look at the buttons: now it is known where the bit goes from here. */
  private asked(
    near: (dt: number, p: { x: number; y: number }, d: number, more?: Parameters<Journey['add']>[5]) => void,
    on: (p: { x: number; y: number }) => { x: number; y: number },
    go: (nets: Iterable<number>) => void,
  ): void {
    const { chip, layout: L } = this,
      to = (this.lands ?? []).map((n) => this.flops.get(n)).find((f) => f),
      a = on(this.chain[1]);
    if (!to) {
      this.finish(near, on);
      return;
    }
    const b = on(to),
      mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      gap = Math.hypot(a.x - b.x, a.y - b.y),
      d = Math.max(9e-5, gap * 1.35),
      name = /x(\d+)\[(\d+)\]/.exec(chip.nets[to.q]);
    near(2.4, mid, d, {
      say: {
        title: 'The game asks',
        body: 'One instruction reads all eight buttons at once. Watch the answer find its way through the gates, to a register in the processor.',
      },
      act: () => {
        this.pace = 0.2;
      },
    });
    near(4.4, mid, d, {
      act: () => {
        this.pace = 1.4;
      },
      until: () => {
        if ((this.hooks.frame()?.other?.odd[to.q] ?? 0) <= 127) return false;
        this.pace = 0;
        return true;
      },
    });
    near(2.8, b, 1.6e-5, {
      act: () => {
        this.pace = 0;
        this.note = '';
      },
      say: {
        title: name ? `Register ${name[1]}, bit ${name[2]}` : 'A register',
        body: 'The finger is a number now. The processor can do sums with it, compare it, and act on it.',
      },
    });
    const steer = [...this.flops.values()].filter((f) => chip.modules[chip.cells[f.cell].m] === 'u_core.u_pc').map((f) => f.q);
    near(3.4, b, 1.6e-5, { act: () => go(steer) });
    const c = on({ x: L.w / 2, y: L.h / 2 });
    near(3.8, c, 4.6e-4, {
      until: () => !!this.lands,
      say: {
        title: 'A fork in the road',
        body: 'If a button is down, do this; if not, do that. The two processors have marched in step until now, instruction for instruction. Here is where they part.',
      },
    });
    near(4.0, c, 4.6e-4, {
      act: () => {
        this.pace = 0.35;
      },
    });
    near(5.0, c, 5.2e-4, {
      act: () => {
        this.pace = 1.6;
        this.note = '';
      },
      say: {
        title: 'And they never meet again',
        body: 'Each tick, the difference leaks into something new. One of them is starting a game. The other is still waiting for somebody.',
      },
    });
    near(3.0, c, 5.6e-4, {
      act: () => {
        this.pace = 14;
      },
    });
    near(3.5, c, 9e-4, {
      act: () => {
        this.pace = 700;
      },
    });
    this.finish(near, on);
  }
  private finish(
    near: (dt: number, p: { x: number; y: number }, d: number, more?: Parameters<Journey['add']>[5]) => void,
    on: (p: { x: number; y: number }) => { x: number; y: number },
  ): void {
    const { layout: L } = this,
      c = on({ x: L.w / 2, y: L.h / 2 });
    near(4.0, c, 2.5e-3, {
      act: () => {
        this.pace = 12000;
      },
      say: {
        title: 'It is in the memory now',
        body: 'Every cell that lights up holds a different bit because of one finger, a few thousandths of a second ago.',
      },
    });
    near(3.0, c, 2.7e-3, {
      act: () => {
        this.pace = FULL / 4;
        this.keys = 0;
      },
    });
    this.add(4.5, 0, 0, 0, this.home * 0.99, {
      act: () => {
        this.pace = FULL;
      },
      say: {
        title: 'One finger, one wire, one bit',
        body: 'That is all it was. The finger has long gone. The two consoles will never be the same again.',
      },
    });
    this.add(5.5, 0, 0, 0, this.home);
  }
  protected leave(): void {
    this.alone = undefined;
    this.hooks.send({ t: 'whatif', alone: 0 });
    this.note = '';
    this.hooks.restore();
  }
}
