/**
 * Finds a short way to compute a truth table.
 *
 * The foundry describes its cells as sums of products: "a and-or gate is not-A1-and-not-B1 or
 * not-A1-and-not-B2 or ...", seven operations for something that takes three. The chip ticks a quarter
 * of a million times a second, so it pays to look for the short form once.
 *
 * The trick: if a function only cares about two of its inputs through some gate of those two, pull that
 * gate out in front and carry on with one input less. Whatever cannot be taken apart like that is split
 * in two by one of its inputs.
 */

export type Tree =
  | { op: 'const'; k: 0 | 1 }
  | { op: 'in'; i: number }
  | { op: 'not'; a: Tree }
  | { op: 'and' | 'or' | 'xor'; a: Tree; b: Tree }
  | { op: 'mux'; s: Tree; a0: Tree; a1: Tree };

const not = (a: Tree): Tree => (a.op === 'not' ? a.a : { op: 'not', a });
const same = (x: Uint8Array, y: Uint8Array) => x.every((v, i) => v === y[i]);

/** The table that is left when input `j` is held at `v`. */
function hold(t: Uint8Array, j: number, v: number): Uint8Array {
  const low = (1 << j) - 1;
  return Uint8Array.from({ length: t.length >> 1 }, (_, i) => t[((i & ~low) << 1) | (v << j) | (i & low)]);
}

export function cost(t: Tree): number {
  switch (t.op) {
    case 'const':
    case 'in':
      return 0;
    case 'not':
      return cost(t.a);
    case 'mux':
      return 3 + cost(t.s) + cost(t.a0) + cost(t.a1);
    default:
      return 1 + cost(t.a) + cost(t.b);
  }
}

function solve(t: Uint8Array, vars: Tree[]): Tree {
  for (let j = 0; j < vars.length; j++)
    if (same(hold(t, j, 0), hold(t, j, 1)))
      return solve(
        hold(t, j, 0),
        vars.filter((_, i) => i !== j),
      );
  if (!vars.length) return { op: 'const', k: t[0] ? 1 : 0 };
  if (vars.length === 1) return t[0] ? not(vars[0]) : vars[0];

  for (let j = 1; j < vars.length; j++)
    for (let i = 0; i < j; i++) {
      const at = [0, 1, 2, 3].map((r) => hold(hold(t, j, r >> 1), i, r & 1)),
        other = at.find((x) => !same(x, at[0]))!;
      if (!at.every((x) => same(x, at[0]) || same(x, other))) continue;
      const on = at.map((x) => !same(x, at[0])),
        [a, b] = [vars[i], vars[j]]; // on[0] is always false
      const g: Tree = on[1] && on[2] ? { op: on[3] ? 'or' : 'xor', a, b } : { op: 'and', a: on[2] ? not(a) : a, b: on[1] ? not(b) : b };
      const rest = new Uint8Array(at[0].length * 2);
      rest.set(at[0]);
      rest.set(other, at[0].length);
      return solve(rest, [...vars.filter((_, k) => k !== i && k !== j), g]);
    }

  let best: Tree | undefined;
  for (let j = 0; j < vars.length; j++) {
    const rest = vars.filter((_, k) => k !== j),
      s = vars[j],
      a0 = solve(hold(t, j, 0), rest),
      a1 = solve(hold(t, j, 1), rest);
    const m: Tree =
      a0.op === 'const'
        ? a0.k
          ? { op: 'or', a: not(s), b: a1 }
          : { op: 'and', a: s, b: a1 }
        : a1.op === 'const'
          ? a1.k
            ? { op: 'or', a: s, b: a0 }
            : { op: 'and', a: not(s), b: a0 }
          : { op: 'mux', s, a0, a1 };
    if (!best || cost(m) < cost(best)) best = m;
  }
  return best!;
}

const known = new Map<string, Tree>();
/** `table[row]` is the output when input i is bit i of `row`. */
export function factor(table: Uint8Array): Tree {
  const key = table.join('');
  let t = known.get(key);
  if (!t)
    known.set(
      key,
      (t = solve(
        table,
        Array.from({ length: Math.log2(table.length) }, (_, i) => ({ op: 'in' as const, i })),
      )),
    );
  return t;
}

/** What a tree computes, for checking it against the table it came from. */
export function compute(t: Tree, row: number): number {
  switch (t.op) {
    case 'const':
      return t.k;
    case 'in':
      return (row >> t.i) & 1;
    case 'not':
      return compute(t.a, row) ^ 1;
    case 'and':
      return compute(t.a, row) & compute(t.b, row);
    case 'or':
      return compute(t.a, row) | compute(t.b, row);
    case 'xor':
      return compute(t.a, row) ^ compute(t.b, row);
    case 'mux':
      return compute(compute(t.s, row) ? t.a1 : t.a0, row);
  }
}
