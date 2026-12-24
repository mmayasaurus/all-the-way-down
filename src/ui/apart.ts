import type { SimFrame } from '../sim/messages.ts';

type Other = NonNullable<SimFrame['other']>;
const n = (k: number) => `<b>${k.toLocaleString('en')}</b>`;

/** How far apart two consoles are, in words. */
export function apart(other: Other): string {
  let wires = 0,
    bits = 0;
  for (const v of other.odd) if (v) wires++;
  for (let v of other.ram) for (; v; v &= v - 1) bits++;
  if (!wires && !bits) return 'Nothing differs';
  const w = wires ? `${n(wires)} ${wires === 1 ? 'wire' : 'wires'}` : '',
    b = bits ? `${n(bits)} ${bits === 1 ? 'bit' : 'bits'} of memory` : '';
  return `${[w, b].filter(Boolean).join(' and ')} ${wires + bits === 1 ? 'differs' : 'differ'}`;
}
