import { CARTS, type Cart } from '../games/index.ts';
import { sizeOf } from '../lang/ast.ts';
import { type Compiled, compile } from '../lang/index.ts';
import { LIBRARY } from '../lang/library.ts';
import { titleOf } from '../ui/editor.ts';

const libraryLines = LIBRARY.split('\n');
/** Small library functions are folded into the code that calls them, so go by the line, not by the function it ended up in. */
function libraryFunction(line: number): string | undefined {
  for (let i = Math.min(line, libraryLines.length) - 1; i >= 0; i--) {
    const m = /^(?:const )?(?:int|void|char|short)\s*\*?\s*(\w+)\(/.exec(libraryLines[i]);
    if (m) return m[1];
  }
  return undefined;
}

/** The program in the console, and what its author would call each part of the memory. */
export class Program {
  cart: Cart;
  built: Compiled;

  /** `source` is a program somebody shared; without one, a cartridge from the shelf goes in. */
  constructor(source?: string, cart = CARTS[0]) {
    this.cart = source === undefined ? cart : Program.own(source);
    this.built = compile(CARTS[0].source);
    try {
      this.built = compile(this.cart.source);
    } catch {
      /* the editor will say what is wrong with it */
    }
  }
  static own(source: string): Cart {
    return { id: 'own', title: titleOf(source), source, a: '#274a86', b: '#67b7d1', how: 'Your own program.' };
  }

  /** Is this where a program goes when main() is over? */
  finished(pc: number): boolean {
    return this.built.words[pc >> 2] === 0x00100073;
  }
  /** Which line of the source is the processor on? `code` is that line, if it is one the player can read. */
  whereIs(pc: number): { what: string; code: string } {
    const l = this.built.lines[pc >> 2],
      title = this.cart.title;
    if (!l || pc < this.built.codeStart) return { what: 'Getting started', code: '' };
    if (!l.lib)
      return {
        what: `Line ${l.line} of ${title}`,
        code: (this.cart.source.split('\n')[l.line - 1] ?? '').trim().replace(/\s*\/\/.*$/, ''),
      };
    const fn = libraryFunction(l.line);
    if (fn === 'wait') return { what: `${title} has finished this frame and is waiting for the next`, code: '' };
    return { what: `${title} is using ${fn && !fn.startsWith('__') ? `${fn}() from the library` : 'the library'}`, code: '' };
  }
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
