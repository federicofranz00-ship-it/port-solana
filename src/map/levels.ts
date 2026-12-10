import { Polyline, dist, segDist } from './geom';
import type { Vec } from './types';

/**
 * Elevated roads. Highways run on decks (level 1) over the ground (level 0); ramps climb from one
 * to the other. Cars and people carry a level: things on different levels never touch, and the
 * deck is drawn above everything on the ground.
 *
 * A ramp's elevation e goes from 0 at its ground end to 1 at its deck end. Going up, a body
 * switches to level 1 at e > UP_AT; going down it drops to level 0 at e < DOWN_AT. Above
 * EMBANK_AT the ramp sits on a solid embankment that ground traffic can't enter, so nothing on
 * the ground is ever under the high part of a ramp.
 */
export const UP_AT = 0.25;
export const DOWN_AT = 0.2;
export const EMBANK_AT = 0.35;
/** Ramp railings (level 1) start here. */
export const RAIL_AT = 0.2;

/** Level of a lane at arc length s (0 for ground lanes). */
export function laneLevel(lane: { elev?: [number, number]; line: Polyline }, s: number): 0 | 1 {
  if (!lane.elev) return 0;
  const k = lane.line.length > 0 ? Math.max(0, Math.min(1, s / lane.line.length)) : 0;
  return lane.elev[0] + (lane.elev[1] - lane.elev[0]) * k > UP_AT ? 1 : 0;
}

export interface Elevation {
  /** Deck corridors: centre-line segments with a half width (m). */
  decks: { a: Vec; b: Vec; hw: number }[];
  /** Deck areas around elevated junctions. */
  discs: { c: Vec; r: number }[];
  /** Ramps, centre line from the ground end to the deck end. */
  ramps: { line: Polyline; hw: number }[];
  /** Railings on the decks and ramps (collide only with level-1 bodies). */
  rails: Vec[][];
  /** Solid ramp embankments (collide only with level-0 bodies). */
  embank: Vec[][];
  /** Deck pillars on the ground. */
  pillars: Vec[];
}

export function emptyElevation(): Elevation {
  return { decks: [], discs: [], ramps: [], rails: [], embank: [], pillars: [] };
}

const CELL = 64;

export class LevelIndex {
  private decks = new Map<string, number[]>();
  private discs = new Map<string, number[]>();
  private ramps = new Map<string, number[]>();
  readonly any: boolean;

  constructor(readonly elev: Elevation) {
    elev.decks.forEach((d, i) => this.add(this.decks, i, Math.min(d.a[0], d.b[0]) - d.hw, Math.min(d.a[1], d.b[1]) - d.hw, Math.max(d.a[0], d.b[0]) + d.hw, Math.max(d.a[1], d.b[1]) + d.hw));
    elev.discs.forEach((d, i) => this.add(this.discs, i, d.c[0] - d.r, d.c[1] - d.r, d.c[0] + d.r, d.c[1] + d.r));
    elev.ramps.forEach((r, i) => {
      for (let k = 1; k < r.line.pts.length; k++) {
        const a = r.line.pts[k - 1], b = r.line.pts[k];
        this.add(this.ramps, i, Math.min(a[0], b[0]) - r.hw, Math.min(a[1], b[1]) - r.hw, Math.max(a[0], b[0]) + r.hw, Math.max(a[1], b[1]) + r.hw);
      }
    });
    this.any = elev.decks.length + elev.ramps.length > 0;
  }

  private add(m: Map<string, number[]>, i: number, x0: number, y0: number, x1: number, y1: number): void {
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++)
      for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++) {
        const k = `${x},${y}`;
        const l = m.get(k);
        if (!l) m.set(k, [i]);
        else if (l[l.length - 1] !== i) l.push(i);
      }
  }

  private cell(m: Map<string, number[]>, p: Vec): number[] {
    return m.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? [];
  }

  /** On a deck corridor or elevated junction (not ramps). */
  deckAt(p: Vec, margin = 0): boolean {
    if (!this.any) return false;
    for (const i of this.cell(this.decks, p)) {
      const d = this.elev.decks[i];
      if (segDist(p, d.a, d.b) < d.hw + margin) return true;
    }
    for (const i of this.cell(this.discs, p)) {
      const d = this.elev.discs[i];
      if (dist(p, d.c) < d.r + margin) return true;
    }
    return false;
  }

  /** Elevation 0..1 if the point is on a ramp. */
  rampAt(p: Vec, margin = 0): number | null {
    if (!this.any) return null;
    let best: number | null = null;
    let bd = Infinity;
    for (const i of this.cell(this.ramps, p)) {
      const r = this.elev.ramps[i];
      const { s, d } = r.line.project(p);
      if (d < r.hw + margin && d < bd && s > 0.5 && s < r.line.length - 0.5) {
        bd = d;
        best = s / r.line.length;
      }
    }
    return best;
  }

  /** Under a drawn deck (deck corridors, junctions, and the drawn part of ramps). */
  covered(p: Vec, margin = 0): boolean {
    if (this.deckAt(p, margin)) return true;
    const e = this.rampAt(p, margin);
    return e !== null && e >= 0.28;
  }

  /** The level a body at p should be on, given the level it is on now. */
  next(cur: 0 | 1, p: Vec): 0 | 1 {
    if (!this.any) return 0;
    const e = this.rampAt(p, 0.6);
    if (e !== null) {
      if (cur === 0 && e > UP_AT) return 1;
      if (cur === 1 && e < DOWN_AT) return 0;
      return cur;
    }
    if (this.deckAt(p, 0.8)) return cur;
    return 0;
  }
}

/** Uniform-grid hash of segments with a clearance (used for placement checks). */
export class SegHash {
  private cells = new Map<string, { a: Vec; b: Vec; clear: number }[]>();
  constructor(private size = 48) {}
  add(a: Vec, b: Vec, clear: number): void {
    const S = this.size;
    for (let x = Math.floor((Math.min(a[0], b[0]) - clear) / S); x <= Math.floor((Math.max(a[0], b[0]) + clear) / S); x++)
      for (let y = Math.floor((Math.min(a[1], b[1]) - clear) / S); y <= Math.floor((Math.max(a[1], b[1]) + clear) / S); y++) {
        const k = `${x},${y}`;
        let l = this.cells.get(k);
        if (!l) this.cells.set(k, (l = []));
        l.push({ a, b, clear });
      }
  }
  /** True if p is within a segment's clearance (+ margin). */
  hit(p: Vec, margin = 0): boolean {
    for (const s of this.cells.get(`${Math.floor(p[0] / this.size)},${Math.floor(p[1] / this.size)}`) ?? []) if (segDist(p, s.a, s.b) < s.clear + margin) return true;
    return false;
  }
}
