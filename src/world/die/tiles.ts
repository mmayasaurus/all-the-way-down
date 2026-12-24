import { LAYER, LAYERS, type Layout, type Nodes, turn } from '../../data/layout.ts';

/**
 * Cuts the chip into square tiles and lists the rectangles in each one. Only tiles near the camera are
 * ever built, so it does not matter that the whole chip has several million shapes.
 */

export const TILE = 8192; // units: about 41 um
export const NET_BITS = 18;
/** Ids from here up are memory bits: BIT_BASE + bit * 2 for the stored value, + 1 for its opposite. */
export const BIT_BASE = 1 << 17;
export const NO_NET = 65535;

/** Layers are drawn in three groups so that the ones out of sight can be skipped. */
export const GROUPS = 3;
export const groupOf = (layer: number): number => (layer <= LAYER.licon ? 0 : layer <= LAYER.via ? 1 : 2);

export interface Tile {
  x: number;
  y: number;
  rects: Int16Array[];
  info: Uint32Array[];
}

class Buckets {
  readonly start: Uint32Array;
  readonly items: Uint32Array;
  constructor(tiles: number, n: number, each: (i: number, add: (tile: number) => void) => void) {
    const count = new Uint32Array(tiles + 1);
    for (let i = 0; i < n; i++)
      each(i, (t) => {
        count[t + 1]++;
      });
    for (let t = 0; t < tiles; t++) count[t + 1] += count[t];
    this.start = count.slice();
    this.items = new Uint32Array(count[tiles]);
    for (let i = 0; i < n; i++)
      each(i, (t) => {
        this.items[count[t]++] = i;
      });
  }
  *in(t: number) {
    for (let k = this.start[t]; k < this.start[t + 1]; k++) yield this.items[k];
  }
}

class Grow {
  rects = new Int16Array(4 * 1024);
  info = new Uint32Array(1024);
  n = 0;
  push(x0: number, y0: number, x1: number, y1: number, info: number) {
    if (this.n === this.info.length) {
      const r = new Int16Array(this.rects.length * 2),
        i = new Uint32Array(this.info.length * 2);
      r.set(this.rects);
      i.set(this.info);
      this.rects = r;
      this.info = i;
    }
    const o = this.n * 4;
    this.rects[o] = x0;
    this.rects[o + 1] = y0;
    this.rects[o + 2] = x1;
    this.rects[o + 3] = y1;
    this.info[this.n++] = info;
  }
}

export interface BitMap {
  /** memory bit stored in the cell at (row, column) of a block, or -1 */ (row: number, col: number): number;
}

export class Tiler {
  readonly nx: number;
  readonly ny: number;
  private readonly layout: Layout;
  private readonly nodes: Nodes;
  private readonly cells: Buckets;
  private readonly wires: Buckets;
  private readonly vias: Buckets;
  private readonly srams: Buckets[];
  private readonly out = Array.from({ length: GROUPS }, () => new Grow());
  private readonly pads: Buckets;
  /** for each memory block placement: which bit it stores, or -1 */
  readonly bitOf: Int32Array;
  /** the simulator's number for each memory block */
  private readonly bank: number[];

