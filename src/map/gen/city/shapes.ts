import type { BuildingType, Vec } from '../../types';

/**
 * Building footprints with more interesting outlines than a box: L and T shapes, U-shaped
 * courtyard blocks, houses with an attached garage stepped forward, motels round a car park,
 * towers with notched corners. All right-angled, so interiors and roofs can be split into
 * rectangles.
 *
 * Shapes are made in a local frame: u along the street (0..w), v away from it (0 = the front).
 */

export interface Footprint {
  /** Outline, local. */
  pts: Vec[];
  /** The main front wall (where the front door goes). */
  front: [Vec, Vec];
  /** A garage door's wall, if the shape has an attached garage. */
  garage?: [Vec, Vec];
  /** An open court (local rect u0, v0, u1, v1): a pool behind a villa, a motel's car park. */
  court?: [number, number, number, number];
  name: string;
}

type Maker = (w: number, d: number, r: () => number) => Footprint | null;

/** The front body (behind the front wall) must hold a row of rooms and a hall. */
const MIN_BODY = 6.5;

const rect: Maker = (w, d) => ({ pts: [[0, 0], [w, 0], [w, d], [0, d]], front: [[0, 0], [w, 0]], name: 'rect' });

/** A back corner cut away (L). */
const lBack: Maker = (w, d, r) => {
  const nw = w * (0.35 + r() * 0.2), nd = Math.min(d * (0.35 + r() * 0.2), d - MIN_BODY);
  if (nw < 3 || nd < 3) return null;
  const pts: Vec[] = r() < 0.5 ? [[0, 0], [w, 0], [w, d - nd], [w - nw, d - nd], [w - nw, d], [0, d]] : [[0, 0], [w, 0], [w, d], [nw, d], [nw, d - nd], [0, d - nd]];
  return { pts, front: [[0, 0], [w, 0]], name: 'L', court: undefined };
};

/** A front corner cut away: a recessed porch or forecourt (L). */
const lFront: Maker = (w, d, r) => {
  const nw = w * (0.28 + r() * 0.14), nd = d * (0.25 + r() * 0.2);
  if (nw < 3 || nd < 2.5 || w - nw < MIN_BODY) return null;
  if (r() < 0.5) return { pts: [[nw, 0], [w, 0], [w, d], [0, d], [0, nd], [nw, nd]], front: [[nw, 0], [w, 0]], name: 'L-front' };
  return { pts: [[0, 0], [w - nw, 0], [w - nw, nd], [w, nd], [w, d], [0, d]], front: [[0, 0], [w - nw, 0]], name: 'L-front' };
};

/** Full-width front block with a narrower wing behind (T). */
const tBack: Maker = (w, d, r) => {
  const d1 = Math.max(MIN_BODY, d * (0.5 + r() * 0.15)), ww = w * (0.38 + r() * 0.22);
  if (ww < 4 || d - d1 < 3) return null;
  const x0 = (w - ww) * (0.2 + r() * 0.6), x1 = x0 + ww;
  return { pts: [[0, 0], [w, 0], [w, d1], [x1, d1], [x1, d], [x0, d], [x0, d1], [0, d1]], front: [[0, 0], [w, 0]], name: 'T' };
};

/** Front block with two wings reaching back round a court (U), e.g. a villa round its pool. */
const uBack: Maker = (w, d, r) => {
  const d1 = Math.max(MIN_BODY, d * (0.38 + r() * 0.12)), a = w * (0.24 + r() * 0.08);
  if (a < 4 || w - 2 * a < 5 || d - d1 < 5) return null;
  return {
    pts: [[0, 0], [w, 0], [w, d], [w - a, d], [w - a, d1], [a, d1], [a, d], [0, d]],
    front: [[0, 0], [w, 0]],
    court: [a, d1, w - a, d],
    name: 'U',
  };
};

/** A house with its garage stepped forward on one side. */
const garageFwd: Maker = (w, d, r) => {
  const gw = 3.6 + r() * 1.4, g = 2.5 + r() * 2.5;
  if (w - gw < 6.5 || d - g < 7) return null;
  if (r() < 0.5)
    return { pts: [[0, g], [w - gw, g], [w - gw, 0], [w, 0], [w, d], [0, d]], front: [[0, g], [w - gw, g]], garage: [[w - gw, 0], [w, 0]], name: 'garage' };
  return { pts: [[0, 0], [gw, 0], [gw, g], [w, g], [w, d], [0, d]], front: [[gw, g], [w, g]], garage: [[0, 0], [gw, 0]], name: 'garage' };
};

/** Corners notched in on all four sides (towers). */
const notched: Maker = (w, d, r) => {
  const n = Math.min(w, d) * (0.14 + r() * 0.1);
  if (n < 2.5) return null;
  return {
    pts: [[n, 0], [w - n, 0], [w - n, n], [w, n], [w, d - n], [w - n, d - n], [w - n, d], [n, d], [n, d - n], [0, d - n], [0, n], [n, n]],
    front: [[n, 0], [w - n, 0]],
    name: 'notched',
  };
};

/** Two wings reaching toward the street round a car park (motels). */
const uFront: Maker = (w, d, r) => {
  const a = 9 + r() * 2, d1 = d - 11;
  if (w - 2 * a < 8 || d1 < 10) return null;
  return {
    pts: [[0, 0], [a, 0], [a, d1], [w - a, d1], [w - a, 0], [w, 0], [w, d], [0, d]],
    front: [[a, d1], [w - a, d1]],
    court: [a, 0, w - a, d1],
    name: 'U-front',
  };
};

const pickFrom = (r: () => number, list: [Maker, number][]): Maker => {
  let k = r() * list.reduce((s, [, x]) => s + x, 0);
  for (const [m, x] of list) if ((k -= x) <= 0) return m;
  return list[0][0];
};

/** A footprint for a building of this type and size (falls back to a plain rectangle). */
export function footprint(type: BuildingType, villa: boolean, w: number, d: number, floors: number, r: () => number): Footprint {
  let list: [Maker, number][];
  switch (type) {
    case 'house':
      list = villa
        ? [[uBack, 3], [tBack, 2.5], [lBack, 2.5], [garageFwd, 2], [rect, 0.5]]
        : [[rect, 3], [lBack, 2.5], [garageFwd, w >= 11 ? 3 : 0], [tBack, 1], [lFront, 1]];
      break;
    case 'motel':
      list = [[uFront, 3], [lBack, 1]];
      break;
    case 'apartment':
    case 'office':
    case 'hotel':
      list = floors >= 8 ? [[notched, 3], [lBack, 2], [tBack, 2], [rect, 2.5]] : [[rect, 3], [lBack, 2.5], [uBack, w > 24 && d > 18 ? 2 : 0], [tBack, 2], [lFront, 1]];
      break;
    case 'store':
    case 'restaurant':
    case 'bar':
    case 'fastfood':
    case 'nightclub':
    case 'gym':
    case 'bank':
      list = [[rect, 5], [lBack, 2.5], [tBack, 1.5]];
      break;
    case 'warehouse':
      list = [[rect, 4], [lBack, 2.5], [tBack, 1.5]];
      break;
    default:
      list = [[rect, 1]];
  }
  for (let tries = 0; tries < 3; tries++) {
    const f = pickFrom(r, list)(w, d, r);
    if (f) return f;
  }
  return rect(w, d, r)!;
}
