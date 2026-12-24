import { type Block, type Ins, type IrFn, type Op, defOf, isC, mapUses, succs, usesOf } from './ir.ts';

/** Registers the compiler may hand out (x0 is zero, x1 the return address, x2 the stack). */
export const POOL = [10, 11, 12, 13, 14, 15, 5, 6, 7, 3, 4, 8, 9];
/** Recursive functions save these for their callers. */
export const KEPT = [3, 4, 8, 9];

export interface Convention {
  params: number[];
  clobbers: Set<number>;
  returns: boolean;
}
export interface Allocated {
  reg: number[];
  convention: Convention;
  ir: IrFn;
}

/**
 * Graph-colouring register allocation. Two values that are alive at the same time need different
 * registers; colour the conflict graph with thirteen colours, and if that fails move the least-used
 * value to the stack and try again.
 *
 * Functions are done callees-first, and each one records exactly which registers it disturbs, so
 * callers only avoid those. Most calls end up saving nothing at all.
 */
export function allocate(ir: IrFn, callee: (f: string) => Convention, recursive: boolean, isMain: boolean): Allocated {
  const fixed = new Map<number, number>(),
    constOf = new Map<number, number>();
  const fresh = () => ir.nv++;
  const pinned = (r: number) => {
    const v = fresh();
    fixed.set(v, r);
    return v;
  };
  legalize(ir, callee, fresh, pinned, constOf);
  let params = ir.params;
  if (recursive) {
    params = ir.params.map((_, i) => pinned(POOL[i]));
    ir.blocks[0].ins.unshift(...ir.params.map((p, i): Ins => ({ k: 'mv', d: p, a: params[i], line: 0, lib: true })));
  }
  const tiny = new Set<number>();

  for (let round = 0; ; round++) {
    if (round > 60) throw new Error(`register allocation did not settle in ${ir.name}`);
    const n = ir.nv,
      liveOut = liveness(ir);
    const adj: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
    const forbid = new Array<number>(n).fill(0),
      weight = new Float64Array(n);
    const moves: { d: number; a: number; w: number }[] = [];
    const edge = (a: number, b: number) => {
      if (a !== b) {
        adj[a].add(b);
        adj[b].add(a);
      }
    };
    ir.blocks.forEach((b, bi) => {
      const live = new Set(liveOut[bi]),
        w = 10 ** Math.min(b.depth, 6);
      for (const u of usesOf(b.term))
        if (!isC(u)) {
          live.add(u);
          weight[u] += w;
        }
      for (let k = b.ins.length - 1; k >= 0; k--) {
        const i = b.ins[k],
          d = defOf(i);
        if (d >= 0) {
          weight[d] += w;
          for (const l of live) if (l !== d && !(i.k === 'mv' && i.a === l)) edge(d, l);
          live.delete(d);
          if (i.k === 'mv' && !isC(i.a)) moves.push({ d, a: i.a, w });
        }
        if (i.k === 'call') for (const r of callee(i.f).clobbers) for (const l of live) forbid[l] |= 1 << r;
        for (const u of usesOf(i))
          if (!isC(u)) {
            live.add(u);
            weight[u] += w;
          }
      }
      if (bi === 0) {
        for (const p of params) for (const q of [...params, ...live]) edge(p, q);
      }
    });

    // Merge the two sides of a copy when that cannot make colouring harder.
    const rep = Array.from({ length: n }, (_, i) => i);
    const find = (x: number): number => {
      while (rep[x] !== x) x = rep[x] = rep[rep[x]];
      return x;
    };
    const K = (x: number) => {
      let k = 0;
      for (const r of POOL) if (!((forbid[x] >> r) & 1)) k++;
      return k;
    };
    moves.sort((x, y) => y.w - x.w);
    for (let again = true; again;) {
      again = false;
      for (const m of moves) {
        let a = find(m.a),
          d = find(m.d);
        if (a === d || adj[a].has(d)) continue;
        const fa = fixed.get(a),
          fd = fixed.get(d);
        if (fa !== undefined && fd !== undefined && fa !== fd) continue;
        if (fd !== undefined && fa === undefined) [a, d] = [d, a]; // a is the fixed one, if any
        const r = fixed.get(a);
        if (r !== undefined) {
          if ((forbid[d] >> r) & 1) continue;
          let ok = true;
          for (const x of adj[d])
            if (fixed.get(x) === r || (!adj[a].has(x) && fixed.get(x) === undefined && adj[x].size >= K(x))) {
              ok = false;
              break;
            }
          if (!ok) continue;
        } else {
          const both = new Set([...adj[a], ...adj[d]]);
          let heavy = 0;
          const f = forbid[a] | forbid[d];
          let k = 0;
          for (const q of POOL) if (!((f >> q) & 1)) k++;
          for (const x of both) if (fixed.has(x) || adj[x].size >= K(x)) heavy++;
          if (heavy >= k) continue;
        }
        rep[d] = a;
        weight[a] += weight[d];
        forbid[a] |= forbid[d];
        for (const x of adj[d]) {
          adj[x].delete(d);
          adj[x].add(a);
          adj[a].add(x);
        }
        adj[d].clear();
        if (tiny.has(d)) tiny.add(a);
        if (constOf.has(a) !== constOf.has(d)) constOf.delete(a);
        again = true;
      }
    }

    const nodes: number[] = [];
    for (let x = 0; x < n; x++) if (find(x) === x && !fixed.has(x) && (weight[x] > 0 || params.includes(x))) nodes.push(x);
    const degree = new Map(nodes.map((x) => [x, adj[x].size])),
      stack: number[] = [],
      left = new Set(nodes);
    while (left.size) {
      let pick = -1;
      for (const x of left)
        if (degree.get(x)! < K(x)) {
          pick = x;
          break;
        }
      if (pick < 0) {
        let best = Infinity;
        for (const x of left) {
          const cost = (tiny.has(x) ? 1e12 : weight[x] * (constOf.has(x) ? 0.4 : 1)) / (degree.get(x)! + 1);
          if (cost < best) {
            best = cost;
            pick = x;
          }
        }
      }
      left.delete(pick);
      stack.push(pick);
      for (const y of adj[pick]) if (left.has(y)) degree.set(y, degree.get(y)! - 1);
    }
    const color = new Map<number, number>(fixed),
      usedRegs = new Set<number>(fixed.values()),
      spilled: number[] = [];
    const order = recursive ? [...POOL.filter((r) => !KEPT.includes(r)), ...KEPT] : POOL;
    while (stack.length) {
      const x = stack.pop()!;
      let bad = forbid[x];
      for (const y of adj[x]) {
        const c = color.get(y);
        if (c !== undefined) bad |= 1 << c;
      }
      const free = order.filter((r) => !((bad >> r) & 1));
      if (!free.length) {
        spilled.push(x);
        continue;
      }
      const friend = moves
        .map((m) => (find(m.a) === x ? color.get(find(m.d)) : find(m.d) === x ? color.get(find(m.a)) : undefined))
        .find((r) => r !== undefined && free.includes(r));
      const c = friend ?? free.find((r) => usedRegs.has(r)) ?? free[0];
      color.set(x, c);
      usedRegs.add(c);
    }
    if (!spilled.length) {
      const reg = Array.from({ length: n }, (_, x) => color.get(find(x)) ?? 0),
        clobbers = new Set<number>(params.map((p) => reg[p]));
      for (const b of ir.blocks)
        for (const i of b.ins) {
          const d = defOf(i);
          if (d >= 0) clobbers.add(reg[d]);
          if (i.k === 'call') for (const r of callee(i.f).clobbers) clobbers.add(r);
        }
      if (recursive) for (const r of KEPT) clobbers.delete(r);
      const returns = ir.blocks.some((b) => b.term.k === 'ret' && b.term.a !== undefined);
      return { reg, ir, convention: { params: params.map((p) => reg[p]), clobbers: isMain ? new Set() : clobbers, returns } };
    }
    for (const s of spilled)
      spill(ir, new Set(Array.from({ length: n }, (_, x) => x).filter((x) => find(x) === s)), fresh, tiny, constOf, params);
  }
}

