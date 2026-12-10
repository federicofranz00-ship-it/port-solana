import type { Vec } from '../../types';
import { add, cross, dist, dot, mul, norm, pointInPoly, polyArea, sub } from '../../geom';

/**
 * Blocks are simple polygons whose edges know what they are: a road centre line, the shore, a
 * highway corridor or the map edge. Streets are made by cutting blocks in two with a line that
 * runs from one road edge to another, so every street meets a road it ends on.
 */

export type EdgeTag = { k: 'road'; road: number } | { k: 'shore' } | { k: 'corridor'; line: number } | { k: 'edge' };

export interface Block {
  pts: Vec[];
  /** tags[i] is the edge pts[i] -> pts[i+1]. */
  tags: EdgeTag[];
  /** Never cut (airport, parks, beach, highway corridor...). */
  reserved?: string;
}

/** A point on a block's boundary: edge index and position along that edge (0..1). */
export interface RingPoint {
  edge: number;
  t: number;
  p: Vec;
}

export const sameTag = (a: EdgeTag, b: EdgeTag) =>
  a.k === b.k && (a.k === 'road' ? a.road === (b as { road: number }).road : a.k === 'corridor' ? a.line === (b as { line: number }).line : true);

/** Where a polyline crosses the boundary, ordered along the polyline. Edges tagged `own` (made by this line) are ignored. */
export function lineCrossings(b: Block, line: Vec[], own?: EdgeTag): (RingPoint & { s: number; seg: number })[] {
  const out: (RingPoint & { s: number; seg: number })[] = [];
  const R = b.pts, n = R.length;
  // ends of the edges this line made: touching them is not crossing
  const ownEnds: Vec[] = [];
  if (own) for (let i = 0; i < n; i++) if (sameTag(b.tags[i], own)) ownEnds.push(R[i], R[(i + 1) % n]);
  let s0 = 0;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1], c = line[k];
    const d = sub(c, a);
    const L = Math.hypot(d[0], d[1]);
    const x0 = Math.min(a[0], c[0]), x1 = Math.max(a[0], c[0]), y0 = Math.min(a[1], c[1]), y1 = Math.max(a[1], c[1]);
    for (let i = 0; i < n; i++) {
      if (own && sameTag(b.tags[i], own)) continue;
      const p = R[i], q = R[(i + 1) % n];
      if (Math.max(p[0], q[0]) < x0 || Math.min(p[0], q[0]) > x1 || Math.max(p[1], q[1]) < y0 || Math.min(p[1], q[1]) > y1) continue;
      const e = sub(q, p);
      const den = cross(d, e);
      if (Math.abs(den) < 1e-12) continue;
      const w = sub(p, a);
      const t = cross(w, e) / den; // along the polyline segment
      const u = cross(w, d) / den; // along the ring edge
      if (t < 0 || t > 1 || u < 0 || u >= 1) continue;
      const x = add(p, mul(e, u));
      if (ownEnds.some((q) => dist(q, x) < 1e-6)) continue;
      out.push({ edge: i, t: u, p: x, s: s0 + t * L, seg: k - 1 });
    }
    s0 += L;
  }
  out.sort((x, y) => x.s - y.s);
  // the same crossing found on two segments of the line (at a line vertex)
  return out.filter((c, i) => i === 0 || dist(c.p, out[i - 1].p) > 1e-6);
}

/** Crossings of an infinite line (through p, direction d) with the boundary: parameter along d. */
export function rayCrossings(b: Block, p: Vec, d: Vec): (RingPoint & { u: number })[] {
  const out: (RingPoint & { u: number })[] = [];
  const R = b.pts, n = R.length;
  for (let i = 0; i < n; i++) {
    const a = R[i], c = R[(i + 1) % n];
    const e = sub(c, a);
    const den = cross(d, e);
    if (Math.abs(den) < 1e-12) continue;
    const w = sub(a, p);
    const u = cross(w, e) / den;
    const t = cross(w, d) / den;
    if (t < 0 || t >= 1) continue;
    out.push({ edge: i, t, p: add(a, mul(e, t)), u });
  }
  return out.sort((x, y) => x.u - y.u);
}

/** Removes consecutive duplicate points (keeping the later one, whose outgoing tag matters). */
function dedupe(pts: Vec[], tags: EdgeTag[]): Block {
  const P: Vec[] = [], T: EdgeTag[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (P.length && dist(P[P.length - 1], pts[i]) < 1e-6) {
      P.pop();
      T.pop();
    }
    P.push(pts[i]);
    T.push(tags[i]);
  }
  while (P.length > 1 && dist(P[P.length - 1], P[0]) < 1e-6) {
    // last equals first: drop the last (zero-length closing edge); first keeps its tag
    P.pop();
    T.pop();
  }
  return { pts: P, tags: T };
}

