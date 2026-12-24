import { Cartridge, Screen } from './devices.ts';
import type { GateSim } from './gatesim.ts';

/** Everything there is to know about a console at one instant. */
export interface Moment {
  mem: Uint8Array;
  px: Uint8Array;
  palette: Uint16Array;
  screen: number[];
  cart: number[];
  clocks: number;
  halted: boolean;
}

/** A game that has drawn nothing for this many ticks has finished its picture and is waiting for the next one. */
const DONE = 1200;

/** A chip with a cartridge in it and a screen on it. */
export class Machine {
  readonly sim: GateSim;
  cart = Cartridge.fromProgram(new Uint8Array(4));
  screen = new Screen();
  clocks = 0;
  halted = false;
  private drawn = 0;
  private still = 0;
  private readonly finished = new Uint8Array(128 * 128);
  private finishedAt = -1e9;
  constructor(sim: GateSim) {
    this.sim = sim;
  }

  /** Switch it off and on again. `noise` is what the memory happens to hold when the power comes on. */
  boot(program: Uint8Array, noise: () => number): void {
    const { sim } = this;
    this.cart = Cartridge.fromProgram(program);
    this.screen = new Screen();
    this.clocks = 0;
    this.halted = false;
    this.finishedAt = -1e9;
    sim.nets.fill(0);
    sim.nets[1] = 1;
    for (let i = 0; i < sim.ram32.length; i++) sim.ram32[i] = noise();
  }
  press(bits: number): void {
    const { nets, keyNets } = this.sim;
    for (let i = 0; i < 8; i++) nets[keyNets[i]] = (bits >> i) & 1;
  }

  /** One tick of the clock. Returns the chip's output pins. */
  tick(): number {
    const { sim, cart, screen } = this;
    if (this.clocks === 8) sim.nets[sim.rstNet] = 1;
    const p = sim.step(),
      op = p & 3;
    if (op) screen.step(op, (p >> 2) & 255);
    else screen.step(0, 0);
    if (!((p >> 12) & 1)) sim.nets[sim.misoNet] = cart.step(0, (p >> 13) & 1, (p >> 14) & 1);
    else cart.step(1, (p >> 13) & 1, 0);
    this.halted = ((p >> 15) & 1) === 1;
    this.clocks++;
    if (screen.drawn !== this.drawn) {
      this.drawn = screen.drawn;
      this.still = 0;
    } else if (++this.still === DONE) {
      this.finished.set(screen.px);
      this.finishedAt = this.clocks;
    }
    return p;
  }
  /** Nothing is being drawn just now. */
  get resting(): boolean {
    return this.still >= DONE;
  }
  /**
   * The picture as an eye would see it. Games rub things out and draw them again, and a real screen is
   * too slow to show the moment in between. If a picture never gets finished, show it as it is.
   */
  get picture(): Uint8Array {
    return this.clocks - this.finishedAt < 25000 ? this.finished : this.screen.px;
  }

  save(): Moment {
    return {
      mem: this.sim.save(),
      px: this.screen.px.slice(),
      palette: this.screen.palette.slice(),
      screen: this.screen.save(),
      cart: this.cart.save(),
      clocks: this.clocks,
      halted: this.halted,
    };
  }
  load(m: Moment): void {
    this.sim.restore(m.mem);
    this.screen.px.set(m.px);
    this.screen.palette.set(m.palette);
    this.screen.restore(m.screen);
    this.cart.restore(m.cart);
    this.clocks = m.clocks;
    this.halted = m.halted;
    this.drawn = this.screen.drawn;
    this.still = 0;
    this.finishedAt = -1e9;
  }
  /** Become an exact copy of another console. */
  copy(from: Machine): void {
    this.cart = new Cartridge(from.cart.data);
    this.load(from.save());
    this.finished.set(from.finished);
    this.finishedAt = from.finishedAt;
    this.still = from.still;
  }
}
