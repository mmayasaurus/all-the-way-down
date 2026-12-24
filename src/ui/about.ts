/** What is real, what is not, and whose shoulders this stands on. */
export function about(parent: HTMLElement): HTMLElement {
  const p = document.createElement('section');
  p.className = 'panel about';
  p.hidden = true;
  p.setAttribute('aria-label', 'About');
  p.innerHTML = `<h2>What is real here?</h2>
<p><b>The chip.</b> Turtle is a 32-bit RISC-V processor with 8 KB of memory, a painter and a sound maker, designed for this page. Open tools turned it into the layout you fly through, for a real 130-nanometre process. Nobody has made one.</p>
<p><b>The game.</b> It runs on the logic gates in that layout, all of them, a quarter of a million times a second. That is why cutting a transistor breaks it. There is one short cut: the memory blocks are kept as a list of bits, not worked out transistor by transistor.</p>
<p><b>The bits.</b> Lit wires really are at 1. Each memory cell shows the bit it holds. Slowed down, gates switch in the order and with the delays the layout tools worked out. Only the long wait at the end of each tick is skipped.</p>
<h2>And what is not?</h2>
<p>The console and its circuit board are made up. The colours are paint. Electrons are drawn as dots, slower and far fewer than the real thing, and atoms are neater than nature. And there is probably not a console inside each one.</p>
<h2>Keys</h2>
<p>The arrows play, with <b>Z</b> for the A button and <b>X</b> for B. <b>+</b> and <b>−</b> go down and up, <b>W A S D</b> look around once you are inside, and holding <b>R</b> rewinds.</p>
<p class="fine">Built with the SkyWater 130 process kit, OpenRAM, LibreLane, KLayout, three.js, CodeMirror and Recursive. The pad ring follows lai3d’s suanpan. In the footsteps of Visual 6502. <a href="https://github.com/mmayasaurus/all-the-way-down" target="_blank" rel="noopener">How it was made, and all the source</a></p>`;
  parent.append(p);
  return p;
}
