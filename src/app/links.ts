import type { Atlas } from '../world/atlas.ts';
import type { Dive } from '../world/dive.ts';
import type { Rig } from '../world/rig.ts';

/**
 * The address bar remembers where you are and what you broke, so that both can be sent to somebody:
 *   #at=1050.32,840.1,2.4e-5    micrometres from the corner of the chip, and the distance in metres
 *   &cut=1234.5,998.0           placed cell and transistor
 *   &game=blocks                the cartridge, if it is not the one that is always there
 *   #code=...                   somebody's own program, instead of a cartridge; the rest may follow it
 */
export interface Place {
  at?: { x: number; y: number; dist: number };
  cuts: [number, number][];
  game?: string;
}

const UM = 200; // layout units per micrometre
export function parse(hash: string): Place | undefined {
  const q = new URLSearchParams(hash.slice(1)),
    at = q.get('at')?.split(',').map(Number),
    cut = q.get('cut');
  const cuts = (cut?.split(',') ?? [])
    .slice(0, 50)
    .map((c) => c.split('.').map(Number) as [number, number])
    .filter((c) => c.length === 2 && c.every((n) => Number.isInteger(n) && n >= 0));
  const place =
    at?.length === 3 && at.every(Number.isFinite) && at[2] > 1e-8 && at[2] < 1 ? { x: at[0] * UM, y: at[1] * UM, dist: at[2] } : undefined;
  const game = /^[a-z]{1,20}$/.exec(q.get('game') ?? '')?.[0];
  return place || cuts.length || game ? { at: place, cuts, ...(game && { game }) } : undefined;
}
export function format(p: Place): string {
  const parts: string[] = [];
  if (p.game) parts.push(`game=${p.game}`);
  if (p.at) parts.push(`at=${(p.at.x / UM).toFixed(2)},${(p.at.y / UM).toFixed(2)},${p.at.dist.toPrecision(2)}`);
  if (p.cuts.length) parts.push(`cut=${p.cuts.map((c) => c.join('.')).join(',')}`);
  return parts.length ? `#${parts.join('&')}` : '';
}

/** Keeps the address bar up to date, but only once the view has come to rest. */
export class Links {
  private still = 0;
  private was = '';
  private readonly rig: Rig;
  private readonly dive: Dive;
  private readonly atlas: Atlas;
  constructor(rig: Rig, dive: Dive, atlas: Atlas) {
    this.rig = rig;
    this.dive = dive;
    this.atlas = atlas;
  }

  /** A link to what is on show. */
  hash(cuts: [number, number][], game: string | undefined): string {
    const { rig } = this,
      inside = rig.dist < 2.5e-3 && rig.dist > 1e-8 && this.dive.onDie,
      [x, y] = this.atlas.here;
    return format({ at: inside ? { x, y, dist: rig.dist } : undefined, cuts, game });
  }
  /** The address has been cleared by somebody else. Write it again, even if nothing has changed. */
  forget(): void {
    this.was = '';
    this.still = 0;
  }
  update(dt: number, cuts: [number, number][], game: string | undefined): void {
    const code = /^#code=[\w-]+/.exec(location.hash)?.[0],
      place = this.hash(cuts, game),
      now = code ? code + place.replace('#', '&') : place;
    if (now !== this.was) {
      this.was = now;
      this.still = 0;
      return;
    }
    this.still += dt;
    if (this.still < 0.8 || this.still - dt >= 0.8) return;
    if (location.hash !== now) history.replaceState(null, '', now || location.pathname + location.search);
  }
}
