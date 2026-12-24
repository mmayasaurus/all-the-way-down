// Differential test: random programs must behave the same on the chip's gates as when compiled by the
// computer's own C compiler. node scripts/fuzz.ts [count] [seed]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { GateSim } from '../src/sim/gatesim.ts';

let s = Number(process.argv[3] ?? 1);
const rnd = (n: number) => {
  s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
  return (s >> 8) % n;
};
const pick = <T>(a: readonly T[]): T => a[rnd(a.length)];

function program(): string {
  let depth = 0,
    loops = 0,
    out = '';
  const globals: string[] = [],
    arrays: [string, number, string][] = [],
    fns: [string, number][] = [];
  const num = () =>
    String(
      pick([
        0,
        1,
        2,
        3,
        5,
        7,
        8,
        10,
        15,
        16,
        31,
        100,
        255,
        256,
        1000,
        2047,
        2048,
        4096,
        65535,
        123456,
        -1,
        -2,
        -7,
        -128,
        -2048,
        -2049,
        -99999,
        rnd(100000),
      ]),
    ).replace(/^-(.*)$/, '(-$1)');
  const nG = 2 + rnd(4),
    nA = 1 + rnd(3);
  for (let i = 0; i < nG; i++) {
    globals.push(`g${i}`);
    const t = pick(['int', 'int', 'short', 'char']);
    out += `${t} g${i}${rnd(2) ? ` = ${t === 'char' ? rnd(256) : t === 'short' ? rnd(60000) - 30000 : num()}` : ''};\n`;
  }
  for (let i = 0; i < nA; i++) {
    const n = 1 << (1 + rnd(5)),
      t = pick(['int', 'short', 'char']);
    arrays.push([`a${i}`, n, t]);
    out += `${t} a${i}[${n}]${rnd(2) ? ` = { ${Array.from({ length: rnd(n) + 1 }, () => rnd(200)).join(', ')} }` : ''};\n`;
  }
  const expr = (vars: string[], d: number): string => {
    if (d <= 0 || rnd(5) === 0) {
      const r = rnd(10);
      if (r < 3) return num();
      if (r < 7 && vars.length) return pick(vars);
      if (r < 8) {
        const [a, n] = pick(arrays);
        return `${a}[${vars.length ? pick(vars) : num()} & ${n - 1}]`;
      }
      return pick(globals);
    }
    const e = () => expr(vars, d - 1);
    switch (rnd(15)) {
      case 0:
        return `(${e()} / (${e()} & 63 | 1))`;
      case 1:
        return `(${e()} % (${e()} & 63 | 1))`;
      case 2:
        return `(${e()} ${pick(['<<', '>>'])} (${e()} & 15))`;
      case 3:
        return `(${e()} ? ${e()} : ${e()})`;
      case 4:
        return `(${e()} ${pick(['&&', '||'])} ${e()})`;
      case 5:
        return `(${pick(['-', '~', '!'])}${e()})`;
      case 6:
        return `(${e()} ${pick(['==', '!=', '<', '>', '<=', '>='])} ${e()})`;
      case 7: {
        const [a, n] = pick(arrays);
        return `${a}[(${e()}) & ${n - 1}]`;
      }
      case 8:
        if (fns.length) {
          const [f, k] = pick(fns);
          return `${f}(${Array.from({ length: k }, e).join(', ')})`;
        }
        return e();
      case 9:
        return `((${pick(['char', 'short', 'int'])})${e()})`;
      case 10:
        return `(${e()} ${pick(['/', '%'])} ${pick([1, 2, 3, 8, 10, 64, 100])})`;
      case 11:
        return `(${e()} * ${pick([2, 3, 5, 6, 7, 10, 12, 24, 100, -3])})`;
      default:
        return `(${e()} ${pick(['+', '-', '*', '&', '|', '^', '+', '-'])} ${e()})`;
    }
  };
  let id = 0;
  const block = (vars: string[], locked: Set<string>, inFn: boolean): string => {
    const mine = [...vars];
    let b = '';
    for (let k = 1 + rnd(4); k--;) b += stmt(mine, locked, inFn);
    return `{ ${b} }`;
  };
  const target = (vars: string[], locked: Set<string>) => {
    const free = vars.filter((v) => !locked.has(v)),
      r = rnd(4);
    if (r === 0 || !free.length) {
      const [a, n] = pick(arrays);
      return `${a}[${free.length ? pick(vars) : num()} & ${n - 1}]`;
    }
    return r === 1 ? pick(globals) : pick(free);
  };
  const stmt = (vars: string[], locked: Set<string>, inFn: boolean): string => {
    if (depth > 3) return `${target(vars, locked)} = ${expr(vars, 1)};\n`;
    depth++;
    let r = '';
    switch (rnd(9)) {
      case 0: {
        const v = `v${id++}`;
        r = `int ${v} = ${expr(vars, 3)};\n`;
        vars.push(v);
        break;
      }
      case 1:
        r = `if (${expr(vars, 2)}) ${block(vars, locked, inFn)}${rnd(2) ? ` else ${block(vars, locked, inFn)}` : ''}\n`;
        break;
      case 2:
        if (loops < 2) {
          loops++;
          const v = `i${id++}`;
          const l = new Set(locked).add(v);
          r = `for (int ${v} = 0; ${v} < ${1 + rnd(9)}; ${v}++) ${block([...vars, v], l, inFn)}\n`;
          loops--;
          break;
        }
        r = `${target(vars, locked)} = ${expr(vars, 2)};\n`;
        break;
      case 3:
        r = `${target(vars, locked)} ${pick(['+=', '-=', '^=', '|=', '&=', '*='])} ${expr(vars, 2)};\n`;
        break;
      case 4: {
        const f = vars.filter((v) => !locked.has(v));
        r = f.length ? `${pick(f)}${pick(['++', '--'])};\n` : `${pick(globals)}++;\n`;
        break;
      }
      case 5:
        if (!inFn || rnd(3) === 0) {
          r = `out(${expr(vars, 2)});\n`;
          break;
        }
        r = `${pick(globals)} = ${expr(vars, 2)};\n`;
        break;
      case 6:
        if (loops < 2) {
          loops++;
          const v = `w${id++}`;
          const l = new Set(locked).add(v);
          r = `{ int ${v} = ${1 + rnd(7)}; while (${v} > 0) { ${v}--; if (${expr([...vars, v], 1)}) ${pick(['break', 'continue'])}; ${stmt([...vars, v], l, inFn)} } }\n`;
          loops--;
          break;
        }
        r = `${pick(globals)} = ${expr(vars, 1)};\n`;
        break;
      default:
        r = `${target(vars, locked)} = ${expr(vars, 3)};\n`;
    }
    depth--;
    return r;
  };
  for (let i = 0; i < 1 + rnd(4); i++) {
    const k = rnd(5),
      ps = Array.from({ length: k }, (_, j) => `p${i}_${j}`);
    const t = pick(['int', 'int', 'char', 'short']);
    out += `${t} f${i}(${ps.map((p) => `int ${p}`).join(', ') || 'void'}) {\n${block(ps, new Set(), true).slice(1, -1)} return ${expr(ps, 2)};\n}\n`;
    fns.push([`f${i}`, k]);
  }
  out += `int main() {\n${Array.from(
    { length: 5 + rnd(6) },
    (() => {
      const vars: string[] = [];
      return () => stmt(vars, new Set(), false);
    })(),
  ).join('')}`;
  for (const g of globals) out += `out(${g});\n`;
  for (const [a, n] of arrays) out += `for (int k = 0; k < ${n}; k++) out(${a}[k]);\n`;
  return `${out}return 0;\n}\n`;
}

