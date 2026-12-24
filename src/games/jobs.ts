import MORE from './jobs.json';

/** Work for the repair shop: broken consoles, each with one transistor cut, roughly from easy to hard. All of them are fair: see `scripts/jobs.ts`. */
export interface Job {
  cart: string;
  cut: [number, number];
  /** what the customer says */ says: string;
}

const FIRST: Job[] = [
  { cart: 'dive', cut: [39149, 5], says: 'My turtle keeps getting longer.' },
  { cart: 'blocks', cut: [38869, 0], says: 'It says QAMPE. What is QAMPE?' },
  { cart: 'dive', cut: [3420, 0], says: 'The jellyfish are dripping.' },
  { cart: 'life', cut: [3449, 2], says: 'It cannot make up its mind about the colour.' },
  { cart: 'fractal', cut: [234, 1], says: 'I ordered the Mandelbrot set. This is a butterfly.' },
  { cart: 'bricks', cut: [37813, 0], says: 'The ball is wiping its feet on everything.' },
  { cart: 'dive', cut: [38793, 0], says: 'There is something standing under my turtle.' },
  { cart: 'life', cut: [540, 3], says: 'It is meant to look alive. It looks like a rug.' },
  { cart: 'dive', cut: [3584, 5], says: 'First the shell went. Then the words.' },
  { cart: 'fractal', cut: [236, 3], says: 'Somebody has had a slice of it.' },
  { cart: 'burrow', cut: [2357, 0], says: 'There is a fence in my maze.' },
  { cart: 'hatchlings', cut: [1723, 3], says: 'It rains eggs, but only in one corner.' },
  { cart: 'fractal', cut: [37331, 0], says: 'A quarter of it never arrived.' },
];
/** What people say when they do not want to say what happened. */
const EXCUSES = [
  'It worked yesterday.',
  'I have not touched it.',
  'My brother says it was like that.',
  'I only dropped it once.',
  'Is it supposed to do that?',
  'I tried switching it off and on again.',
  'The cat sat on it.',
  'It is not right, but I cannot say why.',
  'It fell in the bath. Only for a second.',
  'I was just looking at it.',
  'It makes a funny picture now.',
];

export const JOBS: Job[] = [
  ...FIRST,
  ...(MORE as [number, number][]).map((cut, i) => ({ cart: 'dive', cut, says: EXCUSES[i % EXCUSES.length] })),
];
/** Seconds that a game runs in good health before it goes wrong. */
export const WAIT = 2.5;
