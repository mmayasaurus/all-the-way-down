/** The language: a friendly slice of C. `int` is 32-bit signed, `short` 16-bit signed, `char` 8-bit unsigned. */

export type Type =
  { k: 'void' } | { k: 'int' } | { k: 'short' } | { k: 'char' } | { k: 'ptr'; to: Type } | { k: 'arr'; of: Type; n: number };

export const INT: Type = { k: 'int' },
  SHORT: Type = { k: 'short' },
  CHAR: Type = { k: 'char' },
  VOID: Type = { k: 'void' };
export const ptr = (to: Type): Type => ({ k: 'ptr', to });

export function sizeOf(t: Type): number {
  switch (t.k) {
    case 'void':
      return 1;
    case 'char':
      return 1;
    case 'short':
      return 2;
    case 'arr':
      return sizeOf(t.of) * t.n;
    default:
      return 4;
  }
}
export const typeName = (t: Type): string => (t.k === 'ptr' ? `${typeName(t.to)}*` : t.k === 'arr' ? `${typeName(t.of)}[${t.n}]` : t.k);

export interface Pos {
  line: number;
  col: number;
}

export type Ex = Pos &
  (
    | { k: 'num'; v: number }
    | { k: 'str'; v: string }
    | { k: 'id'; name: string }
    | { k: 'un'; op: '-' | '~' | '!' | '*' | '&'; e: Ex }
    | { k: 'bin'; op: string; a: Ex; b: Ex }
    | { k: 'and' | 'or'; a: Ex; b: Ex }
    | { k: 'cond'; c: Ex; a: Ex; b: Ex }
    | { k: 'assign'; op: string; to: Ex; e: Ex }
    | { k: 'inc'; by: 1 | -1; post: boolean; e: Ex }
    | { k: 'call'; name: string; args: Ex[] }
    | { k: 'index'; a: Ex; i: Ex }
    | { k: 'cast'; t: Type; e: Ex }
    | { k: 'sizeof'; t: Type }
  );

export type St = Pos &
  (
    | { k: 'expr'; e: Ex }
    | { k: 'decl'; name: string; t: Type; init?: Ex; list?: Ex[]; isConst: boolean }
    | { k: 'if'; c: Ex; a: St; b?: St }
    | { k: 'while'; c: Ex; body: St }
    | { k: 'do'; c: Ex; body: St }
    | { k: 'for'; init: St[]; c?: Ex; step?: Ex; body: St }
    | { k: 'switch'; e: Ex; cases: { v?: Ex; body: St[] }[] }
    | { k: 'return'; e?: Ex }
    | { k: 'break' }
    | { k: 'continue' }
    | { k: 'block'; body: St[] }
  );

export interface Global extends Pos {
  name: string;
  t: Type;
  isConst: boolean;
  init?: Ex;
  list?: Ex[];
  words?: number[];
}
export interface Fn extends Pos {
  name: string;
  ret: Type;
  params: { name: string; t: Type }[];
  body: St & { k: 'block' };
  lib: boolean;
  endLine: number;
}
export interface Program {
  globals: Global[];
  fns: Fn[];
}

export class CompileError extends Error {
  readonly line: number;
  readonly col: number;
  constructor(message: string, at: Pos) {
    super(message);
    this.line = at.line;
    this.col = at.col;
  }
}