  constructor(layout: Layout, nodes: Nodes, bank: number[]) {
    this.layout = layout;
    this.nodes = nodes;
    this.bank = bank;
    this.nx = Math.ceil(layout.w / TILE);
    this.ny = Math.ceil(layout.h / TILE);
    const nt = this.nx * this.ny,
      at = (x: number, y: number) => this.index(Math.floor(x / TILE), Math.floor(y / TILE));
    const ia = layout.get('instAt'),
      wb = layout.get('wireBox'),
      va = layout.get('viaAt');
    this.cells = new Buckets(nt, ia.length / 2, (i, add) => add(at(ia[i * 2], ia[i * 2 + 1])));
    this.vias = new Buckets(nt, va.length / 2, (i, add) => add(at(va[i * 2], va[i * 2 + 1])));
    this.wires = new Buckets(nt, wb.length / 4, (i, add) => this.cover(wb[i * 4], wb[i * 4 + 1], wb[i * 4 + 2], wb[i * 4 + 3], add));

    const pt = layout.get('ioType'),
      pa = layout.get('ioAt'),
      pr = layout.get('ioRot');
    this.pads = new Buckets(nt, pt.length, (i, add) => {
      const k = layout.head.io[pt[i]].box,
        a = turn(pr[i], k[0] / 5, k[1] / 5),
        b = turn(pr[i], k[2] / 5, k[3] / 5);
      this.cover(
        pa[i * 2] + Math.min(a[0], b[0]),
        pa[i * 2 + 1] + Math.min(a[1], b[1]),
        pa[i * 2] + Math.max(a[0], b[0]),
        pa[i * 2 + 1] + Math.max(a[1], b[1]),
        add,
      );
    });

    // The memory's cells are small, but a few of its shapes run right across it.
    const st = layout.get('sramType'),
      sa = layout.get('sramAt'),
      sr = layout.get('sramRot'),
      kinds = layout.head.sram,
      big = 2 * TILE;
    this.srams = layout.head.blocks.map(
      (b) =>
        new Buckets(nt, st.length, (i, add) => {
          const k = kinds[st[i]].box,
            [px, py] = turn(b.rot, sa[i * 2], sa[i * 2 + 1]),
            ox = b.x / 5 + px,
            oy = b.y / 5 + py;
          if ((k[2] - k[0]) / 5 < big && (k[3] - k[1]) / 5 < big) {
            add(at(ox, oy));
            return;
          }
          const c = [turn(sr[i], k[0] / 5, k[1] / 5), turn(sr[i], k[2] / 5, k[3] / 5)].map(([x, y]) => turn(b.rot, x, y));
          this.cover(
            ox + Math.min(c[0][0], c[1][0]),
            oy + Math.min(c[0][1], c[1][1]),
            ox + Math.max(c[0][0], c[1][0]),
            oy + Math.max(c[0][1], c[1][1]),
            add,
          );
        }),
    );
    this.bitOf = Int32Array.from(layout.get('sramBit'));
  }

