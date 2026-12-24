/** The smallest WebAssembly assembler that does the job: straight-line integer code over locals. */

export const OP = {
  if: 0x04,
  else: 0x05,
  end: 0x0b,
  call: 0x10,
  localGet: 0x20,
  localSet: 0x21,
  localTee: 0x22,
  i32load: 0x28,
  i32load8u: 0x2d,
  i32store: 0x36,
  i32store8: 0x3a,
  i32const: 0x41,
  i32eqz: 0x45,
  i32add: 0x6a,
  i32sub: 0x6b,
  i32and: 0x71,
  i32or: 0x72,
  i32xor: 0x73,
  i32shl: 0x74,
  i32shru: 0x76,
} as const;

export class Code {
  readonly bytes: number[] = [];
  op(...b: number[]) {
    for (const x of b) this.bytes.push(x);
    return this;
  }
  u(n: number) {
    // unsigned LEB128
    do {
      let b = n & 0x7f;
      n >>>= 7;
      if (n) b |= 0x80;
      this.bytes.push(b);
    } while (n);
    return this;
  }
  s(n: number) {
    // signed LEB128
    for (;;) {
      const b = n & 0x7f;
      n >>= 7;
      if ((n === 0 && !(b & 0x40)) || (n === -1 && b & 0x40)) {
        this.bytes.push(b);
        return this;
      }
      this.bytes.push(b | 0x80);
    }
  }
  const(n: number) {
    return this.op(OP.i32const).s(n | 0);
  }
  get(l: number) {
    return this.op(OP.localGet).u(l);
  }
  set(l: number) {
    return this.op(OP.localSet).u(l);
  }
  /** address operand must already be on the stack */
  load(offset: number) {
    return this.op(OP.i32load, 2).u(offset);
  }
  load8(offset: number) {
    return this.op(OP.i32load8u, 0).u(offset);
  }
  store(offset: number) {
    return this.op(OP.i32store, 2).u(offset);
  }
  store8(offset: number) {
    return this.op(OP.i32store8, 0).u(offset);
  }
}

export interface Func {
  name: string;
  locals: number;
  code: Code;
  returns: boolean;
}

/** Assemble functions of type () -> () or () -> i32 that share one imported memory, env.m. */
export function assemble(funcs: Func[]): Uint8Array<ArrayBuffer> {
  const out: number[] = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
  const section = (id: number, body: Code) => {
    out.push(id);
    const l = new Code().u(body.bytes.length);
    push(out, l.bytes);
    push(out, body.bytes);
  };
  const str = (c: Code, s: string) => {
    c.u(s.length);
    for (const ch of s) c.op(ch.charCodeAt(0));
    return c;
  };

  section(1, new Code().u(2).op(0x60, 0, 0, 0x60, 0, 1, 0x7f));
  section(2, str(str(new Code().u(1), 'env'), 'm').op(2, 0, 1));
  const fs = new Code().u(funcs.length);
  for (const f of funcs) fs.u(f.returns ? 1 : 0);
  section(3, fs);
  const ex = new Code().u(funcs.length);
  funcs.forEach((f, i) => str(ex, f.name).op(0).u(i));
  section(7, ex);
  const code = new Code().u(funcs.length);
  for (const f of funcs) {
    const body = new Code();
    if (f.locals) body.u(1).u(f.locals).op(0x7f);
    else body.u(0);
    push(body.bytes, f.code.bytes);
    body.op(OP.end);
    code.u(body.bytes.length);
    push(code.bytes, body.bytes);
  }
  section(10, code);
  return new Uint8Array(out);
}

function push(to: number[], from: number[]) {
  for (let i = 0; i < from.length; i++) to.push(from[i]);
}
