import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { Layout } from '../src/data/layout.ts';
import { MemoryMap } from '../src/data/memory.ts';
import { CompileError, compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { Cartridge, Screen } from '../src/sim/devices.ts';
import { GateSim } from '../src/sim/gatesim.ts';

const chip = JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip;
async function play(bytes: Uint8Array, clocks: number) {
  const sim = await GateSim.create(chip),
    cart = Cartridge.fromProgram(bytes),
    screen = new Screen();
  let halted = false;
  for (let c = 0; c < clocks && !halted; c++) {
    if (c === 8) sim.nets[sim.rstNet] = 1;
    const p = sim.step();
    screen.step(p & 3, (p >> 2) & 255);
    halted = ((p >> 15) & 1) === 1;
    sim.nets[sim.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
  }
  return { sim, screen, halted };
}

const games = readdirSync('src/games').filter((f) => f.endsWith('.c'));
test.each(games)(
  '%s compiles, starts and keeps drawing',
  async (f) => {
    const { bytes } = compile(readFileSync(`src/games/${f}`, 'utf8'));
    expect(bytes.length).toBeLessThan(8192);
    const { screen, halted } = await play(bytes, 700_000);
    expect(halted).toBe(false);
    expect(screen.drawn).toBeGreaterThan(16384);
    expect(new Set(screen.px).size).toBeGreaterThan(1);
  },
  30_000,
);

const PROGRAM = `
int answer; char letters[5]; short half;
int fib(int n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); }
void main() { answer = fib(12) * 1000 / 7 - 5 % 3; for (int i = 0; i < 5; i++) letters[i] = 'a' + i * i; half = -12345; while (1) { } }`;
test('a compiled program gets its sums right, and the memory map finds them', async () => {
  const made = compile(PROGRAM),
    { sim } = await play(made.bytes, 400_000),
    at = (name: string) => made.symbols.find((s) => s.name === name)!.addr;
  const file = gunzipSync(readFileSync('public/chip/layout.bin.gz')),
    map = new MemoryMap(chip, new Layout(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer));
  const byte = (a: number) => sim.ram[map.simByte(a)],
    word = (a: number, n: number) => Array.from({ length: n }, (_, i) => byte(a + i) * 256 ** i).reduce((x, y) => x + y);
  expect(word(at('answer'), 4)).toBe(Math.trunc((144 * 1000) / 7) - 2);
  expect(String.fromCharCode(...[0, 1, 2, 3, 4].map((i) => byte(at('letters') + i)))).toBe('abejq');
  expect(word(at('half'), 2)).toBe(65536 - 12345);
});

test('names, constants and starting values behave as they do in C', async () => {
  const made = compile(`
int out[12];
int add(int A, int B) { return A + B; }               // A and B are also names of buttons
int five() { const int n = 5; return n; }
int count() { int n = 3; n = n + 4; return n; }        // not the same n
void dirty() { int junk[16]; for (int i = 0; i < 16; i++) junk[i] = -1; out[11] += junk[3]; }
void main() {
  out[0] = add(2, 3); out[1] = five() * 10 + count();
  dirty(); { int a[8] = { 7 }; int s = 0; for (int i = 0; i < 8; i++) s += a[i]; out[2] = s; }
  dirty(); { char w[6] = "hey"; out[3] = w[0] + w[2] * 256 + w[3] + w[4] + w[5]; }
  dirty(); { short g[2][3] = { { 1 }, { 2, 3 } }; out[4] = g[0][0] + g[0][1] * 10 + g[1][0] * 100 + g[1][1] * 1000 + g[1][2]; }
  { const int A = 40; { int A = 2; out[5] = A; } out[6] = A; }
  while (1) { }
}`),
    { sim } = await play(made.bytes, 400_000),
    file = gunzipSync(readFileSync('public/chip/layout.bin.gz')),
    map = new MemoryMap(chip, new Layout(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer));
  const a = made.symbols.find((s) => s.name === 'out')!.addr;
  expect([0, 1, 2, 3, 4, 5, 6].map((i) => map.read(sim.ram, a + i * 4, 4))).toEqual([5, 57, 7, 104 + 121 * 256, 3201, 2, 40]);
});
test('a chain of little functions does not blow up', () => {
  let src = 'int f0(int x) { return x + 1; }\n';
  for (let i = 1; i < 24; i++) src += `int f${i}(int x) { return f${i - 1}(x) + f${i - 1}(x); }\n`;
  const t = performance.now();
  compile(`${src}int r; void main() { r = f23(1); }`);
  expect(performance.now() - t).toBeLessThan(1500);
});

test.each([
  ['void main() { x = 1; }', 1],
  ['void main() {\n  int a = ;\n}', 2],
  ['int f() { return 1; }', 0],
  ['const', 1],
  ['void main() { const int n; }', 1],
  ['void main() { int a[2] = { 1, 2, 3 }; }', 1],
])('mistakes are reported, not run: %s', (source, line) => {
  let caught: unknown;
  try {
    compile(source);
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(CompileError);
  if (line) expect((caught as CompileError).line).toBe(line);
});

test.each([
  'unsigned x;',
  'long x;',
  'float x;',
  'struct p { int x; };',
  'enum { A1 };',
  'typedef int num;',
  'static int x;',
  '#define N 4',
])('what this small C leaves out is explained: %s', (line) => {
  let caught: unknown;
  try {
    compile(`${line}\nvoid main() { }`);
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(CompileError);
  expect((caught as CompileError).line).toBe(1);
  expect((caught as CompileError).message).toMatch(/there is no .* here: \w+/);
});
