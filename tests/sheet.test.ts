import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { compile } from '../src/lang/index.ts';
import type { Chip } from '../src/sim/chip.ts';
import { GateSim } from '../src/sim/gatesim.ts';
import { Machine } from '../src/sim/machine.ts';
import { SHEET, SHIP } from '../src/ui/sheet.ts';

test.each(SHEET.flatMap(([, lines]) => lines.map(([code]) => code)))('the cheat sheet is right about %s', (code) => {
  expect(compile(`${SHIP}\nint x, y, score;\nint main() { while (1) { ${code} wait(1); } }`).bytes.length).toBeGreaterThan(20);
});

test('the sprite on the cheat sheet comes out as it is drawn there', async () => {
  const line = SHEET.flatMap(([, l]) => l).find(([c]) => c.startsWith('draw('))![0],
    rows = [...SHIP.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const m = new Machine(await GateSim.create(JSON.parse(readFileSync('public/chip/logic.json', 'utf8')) as Chip));
  m.boot(compile(`${SHIP}\nvoid main() { cls(2); ${line} while (1) wait(1); }`).bytes, () => -1);
  for (let i = 0; i < 400_000; i++) m.tick();
  const seen = Array.from({ length: 12 }, (_, y) =>
    Array.from({ length: 12 }, (_, x) => m.picture[(58 + y) * 128 + 58 + x].toString(16)).join(''),
  );
  const want = Array.from({ length: 12 }, (_, y) =>
    Array.from({ length: 12 }, (_, x) => {
      const c = rows[y - 2]?.[x - 2] ?? '.';
      return c === '.' ? '2' : c;
    }).join(''),
  );
  expect(seen).toEqual(want);
}, 30_000);
