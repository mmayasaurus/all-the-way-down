import { DEFAULT_PALETTE } from '../sim/devices.ts';

/** Everything a program can do, on one page. Each line is real code: tests/sheet.test.ts compiles them all. */
export const SHEET: [string, [code: string, what: string][]][] = [
  [
    'Draw',
    [
      ['cls(NAVY);', 'Paint the whole screen. It is 128 by 128 dots, and 0, 0 is the top left.'],
      ['rect(10, 20, 30, 8, RED);', 'x, y, width, height, colour.'],
      ['dot(64, 64, WHITE);', 'A single dot.'],
      ['draw(60, 60, 8, 4, SHIP);', 'x, y, width, height and a sprite, like the one below. Make the width a multiple of 8.'],
      ['text(10, 10, "HELLO", WHITE);', 'Letters are 8 dots high, and each takes 5 across.'],
      ['number(120, 10, score, YELLOW);', 'x is where the last digit goes.'],
      ['palette(RED, 0xf80);', 'Mix a colour again: red, green and blue, from 0 to f.'],
    ],
  ],
  [
    'Play',
    [
      ['if (keys() & LEFT) x--;', 'There are LEFT, RIGHT, UP, DOWN, A, B, START and SELECT.'],
      ['wait(1);', 'Wait for the next picture. There are 60 a second, so end your loop with this.'],
      ['x = random(6);', 'Anything from 0 to 5.'],
      ['y = 64 + (sin(time()) >> 3);', 'A full turn is 256 steps, and sin runs from −256 to 256.'],
      ['x = max(0, min(x, 120));', 'And abs().'],
    ],
  ],
  [
    'Make a noise',
    [
      ['note(0, 0x49);', 'On voice 0 or 1, octave 4, semitone 9: concert A. note(0, 0) is silence.'],
      ['tone(1, 700);', 'The speaker flips about every 700 ticks. Smaller is higher, and 0 is silence.'],
      ['noise(200);', 'A crash, on voice 1.'],
    ],
  ],
];
export const SHIP = 'sprite SHIP = {\n  "...77...",\n  "..7777..",\n  "77cccc77",\n  "7......7" };';
const COLOURS = [
  'NIGHT',
  'NAVY',
  'PLUM',
  'GREEN',
  'BROWN',
  'GREY',
  'SILVER',
  'WHITE',
  'RED',
  'ORANGE',
  'YELLOW',
  'LIME',
  'SKY',
  'SLATE',
  'PINK',
  'PEACH',
];

export function sheet(): HTMLElement {
  const root = document.createElement('div');
  root.className = 'sheet';
  root.hidden = true;
  root.tabIndex = 0;
  const add = (tag: string, text: string, to: HTMLElement = root) => {
    const e = document.createElement(tag);
    e.textContent = text;
    to.append(e);
    return e;
  };
  add(
    'p',
    'It is C, but a small one: int, short, char, arrays, pointers and functions. There are no fractions, no structs and no #define. The program, its pictures and its variables have 8 KB between them. Start with main(), and change a line to see it run.',
  );
  for (const [title, lines] of SHEET) {
    add('h4', title);
    const dl = add('dl', '');
    for (const [code, what] of lines) {
      add('dt', code, dl);
      add('dd', what, dl);
    }
  }
  add('h4', 'Sprites');
  add('p', 'One digit for each dot, from 1 to f. A full stop is see-through, and so is 0.');
  add('pre', SHIP);
  add('h4', 'Colours');
  const list = add('ol', '');
  COLOURS.forEach((name, i) => {
    const li = add('li', '', list),
      c = DEFAULT_PALETTE[i];
    add('i', i.toString(16), li).style.background = `rgb(${(c >> 8) * 17} ${((c >> 4) & 15) * 17} ${(c & 15) * 17})`;
    if (i > 5 && i !== 13 && i !== 8) li.classList.add('light');
    li.append(name);
  });
  add('h4', 'Good to know');
  add(
    'p',
    'The chip can multiply but not divide. / and % work, but they are done by hand, one digit at a time, so keep them out of the way of anything in a hurry. A shift is instant.',
  );
  return root;
}
