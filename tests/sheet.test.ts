import { expect, test } from 'vitest';
import { compile } from '../src/lang/index.ts';
import { SHEET, SHIP } from '../src/ui/sheet.ts';

test.each(SHEET.flatMap(([, lines]) => lines.map(([code]) => code)))('the cheat sheet is right about %s', (code) => {
  expect(compile(`${SHIP}\nint x, y, score;\nint main() { while (1) { ${code} wait(1); } }`).bytes.length).toBeGreaterThan(20);
});
