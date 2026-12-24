import type { MemoryMap } from '../data/memory.ts';
import type { SimFrame } from '../sim/messages.ts';

/** Writes a variable's live 1s and 0s over the memory cells that hold them. */
export class BitMarks {
  private readonly layer = document.createElement('div');
  private marks: { el: HTMLElement; x: number; y: number; byte: number; bit: number; was: number }[] = [];
  private readonly memory: MemoryMap;
  constructor(parent: HTMLElement, memory: MemoryMap) {
    this.memory = memory;
    this.layer.className = 'bits';
    parent.append(this.layer);
  }
  /** Returns the middle of the lowest byte, which is where small numbers live. */
  show(address: number, size: number): { x: number; y: number } {
    this.clear();
    for (let b = 0; b < size * 8; b++) {
      const s = this.memory.spot(address * 8 + b),
        el = document.createElement('i');
      this.layer.append(el);
      this.marks.push({ el, x: s.x, y: s.y, byte: this.memory.simByte(address + (b >> 3)), bit: b & 7, was: -1 });
    }
    return { x: (this.marks[0].x + this.marks[7].x) / 2, y: this.marks[0].y };
  }
  clear(): void {
    this.layer.replaceChildren();
    this.marks = [];
  }
  update(f: SimFrame, project: (x: number, y: number) => { x: number; y: number } | undefined, near: boolean): void {
    this.layer.style.opacity = near ? '1' : '0';
    if (!near) return;
    for (const m of this.marks) {
      const p = project(m.x, m.y);
      m.el.style.display = p ? '' : 'none';
      if (!p) continue;
      m.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
      const v = (f.ram[m.byte] >> m.bit) & 1;
      if (v !== m.was) {
        m.was = v;
        m.el.textContent = String(v);
        m.el.classList.toggle('one', v === 1);
      }
    }
  }
}
