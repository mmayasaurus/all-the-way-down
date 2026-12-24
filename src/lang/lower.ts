import {
  CHAR,
  CompileError,
  type Ex,
  type Fn,
  type Global,
  INT,
  type Pos,
  type Program,
  SHORT,
  type St,
  type Type,
  ptr,
  sizeOf,
  typeName,
} from './ast.ts';
import { type BinOp, type Block, type Cc, type IrFn, type Op, type Term, type Width, isC } from './ir.ts';
import { fold } from './parse.ts';

export const RAM_END = 0x2000;

export interface Symbol_ {
  name: string;
  addr: number;
  t: Type;
}
export interface Lowered {
  fns: IrFn[];
  data: Uint8Array;
  symbols: Symbol_[];
  bss: number;
  calls: Map<string, Set<string>>;
}

interface Val {
  o: Op;
  t: Type;
}
type Place = { k: 'reg'; v: number; t: Type } | { k: 'mem'; base: Op; off: number; t: Type };
type Scope = Map<string, Place>;

const isPtr = (t: Type): t is Type & { k: 'ptr' } => t.k === 'ptr';
const widthOf = (t: Type): Width => (t.k === 'char' ? 'bu' : t.k === 'short' ? 'h' : 'w');

/** Turns syntax into three-address code, deciding where every variable lives. */
export function lower(prog: Program): Lowered {
  const fnByName = new Map<string, Fn>(),
    globalByName = new Map<string, Global>();
  for (const f of prog.fns) {
    if (fnByName.has(f.name) && !fnByName.get(f.name)!.lib) throw new CompileError(`there are two functions called "${f.name}"`, f);
    fnByName.set(f.name, f); // a program may replace a library function
  }
  for (const g of prog.globals) globalByName.set(g.name, g);
  const main = fnByName.get('main');
  if (!main) throw new CompileError('every program needs a main() function', { line: 1, col: 1 });

  // Only keep what main can reach.
  const callGraph = new Map<string, Map<string, number>>(),
    callSites = new Map<string, number>(),
    usedGlobals = new Set<string>();
  const size = new Map<string, number>();
  const scan = (name: string) => {
    if (callGraph.has(name)) return;
    const calls = new Map<string, number>();
    callGraph.set(name, calls);
    let n = 0;
    walk(fnByName.get(name)!.body, (e) => {
      n++;
      const callee =
        e.k === 'call'
          ? e.name
          : e.k === 'bin' && e.op === '/'
            ? '__div'
            : e.k === 'bin' && e.op === '%'
              ? '__mod'
              : e.k === 'assign' && e.op === '/'
                ? '__div'
                : e.k === 'assign' && e.op === '%'
                  ? '__mod'
                  : undefined;
      if (callee && fnByName.has(callee)) {
        calls.set(callee, (calls.get(callee) ?? 0) + 1);
        callSites.set(callee, (callSites.get(callee) ?? 0) + 1);
      }
      if (e.k === 'id' && globalByName.has(e.name)) usedGlobals.add(e.name);
    });
    size.set(name, n);
    for (const c of calls.keys()) scan(c);
  };
  scan('main');
  const recursive = new Set<string>();
  for (const f of callGraph.keys()) {
    const seen = new Set<string>(),
      todo = [...callGraph.get(f)!.keys()];
    while (todo.length) {
      const x = todo.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      todo.push(...callGraph.get(x)!.keys());
    }
    if (seen.has(f)) recursive.add(f);
  }
  // Small functions are copied into the code that calls them. What counts is their size once their own calls have
  // been copied in too, or a chain of little functions that each call the last one twice would never end.
  const grown = new Map<string, number>();
  const inlineable = (f: string): boolean =>
    f !== 'main' &&
    !recursive.has(f) &&
    ((size.get(f)! <= 16 && full(f) <= 60) || (callSites.get(f) === 1 && size.get(f)! <= 120 && full(f) <= 600));
  const full = (f: string): number => {
    let n = grown.get(f);
    if (n !== undefined) return n;
    n = size.get(f)!;
    for (const [g, times] of callGraph.get(f)!) if (inlineable(g)) n += times * full(g);
    grown.set(f, n);
    return n;
  };

  // Lay out memory. Address 0 holds a jump to the code, then data (small things first, because the
  // first 2 KB can be reached in one instruction), then code. Zeroed arrays sit at the very top.
  const bytes: number[] = [0, 0, 0, 0];
  const symbols: Symbol_[] = [],
    addr = new Map<string, number>();
  const align = (n: number) => {
    while (bytes.length % n) bytes.push(0);
  };
  const elem = (t: Type): Type => (t.k === 'arr' ? elem(t.of) : t);
  const put = (v: number, n: number) => {
    for (let i = 0; i < n; i++) bytes.push((v >> (8 * i)) & 255);
  };
  const strings = new Map<string, number>();
  const addString = (s: string): number => {
    let a = strings.get(s);
    if (a === undefined) {
      a = bytes.length;
      for (const ch of s) bytes.push(ch.charCodeAt(0) & 255);
      bytes.push(0);
      strings.set(s, a);
    }
    return a;
  };
  const used = [...usedGlobals].map((n) => globalByName.get(n)!);
  let bss = RAM_END;
  const constVal = (e: Ex): number => {
    if (e.k === 'num') return e.v;
    if (e.k === 'un' && e.op === '-') return -constVal(e.e) | 0;
    if (e.k === 'un' && e.op === '~') return ~constVal(e.e);
    if (e.k === 'bin') return fold(e.op, constVal(e.a), constVal(e.b), e);
    if (e.k === 'str') return addString(e.v);
    if (e.k === 'id') {
      const a = addr.get(e.name);
      if (a !== undefined && globalByName.get(e.name)!.t.k === 'arr') return a;
    }
    throw new CompileError('a global variable has to start with a constant', e);
  };
  const isZeroed = (g: Global) => !g.init && !g.list && !g.words;
  const rank = (g: Global) => (g.t.k === 'arr' ? sizeOf(g.t) + 8 : 0);
  for (const g of used.filter((x) => !isZeroed(x) || x.t.k !== 'arr').sort((a, b) => rank(a) - rank(b))) {
    const el = elem(g.t),
      n = sizeOf(el);
    align(g.t.k === 'arr' && (g.words || n === 4) ? 4 : n);
    if (g.words) {
      addr.set(g.name, bytes.length);
      for (const w of g.words) put(w, 4);
    } else {
      const vals = (g.list ?? (g.init ? [g.init] : [])).map(constVal),
        count = sizeOf(g.t) / n; // may add strings
      if (vals.length > count) throw new CompileError(`too many values for ${typeName(g.t)}`, g);
      align(n);
      addr.set(g.name, bytes.length);
      for (let i = 0; i < count; i++) put(vals[i] ?? 0, n);
    }
    symbols.push({ name: g.name, addr: addr.get(g.name)!, t: g.t });
  }
  for (const g of used.filter((x) => isZeroed(x) && x.t.k === 'arr')) {
    bss = (bss - sizeOf(g.t)) & ~3;
    addr.set(g.name, bss);
    symbols.push({ name: g.name, addr: bss, t: g.t });
  }

  const realCalls = new Map<string, Set<string>>(),
    fns: IrFn[] = [],
    queue = ['main'],
    done = new Set<string>();
  while (queue.length) {
    const f = queue.pop()!;
    if (done.has(f)) continue;
    done.add(f);
    const calls = new Set<string>();
    realCalls.set(f, calls);
    fns.push(lowerFn(fnByName.get(f)!, calls));
    queue.push(...calls);
  }
  align(4);
  return { fns, data: Uint8Array.from(bytes), symbols: symbols.sort((a, b) => a.addr - b.addr), bss, calls: realCalls };

  function lowerFn(root: Fn, calls: Set<string>): IrFn {
    const ir: IrFn = { name: root.name, params: [], blocks: [], slots: [], nv: 0, names: new Map(), slotNames: new Map() };
    let depth = 0,
      cur = -1,
      line = root.line,
      lib = root.lib;
    const v = (name?: string) => {
      const n = ir.nv++;
      if (name) ir.names.set(n, name);
      return n;
    };
    const block = () => {
      ir.blocks.push({ ins: [], term: { k: 'halt', line, lib }, depth });
      return ir.blocks.length - 1;
    };
    const b = (): Block => ir.blocks[cur];
    const end = (
      t: { k: 'jmp'; to: number } | { k: 'ret'; a?: Op } | { k: 'halt' } | { k: 'br'; cc: Cc; a: Op; b: Op; t: number; f: number },
    ) => {
      if (cur >= 0) b().term = { ...t, line, lib } as Term;
      cur = -1;
    };
    const go = (to: number) => {
      if (cur >= 0) end({ k: 'jmp', to });
    };
    const live = () => {
      if (cur < 0) cur = block();
    }; // code after a return: compile it, then drop it
    const emit = (i: Record<string, unknown>) => {
      live();
      b().ins.push({ ...i, line, lib } as never);
    };
    const at = <T>(p: Pos, f: () => T): T => {
      const old = line;
      line = p.line;
      const r = f();
      line = old;
      return r;
    };

    interface Ctx {
      fn: Fn;
      scopes: Scope[];
      ret?: { v: number; to: number };
      brk: number[];
      cont: number[];
      addressed: Set<string>;
    }
    const newCtx = (fn: Fn): Ctx => {
      const addressed = new Set<string>();
      walk(fn.body, (e) => {
        if (e.k === 'un' && e.op === '&' && e.e.k === 'id') addressed.add(e.e.name);
      });
      return { fn, scopes: [new Map()], brk: [], cont: [], addressed };
    };
    let cx = newCtx(root);

    const bin = (op: BinOp, a: Op, c: Op): Op => {
      if (isC(a) && isC(c)) return { c: compute(op, a.c, c.c) };
      if (isC(a) && ['add', 'and', 'or', 'xor', 'mul'].includes(op)) [a, c] = [c, a];
      if (isC(c)) {
        if (c.c === 0 && ['add', 'sub', 'or', 'xor', 'sll', 'srl', 'sra'].includes(op)) return a;
        if (c.c === 0 && (op === 'and' || op === 'mul')) return c;
        if (c.c === -1 && op === 'and') return a;
        if (op === 'sub') {
          op = 'add';
          c = { c: -c.c | 0 };
        }
        if (op === 'mul') return mulConst(a, c.c);
      }
      const d = v();
      emit({ k: 'bin', op, d, a, b: c });
      return d;
    };
    /** Multiplying costs one cycle per binary digit, so shifts and adds often win. */
    const mulConst = (a: Op, c: number): Op => {
      if (c === 1) return a;
      if (c < 0 && c !== -0x80000000) return bin('sub', { c: 0 }, mulConst(a, -c));
      const lo = 31 - Math.clz32(c & -c),
        m = c >>> lo;
      const sh = (x: Op, n: number) => bin('sll', x, { c: n });
      if (m === 1) return sh(a, lo);
      const up = 31 - Math.clz32(m + 1),
        dn = 31 - Math.clz32(m - 1);
      if (m + 1 === 1 << up) return sh(bin('sub', sh(a, up), a), lo);
      if (m - 1 === 1 << dn) return sh(bin('add', sh(a, dn), a), lo);
      const d = v();
      emit({ k: 'bin', op: 'mul', d, a, b: { c } });
      return d;
    };

    const find = (name: string, p: Pos): Place | { k: 'global'; g: Global } => {
      for (let i = cx.scopes.length - 1; i >= 0; i--) {
        const s = cx.scopes[i].get(name);
        if (s) return s;
      }
      const g = globalByName.get(name);
      if (g) return { k: 'global', g };
      if (fnByName.has(name)) throw new CompileError(`"${name}" is a function: call it with ${name}(...)`, p);
      throw new CompileError(`"${name}" has not been declared`, p);
    };

    /** Where does this expression live? */
    const place = (e: Ex): Place => {
      switch (e.k) {
        case 'id': {
          const s = find(e.name, e);
          return s.k === 'global' ? { k: 'mem', base: { c: 0 }, off: addr.get(e.name)!, t: s.g.t } : s;
        }
        case 'index': {
          const a = value(e.a),
            i = value(e.i);
          if (!isPtr(a.t)) throw new CompileError(`${typeName(a.t)} cannot be indexed with [ ]`, e);
          const n = sizeOf(a.t.to);
          if (isC(i.o)) return norm(a.o, Math.imul(i.o.c, n), a.t.to);
          const [io, ik] = splitConst(i.o);
          const scaled = bin('mul', io, { c: n });
          return isC(a.o) ? norm(scaled, (a.o.c + ik * n) | 0, a.t.to) : norm(bin('add', a.o, scaled), ik * n, a.t.to);
        }
        case 'un':
          if (e.op === '*') {
            const a = value(e.e);
            if (!isPtr(a.t)) throw new CompileError(`only a pointer can be followed with *, and this is ${typeName(a.t)}`, e);
            return norm(a.o, 0, a.t.to);
          }
      }
      throw new CompileError('this cannot be assigned to', e);
    };
    const norm = (base: Op, off: number, t: Type): Place =>
      isC(base) ? { k: 'mem', base: { c: 0 }, off: (base.c + off) | 0, t } : { k: 'mem', base, off, t };
    /** x+3 used as an index: keep the 3 for the address offset. */
    const splitConst = (o: Op): [Op, number] => {
      if (isC(o) || cur < 0) return [o, 0];
      const last = b().ins[b().ins.length - 1];
      if (last?.k === 'bin' && last.op === 'add' && last.d === o && isC(last.b)) return [last.a, last.b.c];
      return [o, 0];
    };

    const read = (p: Place): Val => {
      if (p.t.k === 'arr') {
        // an array is the address of its first element
        if (p.k !== 'mem') throw new Error('array in register');
        return { o: bin('add', p.base, { c: p.off }), t: ptr(p.t.of) };
      }
      if (p.k === 'reg') return { o: p.v, t: p.t };
      const d = v();
      emit({ k: 'load', w: widthOf(p.t), d, base: p.base, off: p.off });
      return { o: d, t: p.t };
    };
    const narrow = (o: Op, t: Type): Op => {
      if (t.k === 'char') return bin('and', o, { c: 255 });
      if (t.k === 'short') return bin('sra', bin('sll', o, { c: 16 }), { c: 16 });
      return o;
    };
    const write = (p: Place, val: Val, e: Pos) => {
      if (p.t.k === 'arr') throw new CompileError('a whole array cannot be assigned at once', e);
      if (val.t.k === 'void') throw new CompileError('this function does not return a value', e);
      if (p.k === 'reg') emit({ k: 'mv', d: p.v, a: val.t.k === p.t.k ? val.o : narrow(val.o, p.t) });
      else emit({ k: 'store', w: widthOf(p.t), a: val.o, base: p.base, off: p.off });
    };

    const arith = (op: string, a: Val, c: Val, e: Pos): Val => {
      if (a.t.k === 'void' || c.t.k === 'void') throw new CompileError('this function does not return a value', e);
      if (op === ',') return c;
      if (['==', '!=', '<', '>', '<=', '>='].includes(op)) {
        if (isC(a.o) && isC(c.o)) return { o: { c: fold(op, a.o.c, c.o.c, e) }, t: INT };
        const u = isPtr(a.t) || isPtr(c.t) ? 'sltu' : 'slt';
        const flip = (x: Op) => bin('xor', x, { c: 1 });
        switch (op) {
          case '==':
            return { o: bin('sltu', bin('xor', a.o, c.o), { c: 1 }), t: INT };
          case '!=':
            return { o: bin('sltu', { c: 0 }, bin('xor', a.o, c.o)), t: INT };
          case '<':
            return { o: bin(u, a.o, c.o), t: INT };
          case '>':
            return { o: bin(u, c.o, a.o), t: INT };
          case '>=':
            return { o: flip(bin(u, a.o, c.o)), t: INT };
          default:
            return { o: flip(bin(u, c.o, a.o)), t: INT };
        }
      }
      if (isPtr(a.t) && isPtr(c.t) && op === '-')
        return { o: bin('sra', bin('sub', a.o, c.o), { c: Math.log2(sizeOf(a.t.to)) | 0 }), t: INT };
      if (isPtr(a.t) && (op === '+' || op === '-'))
        return { o: bin(op === '+' ? 'add' : 'sub', a.o, bin('mul', c.o, { c: sizeOf(a.t.to) })), t: a.t };
      if (isPtr(c.t) && op === '+') return arith(op, c, a, e);
      const simple: Record<string, BinOp> = {
        '+': 'add',
        '-': 'sub',
        '*': 'mul',
        '&': 'and',
        '|': 'or',
        '^': 'xor',
        '<<': 'sll',
        '>>': 'sra',
      };
      if (simple[op]) return { o: bin(simple[op], a.o, c.o), t: INT };
      if (isC(a.o) && isC(c.o)) return { o: { c: fold(op, a.o.c, c.o.c, e) }, t: INT };
      if (isC(c.o)) {
        const n = c.o.c;
        if (n === 0) throw new CompileError('division by zero', e);
        if (n > 0 && (n & (n - 1)) === 0) {
          // powers of two do not need long division
          const s = 31 - Math.clz32(n);
          const bias = s ? bin('srl', bin('sra', a.o, { c: 31 }), { c: 32 - s }) : { c: 0 };
          const q = bin('add', a.o, bias);
          return { o: op === '/' ? bin('sra', q, { c: s }) : bin('sub', bin('and', q, { c: n - 1 }), bias), t: INT };
        }
      }
      return invoke(op === '/' ? '__div' : '__mod', [a, c], e);
    };

    const invoke = (name: string, args: Val[], e: Pos): Val => {
      if (name === '__srl') return { o: bin('srl', args[0].o, args[1].o), t: INT };
      const f = fnByName.get(name);
      if (!f) throw new CompileError(`there is no function called "${name}"`, e);
      if (args.length !== f.params.length)
        throw new CompileError(`${name}() takes ${f.params.length} value${f.params.length === 1 ? '' : 's'}, not ${args.length}`, e);
      args.forEach((a) => {
        if (a.t.k === 'void') throw new CompileError('this function does not return a value', e);
      });
      if (inlineable(name)) return inline(f, args);
      calls.add(name);
      const d = f.ret.k === 'void' ? -1 : v();
      emit({ k: 'call', f: name, args: args.map((a, i) => (a.t.k === f.params[i].t.k ? a.o : narrow(a.o, f.params[i].t))), d });
      return { o: d < 0 ? { c: 0 } : d, t: f.ret };
    };
    const inline = (f: Fn, args: Val[]): Val => {
      const saved = cx,
        savedLine = line,
        savedLib = lib,
        ret = v(),
        exit = block();
      const inner = newCtx(f);
      f.params.forEach((pr, i) => {
        const o = args[i].t.k === pr.t.k ? args[i].o : narrow(args[i].o, pr.t);
        if (inner.addressed.has(pr.name)) {
          const slot = ir.slots.push(4) - 1,
            d = v();
          emit({ k: 'frame', d, slot });
          emit({ k: 'store', w: widthOf(pr.t), a: o, base: d, off: 0 });
          inner.scopes[0].set(pr.name, { k: 'mem', base: d, off: 0, t: pr.t });
        } else {
          const r = v(pr.name);
          emit({ k: 'mv', d: r, a: o });
          inner.scopes[0].set(pr.name, { k: 'reg', v: r, t: pr.t });
        }
      });
      inner.ret = { v: ret, to: exit };
      cx = inner;
      if (f.lib) lib = true;
      stmt(f.body);
      go(exit);
      cx = saved;
      line = savedLine;
      lib = savedLib;
      cur = exit;
      return { o: f.ret.k === 'void' ? { c: 0 } : ret, t: f.ret };
    };

    const value = (e: Ex): Val =>
      at(e, () => {
        switch (e.k) {
          case 'num':
            return { o: { c: e.v }, t: INT };
          case 'str':
            return { o: { c: addString(e.v) }, t: ptr(CHAR) };
          case 'sizeof':
            return { o: { c: sizeOf(e.t) }, t: INT };
          case 'id':
          case 'index':
            return read(place(e));
          case 'cast': {
            const x = value(e.e);
            return { o: x.t.k === e.t.k ? x.o : narrow(x.o, e.t), t: e.t.k === 'char' || e.t.k === 'short' ? INT : e.t };
          }
          case 'un':
            if (e.op === '*') return read(place(e));
            if (e.op === '&') {
              const p = place(e.e);
              if (p.k !== 'mem') throw new CompileError('this has no address', e);
              return { o: bin('add', p.base, { c: p.off }), t: ptr(p.t.k === 'arr' ? p.t.of : p.t) };
            }
            if (e.op === '!') return arith('==', value(e.e), { o: { c: 0 }, t: INT }, e);
            if (e.op === '-') return { o: bin('sub', { c: 0 }, value(e.e).o), t: INT };
            return { o: bin('xor', value(e.e).o, { c: -1 }), t: INT };
          case 'bin': {
            const a = pin(value(e.a), e.b),
              c = value(e.b);
            return arith(e.op, a, c, e);
          }
          case 'and':
          case 'or':
          case 'cond': {
            const d = v(),
              yes = block(),
              no = block(),
              out = block();
            cond(e.k === 'cond' ? e.c : e, yes, no);
            cur = yes;
            const a = e.k === 'cond' ? value(e.a) : { o: { c: 1 }, t: INT };
            emit({ k: 'mv', d, a: a.o });
            go(out);
            cur = no;
            const c = e.k === 'cond' ? value(e.b) : { o: { c: 0 }, t: INT };
            emit({ k: 'mv', d, a: c.o });
            go(out);
            cur = out;
            return { o: d, t: a.t };
          }
          case 'assign': {
            const p = place(e.to);
            let val = value(e.e);
            if (e.op) val = arith(e.op, read(p), val, e);
            write(p, val, e);
            return { o: p.k === 'reg' ? p.v : narrow(val.o, p.t), t: p.t };
          }
          case 'inc': {
            const p = place(e.e),
              old = read(p),
              step = arith('+', old, { o: { c: e.by }, t: INT }, e);
            if (e.post && p.k === 'reg') {
              const keep = v();
              emit({ k: 'mv', d: keep, a: old.o });
              write(p, step, e);
              return { o: keep, t: old.t };
            }
            write(p, step, e);
            return e.post ? old : { o: p.k === 'reg' ? p.v : narrow(step.o, p.t), t: old.t };
          }
          case 'call': {
            if (e.name === 'halt') {
              live();
              end({ k: 'halt' });
              return { o: { c: 0 }, t: { k: 'void' } };
            }
            const args: Val[] = [];
            e.args.forEach((x, i) => args.push(pin(value(x), ...e.args.slice(i + 1))));
            return invoke(e.name, args, e);
          }
        }
      });
    /** `i + i++`: if later operands change a variable we just read, take a copy first. */
    const pin = (x: Val, ...rest: Ex[]): Val => {
      if (isC(x.o) || !ir.names.has(x.o)) return x;
      let changes = false;
      for (const r of rest)
        walkEx(r, (e) => {
          if (e.k === 'assign' || e.k === 'inc' || (e.k === 'call' && inlineable(e.name))) changes = true;
        });
      if (!changes) return x;
      const d = v();
      emit({ k: 'mv', d, a: x.o });
      return { o: d, t: x.t };
    };

    const cond = (e: Ex, yes: number, no: number): void =>
      at(e, () => {
        if (e.k === 'and') {
          const mid = block();
          cond(e.a, mid, no);
          cur = mid;
          return cond(e.b, yes, no);
        }
        if (e.k === 'or') {
          const mid = block();
          cond(e.a, yes, mid);
          cur = mid;
          return cond(e.b, yes, no);
        }
        if (e.k === 'un' && e.op === '!') return cond(e.e, no, yes);
        if (e.k === 'bin' && ['==', '!=', '<', '>', '<=', '>='].includes(e.op)) {
          const a = pin(value(e.a), e.b),
            c = value(e.b);
          if (isC(a.o) && isC(c.o)) return go(fold(e.op, a.o.c, c.o.c, e) ? yes : no);
          const u = isPtr(a.t) || isPtr(c.t) ? 'u' : '';
          const [cc, x, y] = (
            {
              '==': ['eq', a, c],
              '!=': ['ne', a, c],
              '<': [`lt${u}`, a, c],
              '>=': [`ge${u}`, a, c],
              '>': [`lt${u}`, c, a],
              '<=': [`ge${u}`, c, a],
            } as Record<string, [Cc, Val, Val]>
          )[e.op];
          live();
          return end({ k: 'br', cc, a: x.o, b: y.o, t: yes, f: no });
        }
        const x = value(e);
        if (x.t.k === 'void') throw new CompileError('this function does not return a value', e);
        if (isC(x.o)) return go(x.o.c ? yes : no);
        live();
        end({ k: 'br', cc: 'ne', a: x.o, b: { c: 0 }, t: yes, f: no });
      });

    const stmt = (s: St): void => {
      line = s.line;
      switch (s.k) {
        case 'expr':
          value(s.e);
          return;
        case 'block':
          cx.scopes.push(new Map());
          s.body.forEach(stmt);
          cx.scopes.pop();
          return;
        case 'decl': {
          const scope = cx.scopes[cx.scopes.length - 1];
          if (scope.has(s.name)) throw new CompileError(`"${s.name}" is already declared here`, s);
          if (s.t.k === 'void') throw new CompileError('a variable cannot be void', s);
          if (s.t.k === 'arr' || cx.addressed.has(s.name)) {
            const slot = ir.slots.push((sizeOf(s.t) + 3) & ~3) - 1,
              d = v();
            ir.slotNames.set(slot, s.name);
            emit({ k: 'frame', d, slot });
            scope.set(s.name, { k: 'mem', base: d, off: 0, t: s.t });
            if (s.t.k === 'arr') {
              if (s.init) throw new CompileError('an array starts with a list of values in braces', s);
              const el = elem(s.t),
                n = sizeOf(el),
                list = s.list;
              if (!list) return;
              // Clear it first, a word at a time, unless every element is about to be written anyway.
              const zero = (x: Ex) => x.k === 'num' && x.v === 0,
                bytes = sizeOf(s.t),
                clear = list.length * n < bytes || list.some(zero);
              if (clear) for (let o = 0; o < bytes; o += 4) emit({ k: 'store', w: 'w', a: { c: 0 }, base: d, off: o });
              list.forEach((x, i) => {
                if (!clear || !zero(x)) emit({ k: 'store', w: widthOf(el), a: value(x).o, base: d, off: i * n });
              });
              return;
            }
          } else scope.set(s.name, { k: 'reg', v: v(s.name), t: s.t });
          write(scope.get(s.name)!, s.init ? value(s.init) : { o: { c: 0 }, t: s.t }, s);
          return;
        }
        case 'if': {
          const yes = block(),
            out = block(),
            no = s.b ? block() : out;
          cond(s.c, yes, no);
          cur = yes;
          stmt(s.a);
          go(out);
          if (s.b) {
            cur = no;
            stmt(s.b);
            go(out);
          }
          cur = out;
          return;
        }
        case 'while':
        case 'for':
        case 'do': {
          cx.scopes.push(new Map());
          if (s.k === 'for') s.init.forEach(stmt);
          const out = block();
          depth++;
          const body = block(),
            next = block();
          // Test once on the way in and again at the bottom: one jump per trip instead of two.
          const c = s.c;
          if (s.k === 'do' || !c) go(body);
          else cond(c, body, out);
          cx.brk.push(out);
          cx.cont.push(next);
          cur = body;
          stmt(s.body);
          go(next);
          cx.brk.pop();
          cx.cont.pop();
          cur = next;
          line = s.line;
          if (s.k === 'for' && s.step) value(s.step);
          if (c) cond(c, body, out);
          else go(body);
          depth--;
          cur = out;
          cx.scopes.pop();
          return;
        }
        case 'switch': {
          const x = value(s.e),
            t = v(),
            out = block();
          emit({ k: 'mv', d: t, a: x.o });
          const bodies = s.cases.map(() => block());
          s.cases.forEach((c, i) => {
            if (!c.v) return;
            const next = block(),
              k = value(c.v);
            live();
            end({ k: 'br', cc: 'eq', a: t, b: k.o, t: bodies[i], f: next });
            cur = next;
          });
          const def = s.cases.findIndex((c) => !c.v);
          go(def < 0 ? out : bodies[def]);
          cx.brk.push(out);
          cx.scopes.push(new Map());
          s.cases.forEach((c, i) => {
            cur = bodies[i];
            c.body.forEach(stmt);
            go(bodies[i + 1] ?? out);
          });
          cx.scopes.pop();
          cx.brk.pop();
          cur = out;
          return;
        }
        case 'return': {
          const want = cx.fn.ret.k !== 'void';
          if (want !== !!s.e)
            throw new CompileError(
              want ? `${cx.fn.name}() has to return a value` : `${cx.fn.name}() is void, so it cannot return a value`,
              s,
            );
          const x = s.e ? value(s.e) : undefined,
            o = x && (x.t.k === cx.fn.ret.k ? x.o : narrow(x.o, cx.fn.ret));
          if (cx.ret) {
            if (o !== undefined) emit({ k: 'mv', d: cx.ret.v, a: o });
            go(cx.ret.to);
            if (cur < 0) return;
          }
          live();
          end(cx.fn.name === 'main' ? { k: 'halt' } : { k: 'ret', a: o });
          return;
        }
        case 'break':
        case 'continue': {
          const to = (s.k === 'break' ? cx.brk : cx.cont).at(-1);
          if (to === undefined) throw new CompileError(`"${s.k}" only works inside a loop`, s);
          live();
          go(to);
          return;
        }
      }
    };

    cur = block();
    for (const pr of root.params) {
      const r = v(pr.name);
      ir.params.push(r);
      if (cx.addressed.has(pr.name)) {
        const slot = ir.slots.push(4) - 1,
          d = v();
        ir.slotNames.set(slot, pr.name);
        emit({ k: 'frame', d, slot });
        emit({ k: 'store', w: widthOf(pr.t), a: r, base: d, off: 0 });
        cx.scopes[0].set(pr.name, { k: 'mem', base: d, off: 0, t: pr.t });
      } else cx.scopes[0].set(pr.name, { k: 'reg', v: r, t: pr.t });
    }
    if (root.name === 'main' && RAM_END > bss) {
      // Real memory wakes up full of noise. Clear the arrays the program expects to be empty.
      const p = v(),
        loop = block(),
        out = block();
      emit({ k: 'mv', d: p, a: { c: bss } });
      go(loop);
      ir.blocks[loop].depth = 1;
      cur = loop;
      emit({ k: 'store', w: 'w', a: { c: 0 }, base: p, off: 0 });
      emit({ k: 'bin', op: 'add', d: p, a: p, b: { c: 4 } });
      end({ k: 'br', cc: 'ne', a: p, b: { c: RAM_END }, t: loop, f: out });
      cur = out;
    }
    stmt(root.body);
    if (cur >= 0) {
      line = root.endLine;
      end(root.name === 'main' ? { k: 'halt' } : { k: 'ret' });
    }
    return ir;
  }
}

