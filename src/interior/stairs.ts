import type { Vec } from '../map/types';

/**
 * Walkable stairwells. A stairs rect (local frame) runs along its long side from the near end
 * (low u or v) to a landing at the far end, split down the middle by a handrail into two lanes:
 * lane 0 climbs to the next floor, lane 1 goes down to the one below. Reaching the landing from a
 * lane moves you to that floor (the stairwell is in the same place on every floor, so you are on
 * its landing there and walk back out along either lane).
 */
export type R = [number, number, number, number];

/** Fraction of the run where the landing starts. */
export const LANDING = 0.78;
/** Fraction of the run where the steps start (an entry landing before the handrail splits the lanes). */
export const ENTRY = 0.22;
/** Wide enough for a handrail between two lanes a person fits through. */
export const RAILED_W = 1.6;

export interface StairGeo {
  along: boolean;
  len: number;
  wid: number;
}

export function stairGeo(r: R): StairGeo {
  const w = r[2] - r[0], h = r[3] - r[1];
  return { along: w >= h, len: Math.max(w, h), wid: Math.min(w, h) };
}

/** Where (u, v) is on the stairs: t 0 (near end) .. 1 (far end), and which lane. */
export function stairAt(r: R, u: number, v: number): { t: number; lane: 0 | 1; inside: boolean } {
  const g = stairGeo(r);
  const a = g.along ? u - r[0] : v - r[1];
  const c = g.along ? v - r[1] : u - r[0];
  const inside = u >= r[0] - 0.05 && u <= r[2] + 0.05 && v >= r[1] - 0.05 && v <= r[3] + 0.05;
  return { t: a / g.len, lane: c < g.wid / 2 ? 0 : 1, inside };
}

/** A local point on the stairs at run fraction t in a lane (lane centre), or the middle (lane -1). */
export function stairPoint(r: R, t: number, lane: 0 | 1 | -1): Vec {
  const g = stairGeo(r);
  const a = t * g.len;
  const c = lane === -1 ? g.wid / 2 : lane === 0 ? g.wid / 4 : (g.wid * 3) / 4;
  return g.along ? [r[0] + a, r[1] + c] : [r[0] + c, r[1] + a];
}
