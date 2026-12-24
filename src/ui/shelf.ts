import { CARTS, type Cart } from '../games/index.ts';

/** The shelf of cartridges. */
export class Shelf {
  readonly panel = document.createElement('section');
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly how = document.createElement('p');
  private readonly pick: (c: Cart) => void;
  private readonly write = document.createElement('button');

  constructor(parent: HTMLElement, pick: (c: Cart) => void, write: () => void) {
    this.pick = pick;
    this.panel.className = 'panel shelf';
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', 'Games');
    const h = document.createElement('h2');
    h.textContent = 'Pick a cartridge';
    const rack = document.createElement('div');
    rack.className = 'rack';
    for (const c of CARTS) rack.append(this.button(c));
    const own = this.write,
      s = document.createElement('span');
    own.className = 'cart own';
    s.textContent = 'Write one';
    own.append(s);
    own.addEventListener('click', write);
    rack.append(own);
    this.panel.append(h, rack, this.how);
    parent.append(this.panel);
  }
  private button(c: Cart): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = 'cart';
    b.style.setProperty('--a', c.a);
    b.style.setProperty('--b', c.b);
    const label = document.createElement('span');
    label.textContent = c.title;
    b.append(label);
    b.addEventListener('click', () => this.pick(c));
    this.buttons.set(c.id, b);
    return b;
  }
  /** The visitor's own program gets a place on the shelf, so that it is still there after a game of something else. */
  keep(c: Cart): void {
    const old = this.buttons.get(c.id),
      b = this.button(c);
    if (old) old.replaceWith(b);
    else this.write.before(b);
  }
  show(on: boolean): void {
    this.panel.hidden = !on;
  }
  mark(c: { id: string; how: string }): void {
    for (const [id, b] of this.buttons) b.classList.toggle('in', id === c.id);
    this.how.textContent = c.how;
  }
}
