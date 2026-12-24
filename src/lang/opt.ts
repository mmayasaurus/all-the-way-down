import { type Block, type Ins, type IrFn, type Op, type Term, defOf, isC, mapUses, succs, usesOf } from './ir.ts';
import { compute } from './lower.ts';

/** Reading a device register can have side effects, so those loads are never merged or dropped. */
const isDevice = (i: Ins) => i.k === 'load' && isC(i.base) && i.base.c + i.off >= 0x4000;

export function optimize(f: IrFn): void {
  for (let round = 0; round < 8; round++) {
    const a = tidyBlocks(f),
      b = propagate(f),
      c = dropDead(f);
    if (!a && !b && !c) break;
  }
}

/** Remove unreachable blocks, skip over empty ones, and join blocks that always follow each other. */
function tidyBlocks(f: IrFn): boolean {
  let changed = false;
  const { blocks } = f;
  const hop = (n: number): number => {
    const seen = new Set<number>();
    while (!blocks[n].ins.length && blocks[n].term.k === 'jmp' && !seen.has(n)) {
      seen.add(n);
      n = (blocks[n].term as Term & { k: 'jmp' }).to;
    }
    return n;
  };
  for (const b of blocks) {
    const t = b.term;
    if (t.k === 'jmp') {
      const n = hop(t.to);
      if (n !== t.to) {
        b.term = { ...t, to: n };
        changed = true;
      }
    }
    if (t.k === 'br') {
      const x = hop(t.t),
        y = hop(t.f);
      if (x === y) {
        b.term = { k: 'jmp', to: x, line: t.line, lib: t.lib };
        changed = true;
      } else if (x !== t.t || y !== t.f) {
        b.term = { ...t, t: x, f: y };
        changed = true;
      }
    }
  }
  const preds = new Int32Array(blocks.length),
    reach = new Set([0]),
    todo = [0];
  while (todo.length)
    for (const s of succs(blocks[todo.pop()!].term)) {
      preds[s]++;
      if (!reach.has(s)) {
        reach.add(s);
        todo.push(s);
      }
    }
  for (const n of reach) {
    for (let t = blocks[n].term; t.k === 'jmp' && t.to !== n && t.to !== 0 && preds[t.to] === 1 && reach.has(n); t = blocks[n].term) {
      const m = t.to;
      blocks[n].ins.push(...blocks[m].ins);
      blocks[n].term = blocks[m].term;
      blocks[n].depth = Math.max(blocks[n].depth, blocks[m].depth);
      blocks[m].ins = [];
      blocks[m].term = { k: 'halt', line: 0, lib: false };
      reach.delete(m);
      changed = true;
    }
  }
  if (reach.size < blocks.length) {
    const order = [...reach].sort((a, b) => a - b),
      at = new Map(order.map((n, i) => [n, i]));
    f.blocks = order.map((n) => {
      const b = blocks[n],
        t = b.term;
      return {
        ...b,
        term: t.k === 'jmp' ? { ...t, to: at.get(t.to)! } : t.k === 'br' ? { ...t, t: at.get(t.t)!, f: at.get(t.f)! } : t,
      } as Block;
    });
    changed = true;
  }
  return changed;
}

