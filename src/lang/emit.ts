import { type Pos, CompileError } from './ast.ts';
import { type Allocated, KEPT } from './alloc.ts';
import { type BinOp, type Cc, type Op, isC } from './ir.ts';

/** Real machine code: RV32E encodings, plus where each instruction came from. */
export interface Line {
  line: number;
  lib: boolean;
  fn: string;
}

const I = (imm: number, rs1: number, f3: number, rd: number, op: number) =>
  (((imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;
const R = (f7: number, rs2: number, rs1: number, f3: number, rd: number) =>
  ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | 0x33) >>> 0;
const S = (imm: number, rs2: number, rs1: number, f3: number) =>
  ((((imm >> 5) & 0x7f) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((imm & 31) << 7) | 0x23) >>> 0;
const B = (imm: number, rs2: number, rs1: number, f3: number) =>
  ((((imm >> 12) & 1) << 31) |
    (((imm >> 5) & 63) << 25) |
    (rs2 << 20) |
    (rs1 << 15) |
    (f3 << 12) |
    (((imm >> 1) & 15) << 8) |
    (((imm >> 11) & 1) << 7) |
    0x63) >>>
  0;
const J = (imm: number, rd: number) =>
  ((((imm >> 20) & 1) << 31) |
    (((imm >> 1) & 0x3ff) << 21) |
    (((imm >> 11) & 1) << 20) |
    (((imm >> 12) & 0xff) << 12) |
    (rd << 7) |
    0x6f) >>>
  0;
const U = (imm: number, rd: number) => ((imm & 0xfffff000) | (rd << 7) | 0x37) >>> 0;

const RF3: Record<BinOp, [f3: number, f7: number]> = {
  add: [0, 0],
  sub: [0, 32],
  sll: [1, 0],
  slt: [2, 0],
  sltu: [3, 0],
  xor: [4, 0],
  srl: [5, 0],
  sra: [5, 32],
  or: [6, 0],
  and: [7, 0],
  mul: [0, 1],
};
const BF3: Record<Cc, number> = { eq: 0, ne: 1, lt: 4, ge: 5, ltu: 6, geu: 7 };
const NOTCC: Record<Cc, Cc> = { eq: 'ne', ne: 'eq', lt: 'ge', ge: 'lt', ltu: 'geu', geu: 'ltu' };
const EBREAK = 0x00100073;

type Fix = { at: number; label: string; kind: 'b' | 'j' };

export function emitProgram(
  fns: Allocated[],
  data: Uint8Array,
  stackTop: number,
): { words: Uint32Array; lines: Line[]; codeStart: number; fnStart: Map<string, number>; stack: number } {
  const code: number[] = [],
    lines: Line[] = [],
    labels = new Map<string, number>(),
    fixes: Fix[] = [],
    base = data.length >> 2;
  let fn = '',
    line = 0,
    lib = false;
  const put = (w: number) => {
    code.push(w);
    lines.push({ line, lib, fn });
  };
  const li = (rd: number, c: number) => {
    if (c >= -2048 && c <= 2047) return put(I(c, 0, 0, rd, 0x13));
    const lo = (c << 20) >> 20;
    put(U((c - lo) | 0, rd));
    if (lo) put(I(lo, rd, 0, rd, 0x13));
  };
  const far = new Set<string>(); // branches that turned out to be too long
  const depth = new Map<string, number>();

  const build = () => {
    code.length = lines.length = fixes.length = 0;
    labels.clear();
    const usesStack = fns.some((f) => f.ir.name !== 'main' || f.ir.slots.length);
    for (const { ir, reg } of fns) {
      fn = ir.name;
      labels.set(fn, code.length);
      const main = fn === 'main';
      const calls = ir.blocks.some((b) => b.ins.some((i) => i.k === 'call'));
      const kept = main
        ? []
        : KEPT.filter((r) => ir.blocks.some((b) => b.ins.some((i) => 'd' in i && i.d >= 0 && reg[i.d] === r)) && isRecursive(ir.name));
      const slotAt: number[] = [];
      let size = 0;
      for (const s of ir.slots) {
        slotAt.push(size);
        size += s;
      }
      const saveAt = size;
      size += 4 * kept.length + (calls && !main ? 4 : 0);
      size = (size + 3) & ~3;
      depth.set(fn, size);
      const r = (o: Op) => {
        if (!isC(o)) return reg[o];
        if (o.c === 0) return 0;
        throw new Error(`constant ${o.c} left in ${fn}`);
      };
      const base_ = (b: Op, off: number): [number, number] => (isC(b) && b.c < 0 ? [2, slotAt[-1 - b.c] + off] : [r(b), off]);
      line = ir.blocks[0].ins[0]?.line ?? ir.blocks[0].term.line;
      lib = ir.blocks[0].term.lib;
      if (main && usesStack) li(2, stackTop);
      if (size) put(I(-size, 2, 0, 2, 0x13));
      kept.forEach((k, i) => put(S(saveAt + 4 * i, k, 2, 2)));
      if (calls && !main) put(S(size - 4, 1, 2, 2));

      ir.blocks.forEach((b, bi) => {
        labels.set(`${fn}.${bi}`, code.length);
        for (const i of b.ins) {
          line = i.line;
          lib = i.lib;
          switch (i.k) {
            case 'mv':
              if (isC(i.a)) li(reg[i.d], i.a.c);
              else if (reg[i.a] !== reg[i.d]) put(I(0, reg[i.a], 0, reg[i.d], 0x13));
              break;
            case 'bin': {
              const [f3, f7] = RF3[i.op];
              if (isC(i.b) && i.b.c !== 0)
                put(
                  I(
                    i.op === 'sra' ? (i.b.c & 31) | 0x400 : i.op === 'sll' || i.op === 'srl' ? i.b.c & 31 : i.b.c,
                    r(i.a),
                    f3,
                    reg[i.d],
                    0x13,
                  ),
                );
              else put(R(f7, r(i.b), r(i.a), f3, reg[i.d]));
              break;
            }
            case 'load': {
              const [b_, o] = base_(i.base, i.off);
              put(I(o, b_, { b: 0, h: 1, w: 2, bu: 4, hu: 5 }[i.w], reg[i.d], 0x03));
              break;
            }
            case 'store': {
              const [b_, o] = base_(i.base, i.off);
              put(S(o, r(i.a), b_, { b: 0, bu: 0, h: 1, hu: 1, w: 2 }[i.w]));
              break;
            }
            case 'frame':
              put(I(slotAt[i.slot], 2, 0, reg[i.d], 0x13));
              break;
            case 'call':
              fixes.push({ at: code.length, label: i.f, kind: 'j' });
              put(J(0, 1));
              break;
          }
        }
        const t = b.term;
        line = t.line || line;
        lib = t.lib;
        const jump = (to: number) => {
          if (to !== bi + 1) {
            fixes.push({ at: code.length, label: `${fn}.${to}`, kind: 'j' });
            put(J(0, 0));
          }
        };
        const branch = (cc: Cc, to: number) => {
          if (t.k !== 'br') return;
          const a = r(t.a),
            c = r(t.b),
            id = `${fn}.${bi}`;
          if (far.has(id)) {
            put(B(8, c, a, BF3[NOTCC[cc]]));
            fixes.push({ at: code.length, label: `${fn}.${to}`, kind: 'j' });
            put(J(0, 0));
          } else {
            fixes.push({ at: code.length, label: `${fn}.${to}`, kind: 'b' });
            put(B(0, c, a, BF3[cc]));
          }
        };
        if (t.k === 'jmp') jump(t.to);
        else if (t.k === 'br') {
          if (t.t === bi + 1) branch(NOTCC[t.cc], t.f);
          else {
            branch(t.cc, t.t);
            jump(t.f);
          }
        } else if (t.k === 'halt') put(EBREAK);
        else {
          kept.forEach((k, i) => put(I(saveAt + 4 * i, 2, 2, k, 0x03)));
          if (calls) put(I(size - 4, 2, 2, 1, 0x03));
          if (size) put(I(size, 2, 0, 2, 0x13));
          put(I(0, 1, 0, 0, 0x67));
        }
      });
    }
  };
  const isRecursive = (f: string) => {
    const seen = new Set<string>(),
      todo = [f];
    const g = new Map(fns.map((x) => [x.ir.name, x.ir.blocks.flatMap((b) => b.ins.flatMap((i) => (i.k === 'call' ? [i.f] : [])))]));
    while (todo.length)
      for (const c of g.get(todo.pop()!) ?? []) {
        if (c === f) return true;
        if (!seen.has(c)) {
          seen.add(c);
          todo.push(c);
        }
      }
    return false;
  };

  for (let again = true; again;) {
    again = false;
    build();
    for (const x of fixes) {
      const off = (labels.get(x.label)! - x.at) * 4;
      if (x.kind === 'b' && (off < -4096 || off > 4094)) {
        for (const [k, v] of labels)
          if (v <= x.at && k.includes('.')) {
            const nx = [...labels].filter(([kk, vv]) => kk.includes('.') && vv > v).reduce((m, [, vv]) => Math.min(m, vv), Infinity);
            if (x.at < nx && !far.has(k)) {
              far.add(k);
              again = true;
            }
          }
      }
    }
  }
  for (const x of fixes) {
    const off = (labels.get(x.label)! - x.at) * 4,
      w = code[x.at];
    code[x.at] = x.kind === 'b' ? (w | B(off, 0, 0, 0)) >>> 0 : (w | J(off, 0)) >>> 0;
  }
  // How deep can the stack get?
  const callsOf = new Map(
    fns.map((f) => [f.ir.name, new Set(f.ir.blocks.flatMap((b) => b.ins.flatMap((i) => (i.k === 'call' ? [i.f] : []))))]),
  );
  const deep = (f: string, seen: string[]): number =>
    seen.includes(f) ? 256 : depth.get(f)! + Math.max(0, ...[...callsOf.get(f)!].map((c) => deep(c, [...seen, f])));
  const stack = deep('main', []),
    words = new Uint32Array(base + code.length);
  words.set(new Uint32Array(data.buffer.slice(0, data.length)));
  words.set(code, base);
  words[0] = J((base + labels.get('main')!) * 4, 0);
  const end = words.length * 4,
    at: Pos = { line: 1, col: 1 };
  if (end + stack > stackTop)
    throw new CompileError(`too big: this needs ${end + stack + (0x2000 - stackTop)} bytes and the chip has 8192`, at);
  return {
    words,
    lines: [...Array<Line>(base).fill({ line: 0, lib: false, fn: '' }), ...lines],
    codeStart: base * 4,
    fnStart: new Map([...labels].filter(([k]) => !k.includes('.')).map(([k, v]) => [k, (v + base) * 4])),
    stack,
  };
}
