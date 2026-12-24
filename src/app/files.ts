import type { Chip } from '../sim/chip.ts';

async function grab(path: string): Promise<Response> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`could not load ${path} (${r.status})`);
  return r;
}
/** The layout is squeezed for the trip. Some servers unsqueeze it on the way, so look before you leap. */
async function unpack(r: Response): Promise<ArrayBuffer> {
  const b = await r.arrayBuffer(),
    h = new Uint8Array(b, 0, 2);
  return h[0] === 0x1f && h[1] === 0x8b
    ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    : b;
}

/** Everything that came out of the finished chip. */
export async function loadChip(): Promise<{ chip: Chip; layout: ArrayBuffer; delay: ArrayBuffer }> {
  const [chip, layout, delay] = await Promise.all([
    grab('chip/logic.json').then((r) => r.json() as Promise<Chip>),
    grab('chip/layout.bin.gz').then(unpack),
    grab('chip/delay.bin').then((r) => r.arrayBuffer()),
    // Lettering on the console is drawn with this typeface. If it will not come, another will do.
    ...[600, 900].map((w) => document.fonts.load(`${w} 40px "Recursive Variable"`).catch(() => [])),
  ]);
  return { chip, layout, delay };
}
/** Transistors known to make a visible mess when cut: [placed cell, transistor]. Found by scripts/breaks.ts. */
export async function loadLively(): Promise<[number, number][]> {
  return (await grab('chip/lively.json')).json() as Promise<[number, number][]>;
}
