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
  const sim = await GateSim.create(chip), cart = Cartridge.fromProgram(bytes), screen = new Screen(); let halted = false;
  for (let c = 0; c < clocks && !halted; c++) {
    if (c === 8) sim.nets[sim.rstNet] = 1;
    const p = sim.step(); screen.step(p & 3, (p >> 2) & 255); halted = ((p >> 15) & 1) === 1;
    sim.nets[sim.misoNet] = cart.step((p >> 12) & 1, (p >> 13) & 1, (p >> 14) & 1);
  }
  return { sim, screen, halted };
}

const games = readdirSync('src/games').filter((f) => f.endsWith('.c'));
test.each(games)('%s compiles, starts and keeps drawing', async (f) => {
  const { bytes } = compile(readFileSync(`src/games/${f}`, 'utf8')); expect(bytes.length).toBeLessThan(8192);
  const { screen, halted } = await play(bytes, 700_000);
  expect(halted).toBe(false); expect(screen.drawn).toBeGreaterThan(16384); expect(new Set(screen.px).size).toBeGreaterThan(1);
}, 30_000);

const PROGRAM = `
int answer; char letters[5]; short half;
int fib(int n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); }
void main() { answer = fib(12) * 1000 / 7 - 5 % 3; for (int i = 0; i < 5; i++) letters[i] = 'a' + i * i; half = -12345; while (1) { } }`;
test('a compiled program gets its sums right, and the memory map finds them', async () => {
  const made = compile(PROGRAM), { sim } = await play(made.bytes, 400_000), at = (name: string) => made.symbols.find((s) => s.name === name)!.addr;
  const file = gunzipSync(readFileSync('public/chip/layout.bin.gz')), map = new MemoryMap(chip, new Layout(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer));
  const byte = (a: number) => sim.ram[map.simByte(a)], word = (a: number, n: number) => Array.from({ length: n }, (_, i) => byte(a + i) * 256 ** i).reduce((x, y) => x + y);
  expect(word(at('answer'), 4)).toBe(Math.trunc((144 * 1000) / 7) - 2);
  expect(String.fromCharCode(...[0, 1, 2, 3, 4].map((i) => byte(at('letters') + i)))).toBe('abejq');
  expect(word(at('half'), 2)).toBe(65536 - 12345);
});

test.each([['void main() { x = 1; }', 1], ['void main() {\n  int a = ;\n}', 2], ['int f() { return 1; }', 0]])('mistakes are reported, not run: %s', (source, line) => {
  let caught: unknown; try { compile(source); } catch (e) { caught = e; }
  expect(caught).toBeInstanceOf(CompileError); if (line) expect((caught as CompileError).line).toBe(line);
});