  private index(tx: number, ty: number): number {
    return Math.min(this.ny - 1, Math.max(0, ty)) * this.nx + Math.min(this.nx - 1, Math.max(0, tx));
  }
  private cover(x0: number, y0: number, x1: number, y1: number, add: (t: number) => void) {
    const ax = Math.max(0, Math.floor(x0 / TILE)),
      bx = Math.min(this.nx - 1, Math.floor((x1 - 1) / TILE));
    const ay = Math.max(0, Math.floor(y0 / TILE)),
      by = Math.min(this.ny - 1, Math.floor((y1 - 1) / TILE));
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) add(y * this.nx + x);
  }

  build(tx: number, ty: number): Tile {
    const { layout: L, nodes, out } = this,
      t = ty * this.nx + tx,
      ox = tx * TILE,
      oy = ty * TILE;
    for (const g of out) g.n = 0;
    const put = (layer: number, net: number, x0: number, y0: number, x1: number, y1: number) =>
      out[groupOf(layer)].push(x0 - ox, y0 - oy, x1 - ox, y1 - oy, net | (layer << NET_BITS));
    /** Long shapes are cut at the tile edge; the cut sides are marked so they are not drawn as edges. */
    const clip = (layer: number, net: number, x0: number, y0: number, x1: number, y1: number) => {
      const X0 = Math.max(x0, ox),
        Y0 = Math.max(y0, oy),
        X1 = Math.min(x1, ox + TILE),
        Y1 = Math.min(y1, oy + TILE);
      if (X0 >= X1 || Y0 >= Y1) return;
      const cut = (x0 < ox ? 1 : 0) | (y0 < oy ? 2 : 0) | (x1 > ox + TILE ? 4 : 0) | (y1 > oy + TILE ? 8 : 0);
      out[groupOf(layer)].push(X0 - ox, Y0 - oy, X1 - ox, Y1 - oy, net | (layer << NET_BITS) | (cut << 23));
    };

    const box = L.get('cellsBox'),
      lay = L.get('cellsLayer'),
      nn = L.get('cellsNet');
    const type = L.get('instType'),
      at = L.get('instAt'),
      rot = L.get('instRot');
    for (const i of this.cells.in(t)) {
      const k = L.head.cells[type[i]],
        x = at[i * 2],
        y = at[i * 2 + 1],
        r = rot[i],
        base = nodes.first[i];
      for (let s = k.shapes[0], e = s + k.shapes[1]; s < e; s++) {
        const [ax, ay] = turn(r, box[s * 4], box[s * 4 + 1]),
          [bx, by] = turn(r, box[s * 4 + 2], box[s * 4 + 3]);
        put(lay[s], nodes.map[base + nn[s]], x + Math.min(ax, bx), y + Math.min(ay, by), x + Math.max(ax, bx), y + Math.max(ay, by));
      }
    }
    const wb = L.get('wireBox'),
      wl = L.get('wireLayer'),
      wn = L.get('wireNet');
    for (const i of this.wires.in(t)) clip(wl[i], wn[i], wb[i * 4], wb[i * 4 + 1], wb[i * 4 + 2], wb[i * 4 + 3]);
    const vk = L.get('viaKind'),
      va = L.get('viaAt'),
      vn = L.get('viaNet');
    for (const i of this.vias.in(t))
      for (const [l, x0, y0, x1, y1] of L.head.viaKinds[vk[i]])
        put(l, vn[i], va[i * 2] + x0, va[i * 2 + 1] + y0, va[i * 2] + x1, va[i * 2 + 1] + y1);

    const pb = L.get('ioBox'),
      pl = L.get('ioLayer'),
      pn = L.get('ioNet'),
      pt = L.get('ioType'),
      pa = L.get('ioAt'),
      pr = L.get('ioRot'),
      run = L.get('ioRun');
    for (const i of this.pads.in(t)) {
      const k = L.head.io[pt[i]],
        x = pa[i * 2],
        y = pa[i * 2 + 1],
        r = pr[i],
        nets = nodes.pad[i];
      for (let s = k.shapes[0], e = s + k.shapes[1]; s < e; s++) {
        const [ax, ay] = turn(r, pb[s * 4], pb[s * 4 + 1]),
          [bx, by] = turn(r, pb[s * 4 + 2], pb[s * 4 + 3]);
        clip(pl[s], nets[pn[s]], x + Math.min(ax, bx), y + Math.min(ay, by), x + Math.max(ax, bx), y + Math.max(ay, by));
      }
      for (let s = k.runs![0], e = s + k.runs![1]; s < e; s++) {
        const o = s * 10,
          w = run[o + 4],
          h = run[o + 5],
          nx = run[o + 6],
          dx = run[o + 7],
          ny = run[o + 8],
          dy = run[o + 9];
        const c0 = turn(r, run[o + 2], run[o + 3]),
          c1 = turn(r, run[o + 2] + dx * (nx - 1) + w, run[o + 3] + dy * (ny - 1) + h);
        if (
          x + Math.max(c0[0], c1[0]) < ox ||
          x + Math.min(c0[0], c1[0]) > ox + TILE ||
          y + Math.max(c0[1], c1[1]) < oy ||
          y + Math.min(c0[1], c1[1]) > oy + TILE
        )
          continue;
        for (let v = 0; v < ny; v++)
          for (let u = 0; u < nx; u++) {
            const [ax, ay] = turn(r, run[o + 2] + dx * u, run[o + 3] + dy * v),
              [bx, by] = turn(r, run[o + 2] + dx * u + w, run[o + 3] + dy * v + h),
              X = x + Math.min(ax, bx),
              Y = y + Math.min(ay, by);
            if (X >= ox && X < ox + TILE && Y >= oy && Y < oy + TILE)
              put(run[o], nets[run[o + 1]], X, Y, x + Math.max(ax, bx), y + Math.max(ay, by));
          }
      }
    }

    const sb = L.get('sramBox'),
      sl = L.get('sramLayer'),
      sn = L.get('sramNet'),
      st = L.get('sramType'),
      sa = L.get('sramAt'),
      sr = L.get('sramRot');
    L.head.blocks.forEach((b, bi) => {
      for (const i of this.srams[bi].in(t)) {
        const k = L.head.sram[st[i]],
          [px, py] = turn(b.rot, sa[i * 2], sa[i * 2 + 1]),
          x = b.x / 5 + px,
          y = b.y / 5 + py;
        const bit = this.bitOf[i],
          q = bit < 0 ? NO_NET : BIT_BASE + (this.bank[bi] * 16384 + bit) * 2;
        for (let s = k.shapes[0], e = s + k.shapes[1]; s < e; s++) {
          const p = turn(sr[i], sb[s * 4], sb[s * 4 + 1]),
            o = turn(sr[i], sb[s * 4 + 2], sb[s * 4 + 3]);
          const [ax, ay] = turn(b.rot, p[0], p[1]),
            [bx, by] = turn(b.rot, o[0], o[1]);
          const name = k.nets[sn[s]],
            net =
              name === undefined
                ? NO_NET
                : name === 'vdd'
                  ? 1
                  : name === 'gnd'
                    ? 0
                    : bit < 0
                      ? NO_NET
                      : name === 'Q'
                        ? q
                        : name === 'Qn'
                          ? q + 1
                          : NO_NET;
          clip(sl[s], net, x + Math.min(ax, bx), y + Math.min(ay, by), x + Math.max(ax, bx), y + Math.max(ay, by));
        }
      }
    });
    return { x: tx, y: ty, rects: out.map((g) => g.rects.slice(0, g.n * 4)), info: out.map((g) => g.info.slice(0, g.n)) };
  }
}
export { LAYERS };