/** Constants the instruction set cannot hold go into registers, and calls get their arguments lined up. */
function legalize(
  ir: IrFn,
  callee: (f: string) => Convention,
  fresh: () => number,
  pinned: (r: number) => number,
  constOf: Map<number, number>,
) {
  const fits = (c: number) => c >= -2048 && c <= 2047;
  // A constant used inside a loop is worth keeping in a register for the whole function.
  const heat = new Map<number, number>();
  const pooled = new Map<number, number>();
  let counting = true;
  const need = (c: number, out: Ins[], b: Block, at: { line: number; lib: boolean }): Op => {
    if (c === 0) return { c: 0 };
    if (counting) {
      heat.set(c, (heat.get(c) ?? 0) + (b.depth ? 10 ** b.depth : 0));
      return { c };
    }
    const p = pooled.get(c);
    if (p !== undefined) return p;
    const v = fresh();
    out.push({ k: 'mv', d: v, a: { c }, line: at.line, lib: at.lib });
    return v;
  };
  const pass = () =>
    ir.blocks.map((b) => {
      const out: Ins[] = [];
      const addr = <T extends Ins & { k: 'load' | 'store' }>(i: T): T => {
        if (fits(i.off)) return i;
        const lo = (i.off << 20) >> 20,
          hi = (i.off - lo) | 0,
          h = need(hi, out, b, i);
        if (isC(i.base)) return { ...i, base: h, off: lo };
        const v = counting ? 0 : fresh();
        if (!counting) out.push({ k: 'bin', op: 'add', d: v, a: i.base, b: h, line: i.line, lib: i.lib });
        return { ...i, base: v, off: lo };
      };
      for (const i of b.ins) {
        switch (i.k) {
          case 'bin': {
            const a = isC(i.a) ? need(i.a.c, out, b, i) : i.a;
            const imm = isC(i.b) && i.op !== 'mul' && i.op !== 'sub' && fits(i.b.c);
            out.push({ ...i, a, b: isC(i.b) && !imm ? need(i.b.c, out, b, i) : i.b });
            break;
          }
          case 'load':
            out.push(addr(i));
            break;
          case 'store': {
            const a = isC(i.a) ? need(i.a.c, out, b, i) : i.a;
            const x = addr({ ...i, a });
            out.push(x);
            break;
          }
          case 'call': {
            if (counting) {
              out.push(i);
              break;
            }
            const conv = callee(i.f),
              args = i.args.map((a, k) => {
                const t = pinned(conv.params[k]);
                out.push({ k: 'mv', d: t, a, line: i.line, lib: i.lib });
                return t;
              });
            if (i.d < 0) out.push({ ...i, args });
            else {
              const r = pinned(10);
              out.push({ ...i, args, d: r }, { k: 'mv', d: i.d, a: r, line: i.line, lib: i.lib });
            }
            break;
          }
          default:
            out.push(i);
        }
      }
      let term = b.term;
      if (term.k === 'br')
        term = { ...term, a: isC(term.a) ? need(term.a.c, out, b, term) : term.a, b: isC(term.b) ? need(term.b.c, out, b, term) : term.b };
      if (term.k === 'ret' && term.a !== undefined && !counting) {
        const r = pinned(10);
        out.push({ k: 'mv', d: r, a: term.a, line: term.line, lib: term.lib });
        term = { ...term, a: r };
      }
      return { ...b, ins: out, term };
    });
  pass();
  counting = false;
  const hot = [...heat]
    .filter(([, h]) => h > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  for (const [c] of hot) {
    const v = fresh();
    pooled.set(c, v);
    constOf.set(v, c);
  }
  ir.blocks = pass();
  ir.blocks[0].ins.unshift(...hot.map(([c]): Ins => ({ k: 'mv', d: pooled.get(c)!, a: { c }, line: ir.blocks[0].term.line, lib: false })));
}

function liveness(ir: IrFn): Set<number>[] {
  const n = ir.blocks.length,
    use: Set<number>[] = [],
    def: Set<number>[] = [];
  for (const b of ir.blocks) {
    const u = new Set<number>(),
      d = new Set<number>();
    for (const i of [...b.ins, b.term]) {
      for (const x of usesOf(i)) if (!isC(x) && !d.has(x)) u.add(x);
      if ('d' in i && i.d >= 0) d.add(i.d);
    }
    use.push(u);
    def.push(d);
  }
  const inn = use.map((u) => new Set(u)),
    out: Set<number>[] = Array.from({ length: n }, () => new Set());
  for (let changed = true; changed;) {
    changed = false;
    for (let b = n - 1; b >= 0; b--)
      for (const s of succs(ir.blocks[b].term))
        for (const x of inn[s])
          if (!out[b].has(x)) {
            out[b].add(x);
            changed = true;
            if (!def[b].has(x)) inn[b].add(x);
          }
  }
  return out;
}

function spill(ir: IrFn, group: Set<number>, fresh: () => number, tiny: Set<number>, constOf: Map<number, number>, params: number[]) {
  const all = [...group],
    c = all.length === 1 ? constOf.get(all[0]) : undefined;
  const slot = c === undefined ? ir.slots.push(4) - 1 : -1;
  const named = all.find((v) => ir.names.has(v));
  if (slot >= 0 && named !== undefined) ir.slotNames.set(slot, ir.names.get(named)!);
  for (const b of ir.blocks) {
    const out: Ins[] = [];
    const reload = (line: number, lib: boolean) => {
      const t = fresh();
      tiny.add(t);
      out.push(
        c !== undefined ? { k: 'mv', d: t, a: { c }, line, lib } : { k: 'load', w: 'w', d: t, base: { c: -1 - slot }, off: 0, line, lib },
      );
      return t;
    };
    for (const i of b.ins) {
      if (c !== undefined && defOf(i) === all[0]) continue;
      if (i.k === 'mv' && !isC(i.a) && group.has(i.a) && group.has(i.d)) continue;
      let t = -1;
      let j = mapUses(i, (o) => (!isC(o) && group.has(o) ? (t = t < 0 ? reload(i.line, i.lib) : t) : o));
      const d = defOf(j);
      if (group.has(d)) {
        const nd = fresh();
        tiny.add(nd);
        j = { ...j, d: nd } as Ins;
        out.push(j);
        out.push({ k: 'store', w: 'w', a: nd, base: { c: -1 - slot }, off: 0, line: i.line, lib: i.lib });
      } else out.push(j);
    }
    let t = -1;
    const term = mapUses(b.term, (o) => (!isC(o) && group.has(o) ? (t = t < 0 ? reload(b.term.line, b.term.lib) : t) : o));
    b.ins = out;
    b.term = term;
  }
  for (const p of params)
    if (group.has(p)) ir.blocks[0].ins.unshift({ k: 'store', w: 'w', a: p, base: { c: -1 - slot }, off: 0, line: 0, lib: true });
}
