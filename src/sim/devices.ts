/** The parts of the console that are not on the chip: the game cartridge and the screen. */

/** An SPI flash chip that understands the one command the boot loader uses (0x03, read). */
export class Cartridge {
  private cmd = 0;
  private count = 0;
  private lastSck = 0;
  private out = 0;
  data: Uint8Array;
  constructor(data: Uint8Array) {
    this.data = data;
  }

  /** Wrap a program with the length word the boot loader expects. */
  static fromProgram(program: Uint8Array): Cartridge {
    const words = Math.ceil(program.length / 4),
      d = new Uint8Array(4 + words * 4);
    new DataView(d.buffer).setUint32(0, words, true);
    d.set(program, 4);
    return new Cartridge(d);
  }

  step(csN: number, sck: number, mosi: number): number {
    if (csN) {
      this.count = 0;
      this.lastSck = sck;
      return this.out;
    }
    if (sck && !this.lastSck) {
      if (this.count < 32) this.cmd = (this.cmd << 1) | mosi;
      this.count++;
    }
    if (!sck && this.lastSck && this.count >= 32) {
      const bit = (this.cmd & 0xffffff) * 8 + (this.count - 32),
        byte = bit >> 3;
      this.out = byte < this.data.length ? (this.data[byte] >> (7 - (bit & 7))) & 1 : 0;
    }
    this.lastSck = sck;
    return this.out;
  }
  save(): number[] {
    return [this.cmd, this.count, this.lastSck, this.out];
  }
  restore(s: number[]): void {
    [this.cmd, this.count, this.lastSck, this.out] = s;
  }
}

/** The sixteen colours the screen starts with, as 0xRGB. Programs can change them. */
export const DEFAULT_PALETTE = [
  0x112, 0x235, 0x625, 0x374, 0x853, 0x655, 0xbbb, 0xfff, 0xe35, 0xf92, 0xfe4, 0x5d4, 0x3af, 0x76a, 0xf8a, 0xfca,
];

export class Screen {
  static readonly W = 128;
  static readonly H = 128;
  readonly px = new Uint8Array(128 * 128);
  readonly palette = Uint16Array.from(DEFAULT_PALETTE);
  private readonly win = new Uint8Array(3);
  private nWin = 0;
  private col = 0;
  private row = 0;
  /** total pixels ever drawn; handy for "has anything changed?" */
  drawn = 0;

  save(): number[] {
    return [...this.win, this.nWin, this.col, this.row];
  }
  restore(s: number[]): void {
    this.win.set(s.slice(0, 3));
    [this.nWin, this.col, this.row] = s.slice(3);
  }

  step(op: number, d: number): void {
    if (op === 0) {
      this.nWin = 0;
      return;
    }
    if (op === 3) {
      this.win[this.nWin] = d;
      this.nWin = (this.nWin + 1) % 3;
      this.col = this.row = 0;
      if (this.nWin === 0 && this.win[2] === 0) this.palette[this.win[0] >> 4] = ((this.win[0] & 15) << 8) | this.win[1];
      return;
    }
    this.nWin = 0;
    const x = (this.win[0] + this.col) & 255,
      y = (this.win[1] + this.row) & 255;
    if (op === 1 && x < 128 && y < 128) {
      this.px[y * 128 + x] = d & 15;
      this.drawn++;
    }
    if (++this.col === this.win[2]) {
      this.col = 0;
      this.row = (this.row + 1) & 255;
    }
  }
}
