import type { Vec } from './types';
import { pointInPoly } from './geom';

/**
 * Footprints made of right angles (rectangles, L, T, U, stepped fronts) split into rectangles.
 * Works in a local frame where every edge runs along an axis (a building's u/v frame).
 */

export type Rect = [number, number, number, number]; // x0, y0, x1, y1

const EPS = 0.08; // (world corners are rounded to 1 cm, which shifts them a little in a turned frame)

/** The grid of cells between the outline's distinct x and y values, marked inside / outside. */
function cells(outline: Vec[]): { xs: number[]; ys: number[]; inside: boolean[][] } {
  const uniq = (v: number[]) => {
    const s = [...v].sort((a, b) => a - b);
    const out: number[] = [];
    for (const x of s) if (!out.length || x - out[out.length - 1] > EPS) out.push(x);
    return out;
  };
  const xs = uniq(outline.map((p) => p[0]));
  const ys = uniq(outline.map((p) => p[1]));
  const inside: boolean[][] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    inside.push([]);
    for (let j = 0; j < ys.length - 1; j++) inside[i].push(pointInPoly([(xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2], outline));
  }
  return { xs, ys, inside };
}

/** True when every edge of the outline runs along x or y. */
export function isOrtho(outline: Vec[]): boolean {
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    if (Math.abs(a[0] - b[0]) > EPS && Math.abs(a[1] - b[1]) > EPS) return false;
  }
  return true;
}

/** Splits the area into as few big rectangles as a greedy pass finds (largest first). */
export function rectParts(outline: Vec[], first?: Rect): Rect[] {
  const { xs, ys, inside } = cells(outline);
  const nx = xs.length - 1, ny = ys.length - 1;
  const used = inside.map((col) => col.map((v) => !v));
  const out: Rect[] = [];
  const take = (i0: number, j0: number, i1: number, j1: number) => {
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) used[i][j] = true;
    out.push([xs[i0], ys[j0], xs[i1 + 1], ys[j1 + 1]]);
  };
  if (first) {
    const idx = (v: number[], x: number) => v.findIndex((q) => Math.abs(q - x) < EPS);
    const i0 = idx(xs, first[0]), j0 = idx(ys, first[1]), i1 = idx(xs, first[2]) - 1, j1 = idx(ys, first[3]) - 1;
    if (i0 >= 0 && j0 >= 0 && i1 >= i0 && j1 >= j0) take(i0, j0, i1, j1);
  }
  for (;;) {
    let best: [number, number, number, number] | null = null, ba = 0;
    for (let i0 = 0; i0 < nx; i0++)
      for (let j0 = 0; j0 < ny; j0++) {
        if (used[i0][j0]) continue;
        // grow right/down while every cell is free
        let jmax = ny - 1;
        for (let i1 = i0; i1 < nx && !used[i1][j0]; i1++) {
          let j1 = j0;
          while (j1 + 1 <= jmax && !used[i1][j1 + 1]) j1++;
          jmax = Math.min(jmax, j1);
          const a = (xs[i1 + 1] - xs[i0]) * (ys[jmax + 1] - ys[j0]);
          if (a > ba) (ba = a), (best = [i0, j0, i1, jmax]);
        }
      }
    if (!best) break;
    take(...best);
  }
  return out;
}

/**
 * The building's main body (the rectangle behind the front wall, x 0..W from y 0 inward, as deep
 * as the footprint allows) and the wings around it.
 */
export function mainAndWings(outline: Vec[], W: number): { main: Rect; wings: Rect[] } {
  const { xs, ys, inside } = cells(outline);
  const i0 = xs.findIndex((x) => Math.abs(x) < EPS);
  const i1 = xs.findIndex((x) => Math.abs(x - W) < EPS);
  const j0 = ys.findIndex((y) => Math.abs(y) < EPS);
  if (i0 < 0 || i1 <= i0 || j0 < 0) {
    const D = Math.max(...outline.map((p) => p[1]));
    return { main: [0, 0, W, D], wings: [] };
  }
  let j = j0;
  while (j < ys.length - 1 && inside.slice(i0, i1).every((col) => col[j])) j++;
  const main: Rect = [0, 0, W, ys[j]];
  const parts = rectParts(outline, main);
  return { main, wings: parts.slice(1) };
}

/** Does the segment (axis 'x' = vertical line at x=`at`, 'y' = horizontal) lie on the outline? Returns the covered pieces. */
export function onOutline(outline: Vec[], axis: 'x' | 'y', at: number, lo: number, hi: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    if (axis === 'x' && Math.abs(a[0] - at) < EPS && Math.abs(b[0] - at) < EPS) {
      const s = Math.max(lo, Math.min(a[1], b[1])), e = Math.min(hi, Math.max(a[1], b[1]));
      if (e - s > EPS) out.push([s, e]);
    }
    if (axis === 'y' && Math.abs(a[1] - at) < EPS && Math.abs(b[1] - at) < EPS) {
      const s = Math.max(lo, Math.min(a[0], b[0])), e = Math.min(hi, Math.max(a[0], b[0]));
      if (e - s > EPS) out.push([s, e]);
    }
  }
  return out;
}

/** [lo, hi] minus the covered pieces. */
export function subtract(lo: number, hi: number, cut: [number, number][]): [number, number][] {
  let parts: [number, number][] = [[lo, hi]];
  for (const [a, b] of cut) {
    const next: [number, number][] = [];
    for (const [s, e] of parts) {
      if (b <= s + EPS || a >= e - EPS) next.push([s, e]);
      else {
        if (a > s + EPS) next.push([s, a]);
        if (b < e - EPS) next.push([b, e]);
      }
    }
    parts = next;
  }
  return parts;
}

/**
 * A world footprint split into world rectangles (each 4 corners, same winding as the input), with
 * the local axes they were found in. A footprint that is not right-angled comes back whole.
 */
export function worldParts(poly: Vec[]): { parts: Vec[][]; rects: Rect[]; o: Vec; ax: Vec; ay: Vec } {
  const a = poly[0], b = poly[1];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ax: Vec = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const ay: Vec = [-ax[1], ax[0]];
  const loc = poly.map((p): Vec => [(p[0] - a[0]) * ax[0] + (p[1] - a[1]) * ax[1], (p[0] - a[0]) * ay[0] + (p[1] - a[1]) * ay[1]]);
  if (poly.length <= 4 || !isOrtho(loc)) {
    const xs = loc.map((p) => p[0]), ys = loc.map((p) => p[1]);
    return { parts: [poly], rects: [[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]], o: a, ax, ay };
  }
  const rects = rectParts(loc);
  const W = (x: number, y: number): Vec => [a[0] + ax[0] * x + ay[0] * y, a[1] + ax[1] * x + ay[1] * y];
  return { parts: rects.map((r) => [W(r[0], r[1]), W(r[2], r[1]), W(r[2], r[3]), W(r[0], r[3])]), rects, o: a, ax, ay };
}
