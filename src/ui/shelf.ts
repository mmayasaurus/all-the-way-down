import { CARTS, type Cart } from '../games/index.ts';

/** The shelf of cartridges. */
export class Shelf {
  readonly panel = document.createElement('section');
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly how = document.createElement('p');

  constructor(parent: HTMLElement, pick: (c: Cart) => void, write: () => void) {
    this.panel.className = 'panel shelf'; this.panel.hidden = true; this.panel.setAttribute('aria-label', 'Games');
    const h = document.createElement('h3'); h.textContent = 'Pick a cartridge';
    const rack = document.createElement('div'); rack.className = 'rack';
    for (const c of CARTS) {
      const b = document.createElement('button'); b.className = 'cart'; b.style.setProperty('--a', c.a); b.style.setProperty('--b', c.b);
      const label = document.createElement('span'); label.textContent = c.title; b.append(label);
      b.addEventListener('click', () => pick(c)); this.buttons.set(c.id, b); rack.append(b);
    }
    const own = document.createElement('button'); own.className = 'cart own'; const s = document.createElement('span'); s.textContent = 'Write one'; own.append(s); own.addEventListener('click', write); rack.append(own);
    this.panel.append(h, rack, this.how); parent.append(this.panel);
  }
  show(on: boolean): void { this.panel.hidden = !on; }
  mark(c: { id: string; how: string }): void { for (const [id, b] of this.buttons) b.classList.toggle('in', id === c.id); this.how.textContent = c.how; }
}
