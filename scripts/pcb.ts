// Lays out the console's circuit board: places the parts, then finds a path for every signal with a
// two-layer maze router (45-degree corners, vias when it has to). Writes src/world/pcb.json.
import { writeFileSync } from 'node:fs';

type P = [x: number, y: number];
const W = 84,
  H = 146,
  G = 0.35,
  NX = Math.round(W / G) + 1,
  NY = Math.round(H / G) + 1;
const CHIP: P = [0, -13],
  LEAD = 1.9,
  REACH = 14.6;
const at = (i: number) => (i - 4.5) * LEAD;
const side = {
  n: (i: number): P => [CHIP[0] + at(i), CHIP[1] + REACH],
  s: (i: number): P => [CHIP[0] + at(i), CHIP[1] - REACH],
  e: (i: number): P => [CHIP[0] + REACH, CHIP[1] + at(i)],
  w: (i: number): P => [CHIP[0] - REACH, CHIP[1] + at(i)],
};
// The same order as the pads round the die (hw/chip/chip.yaml).
const PINS = {
  n: ['lcd_op0', 'lcd_op1', 'vccd', 'lcd_d0', 'lcd_d1', 'lcd_d2', 'lcd_d3', 'vssd', 'lcd_d4', 'lcd_d5'],
  e: ['audio0', 'audio1', 'vccd', 'vddio', 'vssio', 'heart', 'halted', 'vssd', 'lcd_d7', 'lcd_d6'],
  s: ['cart_cs_n', 'cart_sck', 'vccd', 'cart_mosi', 'cart_miso', 'clk', 'rst_n', 'vssd', 'vdda', 'vssa'],
  w: ['key0', 'key1', 'key2', 'key3', 'vddio', 'vssio', 'key4', 'key5', 'key6', 'key7'],
};
const pin = (n: string): P => {
  for (const s of ['n', 'e', 's', 'w'] as const) {
    const i = PINS[s].indexOf(n);
    if (i >= 0) return side[s](i);
  }
  throw new Error(n);
};

const DPAD: P = [-25, -44],
  BTN: P = [25, -44];
const LCD = ['lcd_op0', 'lcd_op1', 'lcd_d0', 'lcd_d1', 'lcd_d2', 'lcd_d3', 'lcd_d4', 'lcd_d5', 'lcd_d7', 'lcd_d6'];
const CART = ['cart_cs_n', 'cart_sck', 'cart_mosi', 'cart_miso'];
const goal: Record<string, P> = {
  key0: [DPAD[0] - 7, DPAD[1]],
  key1: [DPAD[0] + 7, DPAD[1]],
  key2: [DPAD[0], DPAD[1] + 7],
  key3: [DPAD[0], DPAD[1] - 7],
  key4: [BTN[0] + 6, BTN[1] + 4],
  key5: [BTN[0] - 6, BTN[1] - 4],
  key6: [6.5, -57],
  key7: [-6.5, -57],
  audio0: [2.2, -66],
  audio1: [-2.2, -66],
  heart: [37, 6],
  halted: [37, 1.5],
  clk: [12, -36],
  rst_n: [16.5, -33],
};
LCD.forEach((n, i) => {
  goal[n] = [(i - 4.5) * 2.4, 6.5];
});
CART.forEach((n, i) => {
  goal[n] = [-37 + i * 2.2, 68];
});

const idx = (x: number, y: number, z: number) => (z * NY + y) * NX + x,
  cell = (p: P): [number, number] => [Math.round((p[0] + W / 2) / G), Math.round((p[1] + H / 2) / G)];
const busy = new Uint8Array(NX * NY * 2);
for (let y = 0; y < NY; y++)
  for (let x = 0; x < NX; x++) if (x < 5 || y < 5 || x >= NX - 5 || y >= NY - 5) busy[idx(x, y, 0)] = busy[idx(x, y, 1)] = 1;
const pads: P[] = [...(['n', 'e', 's', 'w'] as const).flatMap((s) => PINS[s].map((_, i) => side[s](i))), ...Object.values(goal)];
// the package itself sits on the top layer
for (let y = -12.6; y <= 12.6; y += G)
  for (let x = -12.6; x <= 12.6; x += G) {
    const [X, Y] = cell([CHIP[0] + x, CHIP[1] + y]);
    busy[idx(X, Y, 0)] = 1;
  }

interface Route {
  net: string;
  pts: [number, number, number][];
}
const routes: Route[] = [];
const DIRS = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

