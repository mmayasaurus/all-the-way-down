import { CARTS } from '../games/index.ts';
import { EXHIBITS, type Exhibit, GAMES, SUMS } from '../games/museum.ts';

/** Two rooms of broken consoles. Every picture is a game and one cut transistor; pick one and it happens again. */
export class Museum {
  readonly root = document.createElement('div');
  private readonly frames: HTMLButtonElement[] = [];
  private hung = false;

  constructor(pick: (e: Exhibit) => void, leave: () => void) {
    this.root.className = 'museum';
    this.root.hidden = true;
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') => {
      const e = document.createElement(tag);
      e.className = cls;
      e.textContent = text;
      return e;
    };
    const head = make('div', 'head'),
      out = make('button', 'way-out', 'Leave');
    out.addEventListener('click', leave);
    head.append(make('h3', '', 'The museum of broken consoles'), out);
    const rooms = make('div', 'rooms');
    const room = (title: string, about: string, list: Exhibit[]) => {
      const wall = make('div', 'wall');
      for (const e of list) {
        const b = make('button', 'frame'),
          pic = make('span', 'pic'),
          i = EXHIBITS.indexOf(e),
          rows = Math.ceil(EXHIBITS.length / 6);
        pic.style.backgroundPosition = `${(i % 6) * 20}% ${(Math.floor(i / 6) / (rows - 1)) * 100}%`;
        pic.style.backgroundSize = `600% ${rows * 100}%`;
        b.append(pic, make('span', 'label', e.title));
        b.setAttribute('aria-label', `${e.title}, ${CARTS.find((c) => c.id === e.cart)?.title ?? ''}`);
        b.addEventListener('click', () => pick(e));
        wall.append(b);
        this.frames.push(b);
      }
      rooms.append(make('h4', '', title), make('p', '', about), wall);
    };
    room('Games gone wrong', 'One transistor out of 765,382 is cut in each.', GAMES);
    room(
      'One sum, wrong in twelve ways',
      'The Mandelbrot set, drawn by chips with a single cut in the part that does the arithmetic.',
      SUMS,
    );
    this.root.append(head, rooms);
  }
  show(on: boolean): void {
    this.root.hidden = !on;
    if (!on) return;
    if (!this.hung) {
      this.hung = true;
      this.root.style.setProperty('--pictures', `url("${new URL('museum.png', document.baseURI).href}")`);
    }
    this.frames[0].focus({ preventScroll: true });
  }
}