/** Copies, constants and repeated work. */
function propagate(f: IrFn): boolean {
  let changed = false;
  const defs = new Int32Array(f.nv),
    only = new Map<number, Ins>();
  for (const p of f.params) defs[p]++;
  for (const b of f.blocks)
    for (const i of b.ins) {
      const d = defOf(i);
      if (d >= 0) {
        defs[d]++;
        only.set(d, i);
      }
    }
  // Anything assigned exactly once from a constant, or from something itself assigned once, is just an alias.
  const alias = new Map<number, Op>();
  for (const [d, i] of only) if (defs[d] === 1 && i.k === 'mv' && (isC(i.a) || defs[i.a] === 1)) alias.set(d, i.a);
  const resolve = (o: Op): Op => {
    let n = 0;
    while (!isC(o) && alias.has(o) && n++ < 50) o = alias.get(o)!;
    return o;
  };

  for (const b of f.blocks) {
    const copy = new Map<number, Op>(),
      known = new Map<string, number>();
    const sub = (o: Op): Op => {
      const r = resolve(o);
      if (isC(r)) return r;
      const c = copy.get(r);
      return c === undefined ? r : c;
    };
    const forget = (d: number) => {
      copy.delete(d);
      for (const [k, v] of copy) if (v === d) copy.delete(k);
      for (const [k, v] of known) if (v === d || k.includes(`v${d};`)) known.delete(k);
    };
    const key = (o: Op) => (isC(o) ? `c${o.c};` : `v${o};`);
    b.ins = b.ins
      .map((i0) => {
        let i = mapUses(i0, sub);
        if (JSON.stringify(i) !== JSON.stringify(i0)) changed = true;
        if (i.k === 'bin') i = simplify(i);
        if ((i.k === 'load' || i.k === 'store') && isC(i.base) && i.base.c !== 0) i = { ...i, base: { c: 0 }, off: (i.off + i.base.c) | 0 };
        const d = defOf(i);
        const k =
          i.k === 'bin'
            ? `${i.op}${key(i.a)}${key(i.b)}`
            : i.k === 'frame'
              ? `frame${i.slot};`
              : i.k === 'load' && !isDevice(i)
                ? `L${i.w}${key(i.base)}${i.off};`
                : '';
        const had = k ? known.get(k) : undefined;
        if (had !== undefined && had !== d) {
          i = { k: 'mv', d, a: had, line: i.line, lib: i.lib };
          changed = true;
        }
        if (d >= 0) forget(d);
        if (i.k === 'store' || i.k === 'call') for (const x of known.keys()) if (x[0] === 'L') known.delete(x);
        if (i.k === 'mv' && i.a !== d) copy.set(d, i.a);
        else if (k && !k.includes(`v${d};`)) known.set(k, d);
        return i;
      })
      .filter((i) => !(i.k === 'mv' && i.a === i.d));
    const t0 = b.term;
    let t = mapUses(t0, sub);
    if (JSON.stringify(t) !== JSON.stringify(t0)) changed = true;
    if (t.k === 'br' && isC(t.a) && isC(t.b)) {
      const x = t.a.c,
        y = t.b.c,
        u = x >>> 0 < y >>> 0;
      const yes = { eq: x === y, ne: x !== y, lt: x < y, ge: x >= y, ltu: u, geu: !u }[t.cc];
      t = { k: 'jmp', to: yes ? t.t : t.f, line: t.line, lib: t.lib };
      changed = true;
    }
    b.term = t;
  }
  return changed;
}

function simplify(i: Ins & { k: 'bin' }): Ins {
  let { a, b, op } = i;
  const mv = (o: Op): Ins => ({ k: 'mv', d: i.d, a: o, line: i.line, lib: i.lib });
  if (isC(a) && isC(b)) return mv({ c: compute(op, a.c, b.c) });
  if (isC(a) && ['add', 'and', 'or', 'xor', 'mul'].includes(op)) [a, b] = [b, a];
  if (isC(b)) {
    if (op === 'sub') {
      op = 'add';
      b = { c: -b.c | 0 };
    }
    if (b.c === 0 && ['add', 'or', 'xor', 'sll', 'srl', 'sra'].includes(op)) return mv(a);
    if (b.c === 0 && (op === 'and' || op === 'mul')) return mv(b);
    if (b.c === -1 && op === 'and') return mv(a);
    if (b.c === 1 && op === 'mul') return mv(a);
    if (op === 'mul' && b.c > 0 && (b.c & (b.c - 1)) === 0) return { ...i, op: 'sll', a, b: { c: 31 - Math.clz32(b.c) } };
  }
  return { ...i, a, b, op };
}

function dropDead(f: IrFn): boolean {
  const used = new Uint8Array(f.nv);
  let changed = false;
  for (const b of f.blocks) for (const i of [...b.ins, b.term]) for (const u of usesOf(i)) if (!isC(u)) used[u] = 1;
  for (const b of f.blocks) {
    const keep = b.ins.filter((i) => {
      const d = defOf(i);
      return d < 0 || used[d] || i.k === 'call' || isDevice(i);
    });
    if (keep.length !== b.ins.length) {
      b.ins = keep;
      changed = true;
    }
  }
  return changed;
}
