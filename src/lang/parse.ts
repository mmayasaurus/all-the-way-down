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
  VOID,
  ptr,
} from './ast.ts';

interface Tok extends Pos {
  k: 'num' | 'str' | 'id' | 'op' | 'eof';
  v: string;
  n: number;
}

const whole = 'numbers are whole, from \u22122147483648 to 2147483647';
/** Words of C that this small one does without, and what to do instead. */
const MISSING: Record<string, string | undefined> = Object.assign(Object.create(null) as Record<string, string>, {
  unsigned: 'int will do',
  signed: 'int will do',
  long: 'int will do',
  float: whole,
  double: whole,
  struct: 'use an array for each part',
  union: 'use an array',
  enum: 'write const int LEFT = 0, RIGHT = 1;',
  typedef: 'write the type itself',
  static: 'put it outside the function',
  goto: 'use while and break',
});
const OPS = [
  '<<=',
  '>>=',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '<<',
  '>>',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '+',
  '-',
  '*',
  '/',
  '%',
  '&',
  '|',
  '^',
  '~',
  '!',
  '<',
  '>',
  '=',
  '?',
  ':',
  ';',
  ',',
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
];
const ESC: Record<string, string> = { n: '\n', t: '\t', '0': '\0', '\\': '\\', "'": "'", '"': '"' };

function lex(src: string, line0: number): Tok[] {
  const toks: Tok[] = [];
  let i = 0,
    line = line0,
    start = 0;
  const at = (): Pos => ({ line, col: i - start + 1 });
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') {
      i++;
      line++;
      start = i;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (src.startsWith('/*', i)) {
      const p = at();
      i += 2;
      while (!src.startsWith('*/', i)) {
        if (i >= src.length) throw new CompileError('this comment never ends', p);
        if (src[i] === '\n') {
          line++;
          start = i + 1;
        }
        i++;
      }
      i += 2;
      continue;
    }
    const pos = at();
    if (/[0-9]/.test(c)) {
      const m = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|[0-9][0-9_]*)/.exec(src.slice(i, i + 48))!;
      if (/[A-Za-z0-9.]/.test(src[i + m[0].length] ?? ' '))
        throw new CompileError('that is not a number I understand (whole numbers only)', pos);
      toks.push({ ...pos, k: 'num', v: m[0], n: Number(m[0].replace(/_/g, '')) | 0 });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^\w+/.exec(src.slice(i, i + 200))!,
        without = MISSING[m[0]];
      if (without) throw new CompileError(`there is no ${m[0]} here: ${without}`, pos);
      toks.push({ ...pos, k: 'id', v: m[0], n: 0 });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let s = '';
      i++;
      while (src[i] !== c) {
        if (i >= src.length || src[i] === '\n') throw new CompileError('missing closing quote', pos);
        if (src[i] === '\\') {
          s += ESC[src[i + 1]] ?? src[i + 1];
          i += 2;
        } else s += src[i++];
      }
      i++;
      toks.push(c === '"' ? { ...pos, k: 'str', v: s, n: 0 } : { ...pos, k: 'num', v: s, n: s.charCodeAt(0) || 0 });
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (c === '#') throw new CompileError('there is no # here: for a constant, write const int SIZE = 8;', pos);
    if (!op) throw new CompileError(`unexpected character "${c}"`, pos);
    toks.push({ ...pos, k: 'op', v: op, n: 0 });
    i += op.length;
  }
  toks.push({ line, col: i - start + 1, k: 'eof', v: 'the end of the program', n: 0 });
  return toks;
}

/** A value in a braced list, or a list of them. */
type Given = Ex | Given[];

const PREC: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '|': 3,
  '^': 4,
  '&': 5,
  '==': 6,
  '!=': 6,
  '<': 7,
  '>': 7,
  '<=': 7,
  '>=': 7,
  '<<': 8,
  '>>': 8,
  '+': 9,
  '-': 9,
  '*': 10,
  '/': 10,
  '%': 10,
};

