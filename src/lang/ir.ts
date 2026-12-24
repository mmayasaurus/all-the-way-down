/** Three-address code: what the program looks like halfway between C and machine instructions. */

/** A virtual register (there are as many as we like) or a constant. */
export type Op = number | { c: number };
export const isC = (o: Op): o is { c: number } => typeof o !== 'number';

export type BinOp = 'add' | 'sub' | 'mul' | 'and' | 'or' | 'xor' | 'sll' | 'srl' | 'sra' | 'slt' | 'sltu';
export type Cc = 'eq' | 'ne' | 'lt' | 'ge' | 'ltu' | 'geu';
export type Width = 'b' | 'bu' | 'h' | 'hu' | 'w';

export type Ins = { line: number; lib: boolean } & (
  | { k: 'mv'; d: number; a: Op }
  | { k: 'bin'; op: BinOp; d: number; a: Op; b: Op }
  | { k: 'load'; w: Width; d: number; base: Op; off: number }
  | { k: 'store'; w: Width; a: Op; base: Op; off: number }
  | { k: 'frame'; d: number; slot: number } // address of a stack slot
  | { k: 'call'; f: string; args: Op[]; d: number } // d = -1 when the result is unused
);

export type Term = { line: number; lib: boolean } & (
  { k: 'jmp'; to: number } | { k: 'br'; cc: Cc; a: Op; b: Op; t: number; f: number } | { k: 'ret'; a?: Op } | { k: 'halt' }
);

export interface Block {
  ins: Ins[];
  term: Term;
  depth: number;
}

export interface IrFn {
  name: string;
  params: number[];
  blocks: Block[];
  /** size in bytes of each stack slot */
  slots: number[];
  nv: number;
  names: Map<number, string>;
  slotNames: Map<number, string>;
}

export function defOf(i: Ins): number {
  return i.k === 'store' ? -1 : i.d;
}

export function usesOf(i: Ins | Term): Op[] {
  switch (i.k) {
    case 'mv':
      return [i.a];
    case 'bin':
    case 'br':
      return [i.a, i.b];
    case 'load':
      return [i.base];
    case 'store':
      return [i.a, i.base];
    case 'call':
      return i.args;
    case 'ret':
      return i.a === undefined ? [] : [i.a];
    default:
      return [];
  }
}

export function mapUses<T extends Ins | Term>(i: T, f: (o: Op) => Op): T {
  const x = i as Ins | Term;
  switch (x.k) {
    case 'mv':
      return { ...x, a: f(x.a) } as T;
    case 'bin':
    case 'br':
      return { ...x, a: f(x.a), b: f(x.b) } as T;
    case 'load':
      return { ...x, base: f(x.base) } as T;
    case 'store':
      return { ...x, a: f(x.a), base: f(x.base) } as T;
    case 'call':
      return { ...x, args: x.args.map(f) } as T;
    case 'ret':
      return (x.a === undefined ? x : { ...x, a: f(x.a) }) as T;
    default:
      return i;
  }
}

export function succs(t: Term): number[] {
  return t.k === 'jmp' ? [t.to] : t.k === 'br' ? (t.t === t.f ? [t.t] : [t.t, t.f]) : [];
}
