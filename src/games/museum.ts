/**
 * The best of the broken consoles that `scripts/breaks.ts` came across, and of 384 more with one cut somewhere in the
 * adder or the multiplier. Each is a cartridge and one transistor: [placed cell, transistor], as in a link.
 * The pictures are made by `scripts/museum.ts`, from the same gates.
 */
export interface Exhibit {
  cart: string;
  cut: [number, number];
  title: string;
  what: string;
  /** seconds of good health first */ wait: number;
  /** seconds from the cut to the picture */ shot: number;
}

const SUM =
  'This should be the Mandelbrot set. Every dot is up to forty rounds of multiplying and adding, so one small mistake has plenty of time to grow.';
export const GAMES: Exhibit[] = [
  {
    cart: 'dive',
    cut: [38793, 0],
    title: 'Totem poles',
    wait: 2.5,
    shot: 1.5,
    what: 'Every picture is now 32 rows too tall, and shows whatever is stored after it in memory. Under each P there is a Q, an R, an S and a T.',
  },
  {
    cart: 'dive',
    cut: [39149, 5],
    title: 'The longest turtle',
    wait: 2.5,
    shot: 9,
    what: 'It gets longer the longer you watch. So do the jellyfish.',
  },
  {
    cart: 'dive',
    cut: [3420, 0],
    title: 'Stalactites',
    wait: 2.5,
    shot: 6,
    what: 'The jellyfish drip, the starfish run, and there is a ghost up among the letters.',
  },
  {
    cart: 'dive',
    cut: [3584, 5],
    title: 'PNEOO = PO GEVE',
    wait: 2.5,
    shot: 12,
    what: 'The shell goes first. Then the words, then the colours. Give it a quarter of a minute.',
  },
  {
    cart: 'blocks',
    cut: [38869, 0],
    title: 'QAMPE',
    wait: 2.5,
    shot: 10,
    what: 'Every letter has lost the digit that is worth 2, so S is Q, C is A and R is P. The blocks have not noticed.',
  },
  {
    cart: 'blocks',
    cut: [30054, 16],
    title: 'Hanging by a thread',
    wait: 2.5,
    shot: 10,
    what: 'Every block that falls leaves a line behind it, all the way down.',
  },
  {
    cart: 'bricks',
    cut: [30141, 1],
    title: 'A ball with a past',
    wait: 2.5,
    shot: 3.4,
    what: 'It leaves a mark everywhere it has been. This is also LETEL 1.',
  },
  {
    cart: 'bricks',
    cut: [37813, 0],
    title: 'Ink',
    wait: 2.5,
    shot: 12,
    what: 'The ball wipes itself away as it goes, but in the wrong colour.',
  },
  {
    cart: 'hatchlings',
    cut: [1723, 3],
    title: 'Easter',
    wait: 2.5,
    shot: 10,
    what: 'Eggs and crabs by the bucket, and all of them in one corner.',
  },
  {
    cart: 'life',
    cut: [540, 3],
    title: 'The carpet',
    wait: 2.5,
    shot: 3,
    what: 'Life is supposed to look like pond scum. It has taken up weaving.',
  },
  {
    cart: 'life',
    cut: [3449, 2],
    title: 'Disco',
    wait: 2.5,
    shot: 8,
    what: 'The night will not settle on a colour. Nor will anything that lives in it.',
  },
  {
    cart: 'burrow',
    cut: [2357, 0],
    title: 'Picket fence',
    wait: 2.5,
    shot: 5,
    what: 'Every other strip of wall is somewhere else. The maze is still all there, if you can find your way round it.',
  },
];
export const SUMS: Exhibit[] = [
  { cart: 'fractal', cut: [38311, 3], title: 'Ripples', wait: 1.6, shot: 26, what: SUM },
  { cart: 'fractal', cut: [236, 3], title: 'A slice missing', wait: 1.6, shot: 26, what: SUM },
  { cart: 'fractal', cut: [46007, 0], title: 'Wood grain', wait: 1.6, shot: 19, what: SUM },
  { cart: 'fractal', cut: [37331, 0], title: 'The lost quarter', wait: 1.6, shot: 26, what: SUM },
  { cart: 'fractal', cut: [38937, 1], title: 'Echoes', wait: 1.6, shot: 26, what: SUM },
  { cart: 'fractal', cut: [39604, 2], title: 'Ribbons', wait: 1.6, shot: 13, what: SUM },
  { cart: 'fractal', cut: [234, 1], title: 'Butterfly', wait: 1.6, shot: 26, what: SUM },
  { cart: 'fractal', cut: [1222, 2], title: 'Dust', wait: 1.6, shot: 26, what: SUM },
  { cart: 'fractal', cut: [385, 3], title: 'Shivers', wait: 1.6, shot: 26, what: SUM },
  { cart: 'fractal', cut: [1035, 7], title: 'Contour lines', wait: 1.6, shot: 20, what: SUM },
  { cart: 'fractal', cut: [105, 1], title: 'Behind the curtain', wait: 1.6, shot: 20, what: SUM },
  { cart: 'fractal', cut: [39621, 0], title: 'Blushing', wait: 1.6, shot: 22, what: 'Nearly every sum came out right. The paint did not.' },
];
/** In the order of the pictures in `public/museum.png`, six to a row. */
export const EXHIBITS = [...GAMES, ...SUMS];