const chip = JSON.parse(readFileSync(process.env.CHIP ?? 'public/chip/logic.json', 'utf8')) as Chip,
  sim = await GateSim.create(chip);
const at = (n: string) => chip.nets.indexOf(n);
const booted = at('ready') >= 0 ? at('ready') : at('u_loader.ready');
mkdirSync('tmp/fuzz', { recursive: true });
const count = Number(process.argv[2] ?? 100);
let values = 0,
  same = 0,
  skipped = 0,
  clocks = 0,
  instrs = 0;
for (let n = 0; n < count; n++) {
  const seed = s,
    src = program();
  writeFileSync(
    'tmp/fuzz/p.c',
    `#include <stdio.h>\n#define char unsigned char\nstatic int left = 400;\nstatic void out(int v) { if (left-- > 0) printf("%d\\n", v); }\n${src}`,
  );
  let want: number[];
  try {
    execFileSync('cc', ['-O1', '-fwrapv', '-w', '-o', 'tmp/fuzz/p', 'tmp/fuzz/p.c']);
    want = execFileSync('tmp/fuzz/p', { timeout: 2000 }).toString().split('\n').filter(Boolean).map(Number);
  } catch {
    skipped++;
    continue;
  }
  const full = `int OUT[400]; int nOut; void out(int v) { if (nOut < 400) { OUT[nOut] = v; nOut++; } }\n${src}`;
  let got: number[] = [],
    why = '';
  try {
    const prog = compile(full),
      addr = prog.symbols.find((x) => x.name === 'OUT')!.addr >> 2,
      cnt = prog.symbols.find((x) => x.name === 'nOut')!.addr >> 2;
    sim.nets.fill(0);
    sim.nets[1] = 1;
    // Skip the slow cartridge: place the program in memory and let the chip believe it has booted.
    for (let i = 0; i < 8; i++) sim.step();
    sim.nets[sim.rstNet] = 1;
    sim.step();
    sim.step();
    sim.step();
    sim.ram32.fill(0xdeadbeef);
    sim.ram32.set(prog.words);
    sim.nets[booted] = 1;
    sim.nets[at('cart_cs_n')] = 1;
    let c = 0;
    for (; c < 2e7; c++) if ((sim.step() >> 15) & 1) break;
    clocks += c;
    instrs += prog.used.code / 4;
    if (c >= 2e7) why = 'did not finish';
    got = [...new Int32Array(sim.ram32.buffer, addr * 4, sim.ram32[cnt])];
  } catch (e) {
    why = String(e);
    if (/too big/.test(why)) {
      skipped++;
      continue;
    }
  }
  if (!why && JSON.stringify(got) === JSON.stringify(want)) {
    same++;
    values += want.length;
    continue;
  }
  writeFileSync(`tmp/fuzz/bad-${seed}.c`, full);
  process.stdout.write(
    `seed ${seed}: ${why || `differs at #${want.findIndex((v, i) => v !== got[i])}: want ${want.slice(0, 8)} got ${got.slice(0, 8)} (${want.length} vs ${got.length})`}\n`,
  );
}
process.stdout.write(
  `${same} of ${count - skipped} programs agree on ${values} printed values (${skipped} skipped), ${clocks} clocks, ${instrs} instructions of code\n`,
);
