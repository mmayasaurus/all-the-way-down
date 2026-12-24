import type { Chip } from '../sim/chip.ts';

/** The finished chip layout: every rectangle on every mask, in units of 5 nm. Written by hw/extract/geometry.py. */

export const UNIT_NM = 5;
export const LAYERS = [
  'nwell',
  'nsd',
  'psd',
  'ntap',
  'ptap',
  'ngate',
  'pgate',
  'poly',
  'licon',
  'li1',
  'mcon',
  'met1',
  'via',
  'met2',
  'via2',
  'met3',
  'via3',
  'met4',
  'via4',
  'met5',
] as const;
export type LayerName = (typeof LAYERS)[number];
export const LAYER: Record<LayerName, number> = Object.fromEntries(LAYERS.map((n, i) => [n, i])) as Record<LayerName, number>;

/** Bottom and thickness of each layer in micrometres, from the sky130A process kit. */
export const STACK: Record<LayerName, [bottom: number, thick: number]> = {
  nwell: [0, 0.2062],
  nsd: [0.2062, 0.12],
  psd: [0.2062, 0.12],
  ntap: [0.2062, 0.12],
  ptap: [0.2062, 0.12],
  ngate: [0.2062, 0.119],
  pgate: [0.2062, 0.119],
  poly: [0.3303, 0.18],
  licon: [0.3262, 0.61],
  li1: [0.9361, 0.1],
  mcon: [1.0361, 0.34],
  met1: [1.3761, 0.36],
  via: [1.7361, 0.27],
  met2: [2.0061, 0.36],
  via2: [2.3661, 0.42],
  met3: [2.7861, 0.845],
  via3: [3.6311, 0.39],
  met4: [4.0211, 0.845],
  via4: [4.8661, 0.505],
  met5: [5.3711, 1.26],
};

export interface CellShape {
  name: string;
  /** electrical nodes inside the cell; the logic pins come first */
  nets: string[];
  shapes: [first: number, count: number];
  fets: [first: number, count: number];
  /** grids of contacts (pad cells only) */
  runs?: [first: number, count: number];
  box: [number, number, number, number];
}
export interface Block {
  x: number;
  y: number;
  rot: number;
  cell: number;
  w: number;
  h: number;
}

interface Head {
  arrays: Record<string, [type: string, offset: number, length: number]>;
  die: [number, number, number, number];
  viaKinds: [layer: number, x0: number, y0: number, x1: number, y1: number][][];
  cells: CellShape[];
  sram: CellShape[];
  io: CellShape[];
  blocks: Block[];
}

const CTOR = { u8: Uint8Array, u16: Uint16Array, i16: Int16Array, i32: Int32Array, u32: Uint32Array } as const;
export type Ints = Uint8Array | Uint16Array | Int16Array | Int32Array | Uint32Array;

export class Layout {
  readonly head: Head;
  private readonly arrays: Record<string, Ints> = {};
  /** die size in units */
  readonly w: number;
  readonly h: number;

  constructor(buf: ArrayBuffer) {
    const n = new DataView(buf).getUint32(0, true);
    this.head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as Head;
    for (const [name, [type, at, len]] of Object.entries(this.head.arrays))
      this.arrays[name] = new CTOR[type as keyof typeof CTOR](buf, 4 + n + at, len);
    this.w = (this.head.die[2] - this.head.die[0]) / UNIT_NM;
    this.h = (this.head.die[3] - this.head.die[1]) / UNIT_NM;
  }
  get(name: string): Ints {
    const a = this.arrays[name];
    if (!a) throw new Error(`layout has no "${name}"`);
    return a;
  }
}

/** Turn a point the way the layout tools do: four rotations, then the same four mirrored. */
export function turn(rot: number, x: number, y: number): [number, number] {
  switch (rot) {
    case 0:
      return [x, y];
    case 1:
      return [-y, x];
    case 2:
      return [-x, -y];
    case 3:
      return [y, -x];
    case 4:
      return [x, -y];
    case 5:
      return [y, x];
    case 6:
      return [-x, y];
    default:
      return [-y, -x];
  }
}

const RAILS: Record<string, number> = { VPWR: 1, VPB: 1, vdd: 1, vccd1: 1, VGND: 0, VNB: 0, gnd: 0, vssd1: 0 };

/** Numbers every electrical node in the chip: logic nets first, then the unnamed nodes inside cells. */
export class Nodes {
  readonly first: Int32Array;
  readonly map: Int32Array;
  readonly count: number;
  /** for each pad cell placement, the nodes of its named wires */
  readonly pad: number[][];
  /** wires that exist in the netlist */
  readonly named: number;

  constructor(chip: Chip, layout: Layout) {
    const type = layout.get('instType'),
      cell = layout.get('instCell'),
      n = type.length,
      kinds = layout.head.cells;
    this.first = new Int32Array(n + 1);
    let total = 0;
    for (let i = 0; i < n; i++) {
      this.first[i] = total;
      total += kinds[type[i]].nets.length;
    }
    this.first[n] = total;
    this.map = new Int32Array(total);
    this.named = chip.nets.length;
    let next = chip.nets.length;
    for (let i = 0; i < n; i++) {
      const nets = kinds[type[i]].nets,
        c = cell[i] >= 0 ? chip.cells[cell[i]] : undefined,
        pins = c?.p?.length ?? 0;
      for (let k = 0; k < nets.length; k++) {
        const pin = k < pins ? c!.p![k] : -1,
          rail = RAILS[nets[k]];
        this.map[this.first[i] + k] = pin >= 0 ? pin : rail !== undefined ? rail : next++;
      }
    }
    this.count = next;
    const it = layout.get('ioType'),
      ic = layout.get('ioCell');
    this.pad = Array.from(it, (t, i) => {
      const c = ic[i] >= 0 ? chip.cells[ic[i]].p![0] : -1;
      return layout.head.io[t].nets.map((n) => (n === 'high' ? 1 : n === 'low' ? 0 : n === 'other' || c < 0 ? 65535 : c));
    });
  }
}