export function compute(op: BinOp, a: number, b: number): number {
  switch (op) {
    case 'add':
      return (a + b) | 0;
    case 'sub':
      return (a - b) | 0;
    case 'mul':
      return Math.imul(a, b);
    case 'and':
      return a & b;
    case 'or':
      return a | b;
    case 'xor':
      return a ^ b;
    case 'sll':
      return a << b;
    case 'srl':
      return (a >>> b) | 0;
    case 'sra':
      return a >> b;
    case 'slt':
      return +(a < b);
    case 'sltu':
      return +(a >>> 0 < b >>> 0);
  }
}

function walkEx(e: Ex, f: (e: Ex) => void): void {
  f(e);
  switch (e.k) {
    case 'un':
    case 'inc':
    case 'cast':
      walkEx(e.e, f);
      return;
    case 'bin':
    case 'and':
    case 'or':
      walkEx(e.a, f);
      walkEx(e.b, f);
      return;
    case 'cond':
      walkEx(e.c, f);
      walkEx(e.a, f);
      walkEx(e.b, f);
      return;
    case 'assign':
      walkEx(e.to, f);
      walkEx(e.e, f);
      return;
    case 'call':
      e.args.forEach((a) => walkEx(a, f));
      return;
    case 'index':
      walkEx(e.a, f);
      walkEx(e.i, f);
      return;
  }
}
function walk(s: St, f: (e: Ex) => void): void {
  switch (s.k) {
    case 'expr':
      walkEx(s.e, f);
      return;
    case 'decl':
      if (s.init) walkEx(s.init, f);
      s.list?.forEach((e) => walkEx(e, f));
      return;
    case 'if':
      walkEx(s.c, f);
      walk(s.a, f);
      if (s.b) walk(s.b, f);
      return;
    case 'while':
    case 'do':
      walkEx(s.c, f);
      walk(s.body, f);
      return;
    case 'for':
      s.init.forEach((x) => walk(x, f));
      if (s.c) walkEx(s.c, f);
      if (s.step) walkEx(s.step, f);
      walk(s.body, f);
      return;
    case 'switch':
      walkEx(s.e, f);
      s.cases.forEach((c) => {
        if (c.v) walkEx(c.v, f);
        c.body.forEach((x) => walk(x, f));
      });
      return;
    case 'return':
      if (s.e) walkEx(s.e, f);
      return;
    case 'block':
      s.body.forEach((x) => walk(x, f));
      return;
  }
}
export { SHORT };
