import type { Chip } from '../sim/chip.ts';
import { type Layout, turn } from './layout.ts';

/** Which cell on the chip holds a given bit of memory. The memory is four blocks of 2 kilobytes. */
export class MemoryMap {
  private readonly layout: Layout;
  /** which placed block holds each quarter of the address space */
  readonly blockOf: number[];
  /** where the simulator keeps each placed block: its number in the netlist */
  readonly simBank: number[];
  private readonly at = new Int32Array(16384);

  constructor(chip: Chip, layout: Layout) {
    this.layout = layout;
    const srams = chip.cells.flatMap((c, i) => (c.sram ? [i] : [])),
      blocks = layout.head.blocks;
    this.simBank = blocks.map((b) => srams.indexOf(b.cell));
    this.blockOf = [0, 1, 2, 3].map((k) => blocks.findIndex((b) => chip.cells[b.cell].n.endsWith(`bank${k}`)));
    layout.get('sramBit').forEach((b, i) => {
      if (b >= 0) this.at[b] = i;
    });
  }
  /** Position, in layout units, of one bit. `bit` counts from the start of memory. */
  spot(bit: number): { x: number; y: number } {
    const L = this.layout,
      b = L.head.blocks[this.blockOf[(bit >> 14) & 3]],
      i = this.at[bit & 16383],
      at = L.get('sramAt'),
      r = L.get('sramRot')[i];
    const c = turn(r, 312, 197),
      [x, y] = turn(b.rot, at[i * 2] + c[0], at[i * 2 + 1] + c[1]);
    return { x: b.x / 5 + x, y: b.y / 5 + y };
  }
  /** The program's name for a memory cell: which byte, and which bit of it. */
  address(block: number, bit: number): { byte: number; bit: number } {
    return { byte: this.blockOf.indexOf(block) * 2048 + (bit >> 3), bit: bit & 7 };
  }
  /** Where the simulator keeps this byte. */
  simByte(address: number): number {
    return this.simBank[this.blockOf[(address >> 11) & 3]] * 2048 + (address & 2047);
  }
  read(ram: Uint8Array, address: number, size: number, signed = true): number {
    let v = 0;
    for (let i = 0; i < size; i++) v |= ram[this.simByte(address + i)] << (8 * i);
    return size === 4 || !signed ? v : (v << (32 - size * 8)) >> (32 - size * 8);
  }
}
