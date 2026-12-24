/** Two questions, two guided tours. */
export type Trip = 'dot' | 'press';
const TRIPS: [Trip, string, string][] = [
  ['dot', 'Where does a dot get its colour?', 'From one dot on the screen, down a wire, to the transistor behind it.'],
  ['press', 'What happens when you press a button?', 'Two consoles, one finger. Follow the difference until it is all over the chip.'],
];

export class Trips {
  readonly panel = document.createElement('section');
  constructor(parent: HTMLElement, pick: (t: Trip) => void) {
    this.panel.className = 'panel trips';
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', 'Tours');
    const h = document.createElement('h2');
    h.textContent = 'Where to?';
    this.panel.append(h);
    for (const [id, title, body] of TRIPS) {
      const b = document.createElement('button'),
        t = document.createElement('b'),
        s = document.createElement('span');
      t.textContent = title;
      s.textContent = body;
      b.dataset.trip = id;
      b.append(t, s);
      b.addEventListener('click', () => {
        this.show(false);
        pick(id);
      });
      this.panel.append(b);
    }
    parent.append(this.panel);
  }
  show(on: boolean): void {
    this.panel.hidden = !on;
    if (on) this.panel.querySelector('button')?.focus({ preventScroll: true });
  }
}
