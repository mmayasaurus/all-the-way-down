import blocks from './blocks.c?raw';
import bricks from './bricks.c?raw';
import burrow from './burrow.c?raw';
import dive from './dive.c?raw';
import fractal from './fractal.c?raw';
import hatchlings from './hatchlings.c?raw';
import hello from './hello.c?raw';
import life from './life.c?raw';

export interface Cart {
  id: string;
  title: string;
  source: string;
  /** label colours */ a: string;
  b: string;
  how: string;
}

export const CARTS: Cart[] = [
  { id: 'dive', title: 'Dive', source: dive, a: '#1d7fb4', b: '#33c3c9', how: 'Left and right steer. Down is faster.' },
  {
    id: 'burrow',
    title: 'Burrow',
    source: burrow,
    a: '#8a4527',
    b: '#e8894c',
    how: 'A maze in 3D. Arrows walk and turn, hold A for the map.',
  },
  { id: 'blocks', title: 'Blocks', source: blocks, a: '#4b3a94', b: '#d0589b', how: 'Left and right move, up turns, down drops.' },
  { id: 'bricks', title: 'Bricks', source: bricks, a: '#b3322f', b: '#f2a03a', how: 'Left and right move the bat. A serves.' },
  {
    id: 'hatchlings',
    title: 'Hatchlings',
    source: hatchlings,
    a: '#3f8b3b',
    b: '#d9c45a',
    how: 'Collect the eggs. Don’t tread on the queue.',
  },
  { id: 'life', title: 'Life', source: life, a: '#134d3d', b: '#4fc46a', how: 'A starts again, B builds a glider gun.' },
  { id: 'fractal', title: 'Fractal', source: fractal, a: '#0b2f7a', b: '#e98d2f', how: 'Arrows move, A goes in, B comes out.' },
  {
    id: 'hello',
    title: 'Hello',
    source: hello,
    a: '#2f8f7e',
    b: '#f7b63f',
    how: 'Fourteen lines of code. A good place to start your own.',
  },
];
