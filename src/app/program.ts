import { CARTS, type Cart } from '../games/index.ts';
import { sizeOf } from '../lang/ast.ts';
import { type Compiled, compile } from '../lang/index.ts';
import { titleOf } from '../ui/editor.ts';

/** The program in the console, and what its author would call each part of the memory. */
export class Program {
  cart: Cart;
  built: Compiled;

  /** `source` is a program somebody shared; without one, the first cartridge goes in. */
  constructor(source?: string) {
    this.cart = source === undefined ? CARTS[0] : Program.own(source);
    this.built = compile(CARTS[0].source);
    try { this.built = compile(this.cart.source); } catch { /* the editor will say what is wrong with it */ }
  }
  static own(source: string): Cart { return { id: 'own', title: titleOf(source), source, a: '#274a86', b: '#67b7d1', how: 'Your own program.' }; }

  /** What does the running program keep at this address? */
  whatIs(address: number): string {
    const { codeStart, bytes, fnStart, symbols } = this.built;
    if (address >= codeStart && address < bytes.length) {
      const f = [...fnStart].filter(([, at]) => at <= address).sort((p, q) => q[1] - p[1])[0];
      return f ? `the instructions of ${f[0]}()` : 'the program';
    }
    const s = symbols.filter((k) => k.addr <= address && address < k.addr + sizeOf(k.t)).pop();
    if (s) return s.name.startsWith('__') ? 'the library’s own notes' : `the variable ${s.name}`;
    if (address < codeStart) return 'the program’s artwork and tables';
    return address > 0x1f00 ? 'the stack, or nothing at all' : 'nothing in particular';
  }
}
