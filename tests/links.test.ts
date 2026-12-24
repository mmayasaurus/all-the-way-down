import { expect, test } from 'vitest';
import { format, parse } from '../src/app/links.ts';

test('a place and its damage survive being turned into a link', () => {
  const p = {
    at: { x: 210_064, y: 168_020, dist: 2.4e-5 },
    cuts: [
      [1234, 5],
      [998, 0],
    ] as [number, number][],
  };
  expect(format(p)).toBe('#at=1050.32,840.10,0.000024&cut=1234.5,998.0');
  expect(parse(format(p))).toEqual(p);
  expect(format({ cuts: [] })).toBe('');
  const q = { cuts: [[234, 1]] as [number, number][], game: 'fractal' };
  expect(format(q)).toBe('#game=fractal&cut=234.1');
  expect(parse(format(q))).toEqual(q);
});
test('a program can be sent together with a place and its damage', () => {
  expect(parse('#code=a-b_c&at=1050.32,840.10,0.000024&cut=1234.5')).toEqual({
    at: { x: 210_064, y: 168_020, dist: 2.4e-5 },
    cuts: [[1234, 5]],
  });
});
test.each(['', '#', '#code=abc', '#at=1,2', '#at=a,b,c', '#at=1,2,99', '#cut=1', '#cut=-1.2', '#cut=x.y', '#game=', '#game=<b>'])(
  'nonsense is ignored: %s',
  (h) => {
    expect(parse(h)).toBeUndefined();
  },
);
