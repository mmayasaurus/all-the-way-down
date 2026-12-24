import { type Allocated, type Convention, POOL, allocate } from './alloc.ts';
import { CompileError } from './ast.ts';
import { type Line, emitProgram } from './emit.ts';
import { type Symbol_, lower } from './lower.ts';
import { optimize } from './opt.ts';
import { parse } from './parse.ts';
import { LIBRARY } from './library.ts';

export { CompileError, type Line, type Symbol_ };

export interface Compiled {
  /** the memory image: word 0 jumps to main */
  words: Uint32Array;
  bytes: Uint8Array;
  /** one entry per word */
  lines: Line[];
  codeStart: number;
  fnStart: Map<string, number>;
  symbols: Symbol_[];
  /** which register or stack slot holds each named variable, per function */
  vars: { fn: string; name: string; reg: number }[];
  used: { code: number; data: number; zeroed: number; stack: number };
}

export function compile(source: string, library = LIBRARY): Compiled {
  const lib = parse(library, true),
    user = parse(source, false, lib.consts);
  const names = new Set(user.globals.map((g) => g.name));
  const low = lower({ globals: [...lib.globals.filter((g) => !names.has(g.name)), ...user.globals], fns: [...lib.fns, ...user.fns] });
  for (const f of low.fns) optimize(f);

  // Callees first, so that callers know what each call disturbs.
  const byName = new Map(low.fns.map((f) => [f.name, f])),
    done = new Map<string, Allocated>(),
    open = new Set<string>();
  const reaches = (from: string, to: string) => {
    const seen = new Set<string>(),
      todo = [...low.calls.get(from)!];
    while (todo.length) {
      const f = todo.pop()!;
      if (f === to) return true;
      if (!seen.has(f)) {
        seen.add(f);
        todo.push(...low.calls.get(f)!);
      }
    }
    return false;
  };
  const convention = (f: string): Convention =>
    done.get(f)?.convention ?? {
      params: byName.get(f)!.params.map((_, i) => POOL[i]),
      clobbers: new Set(POOL.filter((r) => ![3, 4, 8, 9].includes(r))),
      returns: true,
    };
  const visit = (f: string) => {
    if (done.has(f) || open.has(f)) return;
    open.add(f);
    for (const c of low.calls.get(f)!) visit(c);
    const ir = byName.get(f)!,
      rec = reaches(f, f);
    if (ir.params.length > (rec ? 9 : 10)) throw new CompileError(`${f}() has too many parameters`, { line: 1, col: 1 });
    done.set(f, allocate(ir, convention, rec, f === 'main'));
  };
  visit('main');
  const fns = [done.get('main')!, ...[...done.values()].filter((f) => f.ir.name !== 'main')];
  const out = emitProgram(fns, low.data, low.bss);
  const vars = fns.flatMap((f) => [...f.ir.names].map(([v, name]) => ({ fn: f.ir.name, name, reg: f.reg[v] })).filter((x) => x.reg));
  return {
    ...out,
    bytes: new Uint8Array(out.words.buffer),
    symbols: low.symbols,
    vars,
    used: { code: out.words.length * 4 - out.codeStart, data: out.codeStart, zeroed: 0x2000 - low.bss, stack: out.stack },
  };
}