/** Ring points walking forward from a (exclusive of a's own vertex) to b. */
function walk(R: Vec[], a: RingPoint, b: RingPoint): number[] {
  const n = R.length;
  const idx: number[] = [];
  if (a.edge === b.edge && a.t <= b.t) return idx;
  let i = (a.edge + 1) % n;
  for (let guard = 0; guard <= n; guard++) {
    idx.push(i);
    if (i === b.edge) break;
    i = (i + 1) % n;
  }
  return idx;
}

/**
 * Cuts a block along a path from boundary point A to boundary point B (interior points between).
 * Returns the two halves; the cut edges get `tag`.
 */
export function cut(b: Block, A: RingPoint, B: RingPoint, inner: Vec[], tag: EdgeTag): [Block, Block] {
  const R = b.pts, T = b.tags;
  // half 1: A -> (ring) -> B -> (path back) -> A
  const w1 = walk(R, A, B);
  const p1: Vec[] = [A.p, ...w1.map((i) => R[i]), B.p, ...inner.slice().reverse()];
  const t1: EdgeTag[] = [T[A.edge], ...w1.map((i) => T[i]), tag, ...inner.map(() => tag)];
  // half 2: B -> (ring) -> A -> (path) -> B
  const w2 = walk(R, B, A);
  const p2: Vec[] = [B.p, ...w2.map((i) => R[i]), A.p, ...inner];
  const t2: EdgeTag[] = [T[B.edge], ...w2.map((i) => T[i]), tag, ...inner.map(() => tag)];
  return [
    { ...dedupe(p1, t1), reserved: b.reserved },
    { ...dedupe(p2, t2), reserved: b.reserved },
  ];
}

export function blockArea(b: Block): number {
  return Math.abs(polyArea(b.pts));
}

/** Extent of the block along a unit axis. */
export function extent(pts: Vec[], axis: Vec): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) {
    const d = dot(p, axis);
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return [lo, hi];
}

/** Angle of the minimum-area bounding rectangle (its first axis is the long one). */
export function obbAngle(pts: Vec[]): number {
  let best = Infinity, ang = 0;
  for (let k = 0; k < 90; k += 2) {
    const a = (k * Math.PI) / 180;
    const u: Vec = [Math.cos(a), Math.sin(a)], v: Vec = [-Math.sin(a), Math.cos(a)];
    const [u0, u1] = extent(pts, u), [v0, v1] = extent(pts, v);
    const area = (u1 - u0) * (v1 - v0);
    if (area < best - 1e-6) {
      best = area;
      ang = u1 - u0 >= v1 - v0 ? a : a + Math.PI / 2;
    }
  }
  return ang;
}

/** Does the open segment a-b cross the block boundary (touching at its own ends is fine)? */
export function segCrossesRing(b: Block, a: Vec, c: Vec, skip: Set<number>): boolean {
  const d = sub(c, a);
  const R = b.pts, n = R.length;
  for (let i = 0; i < n; i++) {
    if (skip.has(i)) continue;
    const p = R[i], q = R[(i + 1) % n];
    const e = sub(q, p);
    const den = cross(d, e);
    if (Math.abs(den) < 1e-12) continue;
    const w = sub(p, a);
    const t = cross(w, e) / den, u = cross(w, d) / den;
    if (t > 1e-6 && t < 1 - 1e-6 && u >= 0 && u <= 1) return true;
  }
  return false;
}

/** Smallest distance from a point to the block boundary. */
export function ringDist(b: Block, q: Vec): number {
  let m = Infinity;
  const R = b.pts, n = R.length;
  for (let i = 0; i < n; i++) {
    const a = R[i], c = R[(i + 1) % n];
    const ab = sub(c, a);
    const l2 = dot(ab, ab) || 1e-9;
    const k = Math.max(0, Math.min(1, dot(sub(q, a), ab) / l2));
    const d = dist(q, add(a, mul(ab, k)));
    if (d < m) m = d;
  }
  return m;
}

export const edgeDir = (b: Block, i: number): Vec => norm(sub(b.pts[(i + 1) % b.pts.length], b.pts[i]));

export const inside = (b: Block, q: Vec) => pointInPoly(q, b.pts);
