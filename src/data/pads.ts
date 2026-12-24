import { LAYER, type Layout, turn } from './layout.ts';

/** The big squares round the edge where gold wires land. Positions in layout units. */
export interface Pad {
  x: number;
  y: number;
  /** index into the chip's cells, or -1 for power */ cell: number;
  side: 'n' | 'e' | 's' | 'w';
}

export function pads(L: Layout): Pad[] {
  const box = L.get('ioBox'),
    layer = L.get('ioLayer'),
    type = L.get('ioType'),
    at = L.get('ioAt'),
    rot = L.get('ioRot'),
    cell = L.get('ioCell');
  // In each kind of pad cell, the landing area is the largest piece of the top metal.
  const spot = L.head.io.map((k) => {
    let best = 0,
      c: [number, number] | undefined;
    for (let s = k.shapes[0], e = s + k.shapes[1]; s < e; s++) {
      if (layer[s] !== LAYER.met5) continue;
      const w = box[s * 4 + 2] - box[s * 4],
        h = box[s * 4 + 3] - box[s * 4 + 1],
        a = w * h;
      if (w > 8000 && h > 8000 && a > best) {
        best = a;
        c = [(box[s * 4] + box[s * 4 + 2]) / 2, (box[s * 4 + 1] + box[s * 4 + 3]) / 2];
      }
    }
    return c;
  });
  const out: Pad[] = [];
  type.forEach((t, i) => {
    const c = spot[t];
    if (!c) return;
    const [dx, dy] = turn(rot[i], c[0], c[1]),
      x = at[i * 2] + dx,
      y = at[i * 2 + 1] + dy,
      d = [L.h - y, L.w - x, y, x],
      k = d.indexOf(Math.min(...d));
    out.push({ x, y, cell: cell[i], side: (['n', 'e', 's', 'w'] as const)[k] });
  });
  return out;
}