function route(net: string, from: P, to: P): Route | undefined {
  const own = busy.slice(),
    free = (p: P) => {
      const [cx, cy] = cell(p);
      for (let y = -3; y <= 3; y++)
        for (let x = -3; x <= 3; x++)
          for (const z of [0, 1]) {
            const k = idx(cx + x, cy + y, z);
            if (Math.hypot(x, y) < 3.2) own[k] = 0;
          }
    };
  for (const p of pads)
    if (p !== from && p !== to && Math.hypot(p[0] - from[0], p[1] - from[1]) > 0.1) {
      const [cx, cy] = cell(p);
      for (let y = -3; y <= 3; y++)
        for (let x = -3; x <= 3; x++)
          if (Math.hypot(x, y) * G < 1.05) {
            const X = cx + x,
              Y = cy + y;
            if (X >= 0 && Y >= 0 && X < NX && Y < NY) own[idx(X, Y, 0)] = own[idx(X, Y, 1)] = 1;
          }
    }
  free(from);
  free(to);
  const [sx, sy] = cell(from),
    [tx, ty] = cell(to),
    N = NX * NY * 2,
    cost = new Float32Array(N * 9).fill(Infinity),
    prev = new Int32Array(N * 9).fill(-1);
  // state = position and the direction we arrived in, so that corners can be charged for
  const heap: [number, number][] = [],
    push = (f: number, s: number) => {
      heap.push([f, s]);
      let i = heap.length - 1;
      while (i) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
  const pop = () => {
    const top = heap[0],
      last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const h = (x: number, y: number) => {
    const a = Math.abs(x - tx),
      b = Math.abs(y - ty);
    return Math.max(a, b) + 0.414 * Math.min(a, b);
  };
  const s0 = idx(sx, sy, 0) * 9 + 8;
  cost[s0] = 0;
  push(h(sx, sy), s0);
  let end = -1;
  while (heap.length) {
    const [f, s] = pop(),
      dir = s % 9,
      k = (s - dir) / 9,
      z = k >= NX * NY ? 1 : 0,
      x = k % NX,
      y = Math.floor(k / NX) - z * NY,
      g = cost[s];
    if (f > g + h(x, y) + 1e-3) continue;
    if (x === tx && y === ty && z === 0) {
      end = s;
      break;
    }
    for (let d = 0; d < 8; d++) {
      const X = x + DIRS[d][0],
        Y = y + DIRS[d][1];
      if (X < 0 || Y < 0 || X >= NX || Y >= NY) continue;
      const n = idx(X, Y, z);
      if (own[n]) continue;
      let turn = 0;
      if (dir !== 8) {
        const t = Math.min((d - dir + 8) % 8, (dir - d + 8) % 8);
        if (t > 1) continue;
        turn = t * 1.5;
      }
      const c = g + (d & 1 ? 1.414 : 1) * (z ? 1.05 : 1) + turn,
        ns = n * 9 + d;
      if (c < cost[ns] - 1e-4) {
        cost[ns] = c;
        prev[ns] = s;
        push(c + h(X, Y), ns);
      }
    }
    const o = idx(x, y, 1 - z);
    if (!own[o] && g > 0) {
      let ok = true;
      for (let yy = -2; yy <= 2 && ok; yy++)
        for (let xx = -2; xx <= 2; xx++)
          if (own[idx(x + xx, y + yy, z)] || own[idx(x + xx, y + yy, 1 - z)]) {
            ok = false;
            break;
          }
      if (ok) {
        const c = g + 26,
          ns = o * 9 + 8;
        if (c < cost[ns]) {
          cost[ns] = c;
          prev[ns] = s;
          push(c + h(x, y), ns);
        }
      }
    }
  }
  if (end < 0) return undefined;
  const cells: [number, number, number][] = [];
  for (let s = end; s >= 0; s = prev[s]) {
    const k = Math.floor(s / 9),
      z = k >= NX * NY ? 1 : 0;
    cells.push([k % NX, Math.floor(k / NX) - z * NY, z]);
  }
  cells.reverse();
  for (const [x, y, z] of cells)
    for (let yy = -2; yy <= 2; yy++)
      for (let xx = -2; xx <= 2; xx++) busy[idx(Math.min(NX - 1, Math.max(0, x + xx)), Math.min(NY - 1, Math.max(0, y + yy)), z)] = 1;
  const pts = cells.filter((c, i) => {
    if (!i || i === cells.length - 1) return true;
    const a = cells[i - 1],
      b = cells[i + 1];
    return !(c[0] - a[0] === b[0] - c[0] && c[1] - a[1] === b[1] - c[1] && a[2] === c[2] && b[2] === c[2]);
  });
  return { net, pts: pts.map(([x, y, z]) => [+(x * G - W / 2).toFixed(2), +(y * G - H / 2).toFixed(2), z]) };
}
const order = [
  ...LCD,
  'heart',
  'halted',
  'clk',
  'rst_n',
  'key2',
  'key1',
  'key0',
  'key3',
  'key7',
  'key6',
  'key5',
  'key4',
  'audio0',
  'audio1',
  ...[...CART].reverse(),
];
let failed = 0;
for (const n of order) {
  const r = route(n, pin(n), goal[n]);
  if (r) routes.push(r);
  else {
    failed++;
    process.stdout.write(`no path for ${n}\n`);
  }
}
writeFileSync('src/world/pcb.json', JSON.stringify({ w: W, h: H, chip: CHIP, lead: LEAD, reach: REACH, pins: PINS, goal, routes }));
process.stdout.write(
  `${routes.length} signals routed, ${failed} failed, ${routes.reduce((a, r) => a + r.pts.filter((p, i) => i && p[2] !== r.pts[i - 1][2]).length, 0)} vias\n`,
);
