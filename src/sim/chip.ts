/** The finished chip as exported by hw/extract/logic.py: which cells exist and what connects to what. */

/** A boolean formula over pin names: 'A', 0, 1 or ['and' | 'or' | 'xor' | 'not', ...]. */
export type Expr = string | 0 | 1 | Gate;
type Gate = ['not', Expr] | ['and' | 'or' | 'xor', Expr, Expr, ...Expr[]];

export interface CellType {
  name: string;
  pins: [name: string, dir: 'i' | 'o'][];
  out: Record<string, Expr>;
  ff?: { q: string; qn: string; clock: string; next: Expr };
  sram?: boolean;
  pad?: boolean;
}

export interface Cell {
  n: string;
  /** index into types */
  t: number;
  /** index into modules */
  m: number;
  /** net on each pin, in type pin order (-1 = unconnected) */
  p?: number[];
  sram?: SramPins;
}

export interface SramPins {
  clk0: number[];
  csb0: number[];
  web0: number[];
  wmask0: number[];
  addr0: number[];
  din0: number[];
  dout0: number[];
  clk1: number[];
  csb1: number[];
  addr1: number[];
  dout1: number[];
}

export interface Chip {
  nets: string[];
  types: CellType[];
  modules: string[];
  cells: Cell[];
  ports: Record<string, { dir: 'input' | 'output' | 'inout'; nets: number[] }>;
}

export const SRAM_WORDS = 512;

/** For each net, the cell output that drives it: [cell index, pin index], or undefined for inputs. */
export function drivers(chip: Chip): (readonly [cell: number, pin: number] | undefined)[] {
  const out: (readonly [number, number] | undefined)[] = new Array(chip.nets.length);
  chip.cells.forEach((c, ci) => {
    if (!c.p) return;
    const pins = chip.types[c.t].pins;
    c.p.forEach((net, pi) => {
      if (net >= 0 && pins[pi][1] === 'o') out[net] = [ci, pi];
    });
  });
  return out;
}

export function exprPins(e: Expr, into = new Set<string>()): Set<string> {
  if (typeof e === 'string') into.add(e);
  else if (Array.isArray(e)) for (let i = 1; i < e.length; i++) exprPins(e[i] as Expr, into);
  return into;
}

export function evalExpr(e: Expr, pin: (name: string) => number): number {
  if (typeof e === 'string') return pin(e);
  if (typeof e === 'number') return e;
  const v = (i: number) => evalExpr(e[i] as Expr, pin);
  switch (e[0]) {
    case 'not':
      return v(1) ^ 1;
    case 'and': {
      for (let i = 1; i < e.length; i++) if (!v(i)) return 0;
      return 1;
    }
    case 'or': {
      for (let i = 1; i < e.length; i++) if (v(i)) return 1;
      return 0;
    }
    case 'xor': {
      let r = 0;
      for (let i = 1; i < e.length; i++) r ^= v(i);
      return r;
    }
  }
}