export function parse(src: string, lib = false, known: ReadonlyMap<string, number> = new Map()): Program & { consts: Map<string, number> } {
  const toks = lex(src, 1);
  let p = 0;
  const peek = (n = 0) => toks[Math.min(p + n, toks.length - 1)];
  const is = (v: string) => peek().k !== 'str' && peek().k !== 'num' && peek().v === v;
  const eat = (v: string) => (is(v) ? (p++, true) : false);
  const need = (v: string) => {
    if (!eat(v)) throw new CompileError(`expected "${v}" but found "${peek().v}"`, peek());
  };
  const ident = () => {
    const t = peek();
    if (t.k !== 'id') throw new CompileError(`expected a name but found "${t.v}"`, t);
    p++;
    return t.v;
  };
  const isType = (n = 0) => peek(n).k === 'id' && ['int', 'char', 'short', 'void', 'const'].includes(peek(n).v);

  const baseType = (): Type => {
    const t = peek(),
      v = ident();
    const b = { int: INT, char: CHAR, short: SHORT, void: VOID }[v];
    if (!b) throw new CompileError(`unknown type "${v}"`, t);
    return b;
  };
  const stars = (t: Type): Type => {
    while (eat('*')) t = ptr(t);
    return t;
  };
  const dims = (t: Type): Type => {
    const ns: number[] = [];
    while (eat('[')) {
      if (eat(']')) ns.push(-1);
      else {
        ns.push(constant(expr()));
        need(']');
      }
    }
    for (const n of ns.reverse()) t = { k: 'arr', of: t, n };
    return t;
  };

  // `const int N = 8;` is a name for a number, usable in array sizes.
  // Names live in scopes, and a variable hides a constant of the same name from outside: `undefined` marks one.
  const consts = new Map<string, number>(),
    scopes: Map<string, number | undefined>[] = [new Map(known), consts];
  const lookup = (name: string): number | undefined => {
    for (let i = scopes.length; i--;) if (scopes[i].has(name)) return scopes[i].get(name);
    return undefined;
  };
  const define = (name: string, v?: number) => {
    (scopes[scopes.length - 1] as Map<string, number | undefined>).set(name, v);
  };
  const scoped = <T>(f: () => T): T => {
    scopes.push(new Map());
    try {
      return f();
    } finally {
      scopes.pop();
    }
  };
  const constant = (e: Ex): number => {
    switch (e.k) {
      case 'num':
        return e.v;
      case 'id': {
        const v = lookup(e.name);
        if (v !== undefined) return v;
        break;
      }
      case 'un': {
        const a = constant(e.e);
        if (e.op === '-') return -a | 0;
        if (e.op === '~') return ~a;
        if (e.op === '!') return a ? 0 : 1;
        break;
      }
      case 'bin':
        return fold(e.op, constant(e.a), constant(e.b), e);
      case 'cond':
        return constant(e.c) ? constant(e.a) : constant(e.b);
    }
    throw new CompileError('this has to be a constant number', e);
  };

  function primary(): Ex {
    const t = peek(),
      pos = { line: t.line, col: t.col };
    if (t.k === 'num') {
      p++;
      return { ...pos, k: 'num', v: t.n };
    }
    if (t.k === 'str') {
      p++;
      let v = t.v;
      while (peek().k === 'str') v += toks[p++].v;
      return { ...pos, k: 'str', v };
    }
    if (eat('(')) {
      if (isType()) {
        eat('const');
        const ty = stars(baseType());
        need(')');
        return { ...pos, k: 'cast', t: ty, e: unary() };
      }
      const e = comma();
      need(')');
      return e;
    }
    if (t.k === 'id') {
      p++;
      if (t.v === 'sizeof') {
        need('(');
        const ty = stars(baseType());
        need(')');
        return { ...pos, k: 'sizeof', t: ty };
      }
      if (eat('(')) {
        const args: Ex[] = [];
        if (!eat(')')) {
          do args.push(expr());
          while (eat(','));
          need(')');
        }
        return { ...pos, k: 'call', name: t.v, args };
      }
      const fixed = lookup(t.v);
      if (fixed !== undefined) return { ...pos, k: 'num', v: fixed };
      return { ...pos, k: 'id', name: t.v };
    }
    throw new CompileError(`did not expect "${t.v}" here`, t);
  }
  function postfix(): Ex {
    let e = primary();
    for (;;) {
      const pos = { line: peek().line, col: peek().col };
      if (eat('[')) {
        const i = comma();
        need(']');
        e = { ...pos, k: 'index', a: e, i };
      } else if (eat('++')) e = { ...pos, k: 'inc', by: 1, post: true, e };
      else if (eat('--')) e = { ...pos, k: 'inc', by: -1, post: true, e };
      else return e;
    }
  }
  function unary(): Ex {
    const t = peek(),
      pos = { line: t.line, col: t.col };
    if (t.k === 'op') {
      if (eat('++')) return { ...pos, k: 'inc', by: 1, post: false, e: unary() };
      if (eat('--')) return { ...pos, k: 'inc', by: -1, post: false, e: unary() };
      if (eat('+')) return unary();
      for (const op of ['-', '~', '!', '*', '&'] as const) if (eat(op)) return { ...pos, k: 'un', op, e: unary() };
    }
    return postfix();
  }
  function binary(min: number): Ex {
    let a = unary();
    for (;;) {
      const t = peek(),
        pr = t.k === 'op' ? (PREC[t.v] ?? 0) : 0;
      if (pr < min || !pr) return a;
      p++;
      const b = binary(pr + 1),
        pos = { line: t.line, col: t.col };
      a = t.v === '&&' ? { ...pos, k: 'and', a, b } : t.v === '||' ? { ...pos, k: 'or', a, b } : { ...pos, k: 'bin', op: t.v, a, b };
    }
  }
  function expr(): Ex {
    const a = binary(1),
      t = peek(),
      pos = { line: t.line, col: t.col };
    if (eat('?')) {
      const x = expr();
      need(':');
      const y = expr();
      return { ...pos, k: 'cond', c: a, a: x, b: y };
    }
    if (t.k === 'op' && (t.v === '=' || (t.v.endsWith('=') && !['==', '!=', '<=', '>='].includes(t.v)))) {
      p++;
      return { ...pos, k: 'assign', op: t.v.slice(0, -1), to: a, e: expr() };
    }
    return a;
  }
  function comma(): Ex {
    return expr();
  }

  /** `int a = 1, *b, c[4];` */
  function decls(): (St & { k: 'decl' })[] {
    const isConst = eat('const'),
      base = baseType(),
      out: (St & { k: 'decl' })[] = [];
    do {
      const pos = { line: peek().line, col: peek().col },
        t0 = stars(base),
        name = ident();
      let t = dims(t0),
        init: Ex | undefined,
        given: Given[] | undefined;
      const fixed = isConst && t.k === 'int';
      if (!fixed) define(name);
      if (eat('=')) {
        if (eat('{')) {
          const items = (): Given[] => {
            const out: Given[] = [];
            while (!eat('}')) {
              out.push(eat('{') ? items() : expr());
              if (!eat(',')) {
                need('}');
                break;
              }
            }
            return out;
          };
          given = items();
        } else init = expr();
      }
      if (t.k === 'arr' && t.n < 0) {
        const inner = t.of.k === 'arr' ? t.of.n : 1;
        t = {
          k: 'arr',
          of: t.of,
          n: given
            ? given.some(Array.isArray) || (t.of.k === 'arr' && given.some((g) => !Array.isArray(g) && g.k === 'str'))
              ? given.length
              : Math.ceil(given.length / inner)
            : init?.k === 'str'
              ? init.v.length + 1
              : bad(pos),
        };
      }
      if (fixed && init) {
        define(name, constant(init));
        continue;
      }
      if (fixed) throw new CompileError(`"${name}" is a constant, so it needs a value`, pos);
      if (init?.k === 'str' && t.k === 'arr' && t.of.k === 'char') {
        given = letters(init);
        init = undefined;
      }
      out.push({ ...pos, k: 'decl', name, t, init, list: given && spread(t, given, pos), isConst });
    } while (eat(','));
    need(';');
    return out;
  }
  const letters = (s: Ex & { k: 'str' }): Ex[] => [...s.v].map((ch) => ({ line: s.line, col: s.col, k: 'num', v: ch.charCodeAt(0) & 255 }));
  /** Lay a list of values out flat, one for each element, however the braces were nested. Gaps are zero. */
  function spread(t: Type, given: Given[], pos: Pos): Ex[] {
    const count = (u: Type): number => (u.k === 'arr' ? u.n * count(u.of) : 1),
      zero: Ex = { ...pos, k: 'num', v: 0 };
    if (t.k !== 'arr') {
      if (given.length > 1 || Array.isArray(given[0])) throw new CompileError('too many values', pos);
      return (given as Ex[]).slice();
    }
    const each = count(t.of),
      row = (g: Given): Ex[] | undefined =>
        Array.isArray(g)
          ? spread(t.of, g, pos)
          : g.k === 'str' && t.of.k === 'arr' && t.of.of.k === 'char'
            ? spread(t.of, letters(g), pos)
            : undefined,
      out: Ex[] = [];
    for (const g of given) {
      const r = row(g);
      if (r) {
        while (out.length % each) out.push(zero);
        out.push(...r);
        while (out.length % each) out.push(zero);
      } else out.push(g as Ex);
    }
    if (out.length > t.n * each) throw new CompileError(`too many values: there is room for ${t.n * each}`, pos);
    return out;
  }
  const bad = (pos: Pos): never => {
    throw new CompileError('how big is this array? give it a size or a list of values', pos);
  };

  function statement(): St {
    const t = peek(),
      pos = { line: t.line, col: t.col };
    if (eat('{'))
      return scoped(() => {
        const body: St[] = [];
        while (!eat('}')) {
          if (peek().k === 'eof') throw new CompileError('missing "}"', pos);
          body.push(...item());
        }
        return { ...pos, k: 'block', body };
      });
    if (eat(';')) return { ...pos, k: 'block', body: [] };
    if (eat('if')) {
      need('(');
      const c = comma();
      need(')');
      const a = statement();
      return { ...pos, k: 'if', c, a, b: eat('else') ? statement() : undefined };
    }
    if (eat('while')) {
      need('(');
      const c = comma();
      need(')');
      return { ...pos, k: 'while', c, body: statement() };
    }
    if (eat('do')) {
      const body = statement();
      need('while');
      need('(');
      const c = comma();
      need(')');
      need(';');
      return { ...pos, k: 'do', c, body };
    }
    if (eat('for'))
      return scoped(() => {
        need('(');
        const init: St[] = is(';') ? (p++, []) : isType() ? decls() : [{ ...pos, k: 'expr', e: comma() }];
        if (init.length && init[0].k === 'expr') need(';');
        const c = is(';') ? undefined : comma();
        need(';');
        const steps: Ex[] = [];
        if (!is(')'))
          do steps.push(expr());
          while (eat(','));
        need(')');
        const body = statement();
        if (steps.length < 2) return { ...pos, k: 'for', init, c, step: steps[0], body };
        const chain = steps.reduce((a, b) => ({ ...pos, k: 'bin', op: ',', a, b }));
        return { ...pos, k: 'for', init, c, step: chain, body };
      });
    if (eat('switch')) {
      need('(');
      const e = comma();
      need(')');
      need('{');
      scopes.push(new Map());
      const cases: { v?: Ex; body: St[] }[] = [];
      while (!eat('}')) {
        if (eat('case')) {
          const v = expr();
          need(':');
          cases.push({ v, body: [] });
        } else if (eat('default')) {
          need(':');
          cases.push({ body: [] });
        } else if (cases.length) cases[cases.length - 1].body.push(...item());
        else throw new CompileError('expected "case"', peek());
      }
      scopes.pop();
      return { ...pos, k: 'switch', e, cases };
    }
    if (eat('return')) {
      const e = is(';') ? undefined : comma();
      need(';');
      return { ...pos, k: 'return', e };
    }
    if (eat('break')) {
      need(';');
      return { ...pos, k: 'break' };
    }
    if (eat('continue')) {
      need(';');
      return { ...pos, k: 'continue' };
    }
    const e = comma();
    need(';');
    return { ...pos, k: 'expr', e };
  }
  const item = (): St[] => (isType() ? decls() : [statement()]);

  /** `sprite SHIP = { "..77..", ... };` Pixel art as text: one hex digit per pixel, dot = see-through. */
  function sprite(): Global {
    const pos = { line: peek().line, col: peek().col },
      name = ident();
    define(name);
    need('=');
    need('{');
    const rows: string[] = [];
    while (!eat('}')) {
      const t = peek();
      if (t.k !== 'str') throw new CompileError('expected a row of pixels in quotes', t);
      rows.push(t.v);
      p++;
      if (!eat(',')) {
        need('}');
        break;
      }
    }
    need(';');
    const digits = [...rows.join('')].map((ch) => (ch === '.' || ch === ' ' ? 0 : parseInt(ch, 16)));
    if (digits.some(Number.isNaN)) throw new CompileError('pixels are 0-9, a-f or a dot', pos);
    if (rows.some((r) => r.length !== rows[0].length)) throw new CompileError('every row of a sprite must be the same width', pos);
    while (digits.length % 8) digits.push(0);
    const words: number[] = [];
    for (let i = 0; i < digits.length; i += 8) {
      let w = 0;
      for (let j = 7; j >= 0; j--) w = (w << 4) | digits[i + j];
      words.push(w);
    }
    return { ...pos, name, t: { k: 'arr', of: INT, n: words.length }, isConst: true, words };
  }

  const globals: Global[] = [],
    fns: Fn[] = [];
  while (peek().k !== 'eof') {
    if (eat('sprite')) {
      globals.push(sprite());
      continue;
    }
    if (!isType()) throw new CompileError(`expected a function or variable but found "${peek().v}"`, peek());
    let q = is('const') ? 2 : 1;
    while (peek(q).v === '*') q++;
    if (peek(q + 1).v === '(' && peek(q + 1).k === 'op') {
      eat('const');
      const pos = { line: peek().line, col: peek().col },
        ret = stars(baseType()),
        name = ident();
      need('(');
      scopes.push(new Map());
      const params: { name: string; t: Type }[] = [];
      if (!eat(')')) {
        if (is('void') && peek(1).v === ')') {
          p++;
          need(')');
        } else {
          do {
            eat('const');
            const t0 = stars(baseType()),
              n = ident(),
              t = dims(t0);
            define(n);
            params.push({ name: n, t: t.k === 'arr' ? ptr(t.of) : t });
          } while (eat(','));
          need(')');
        }
      }
      if (eat(';')) {
        scopes.pop();
        continue;
      } // a prototype: harmless, order does not matter here
      if (!is('{')) throw new CompileError('expected "{" to start the function', peek());
      const body = statement() as St & { k: 'block' };
      scopes.pop();
      fns.push({ ...pos, name, ret, params, body, lib, endLine: toks[p - 1].line });
    } else for (const d of decls()) globals.push(d);
  }
  return { globals, fns, consts };
}

/** Arithmetic exactly as the chip does it. */
export function fold(op: string, a: number, b: number, at: Pos): number {
  switch (op) {
    case '+':
      return (a + b) | 0;
    case '-':
      return (a - b) | 0;
    case '*':
      return Math.imul(a, b);
    case '/':
      if (!b) throw new CompileError('division by zero', at);
      return (a / b) | 0;
    case '%':
      if (!b) throw new CompileError('division by zero', at);
      return (a % b) | 0;
    case '&':
      return a & b;
    case '|':
      return a | b;
    case '^':
      return a ^ b;
    case '<<':
      return a << b;
    case '>>':
      return a >> b;
    case '==':
      return +(a === b);
    case '!=':
      return +(a !== b);
    case '<':
      return +(a < b);
    case '>':
      return +(a > b);
    case '<=':
      return +(a <= b);
    case '>=':
      return +(a >= b);
  }
  throw new CompileError(`cannot compute "${op}" here`, at);
}
