import type { Vec } from './types';

/** Small 2D geometry kit used by the map builder, renderer, editor and tools (no Pixi). */

export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
export const mul = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1];
export const cross = (a: Vec, b: Vec) => a[0] * b[1] - a[1] * b[0];
export const len = (a: Vec) => Math.hypot(a[0], a[1]);
export const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const norm = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};
/** Right-hand normal of a direction with y pointing down (drivers keep to this side). */
export const right = (d: Vec): Vec => [-d[1], d[0]];
export const lerpV = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const angleOf = (d: Vec) => Math.atan2(d[1], d[0]);
export const wrapAngle = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
};

/** Centripetal Catmull-Rom spline through all points, sampled roughly every `step` meters. */
export function catmullRom(pts: Vec[], step = 2): Vec[] {
  if (pts.length < 3) {
    if (pts.length < 2) return pts.slice();
    const n = Math.max(1, Math.ceil(dist(pts[0], pts[1]) / step));
    return Array.from({ length: n + 1 }, (_, i) => lerpV(pts[0], pts[1], i / n));
  }
  const out: Vec[] = [pts[0]];
  const P = [sub(mul(pts[0], 2), pts[1]), ...pts, sub(mul(pts[pts.length - 1], 2), pts[pts.length - 2])];
  for (let i = 1; i < P.length - 2; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    const t01 = Math.pow(dist(p0, p1), 0.5) || 1e-4;
    const t12 = Math.pow(dist(p1, p2), 0.5) || 1e-4;
    const t23 = Math.pow(dist(p2, p3), 0.5) || 1e-4;
    const m1 = mul(add(sub(p2, p1), mul(sub(mul(sub(p1, p0), 1 / t01), mul(sub(p2, p0), 1 / (t01 + t12))), t12)), 1);
    const m2 = mul(add(sub(p2, p1), mul(sub(mul(sub(p3, p2), 1 / t23), mul(sub(p3, p1), 1 / (t12 + t23))), t12)), 1);
    const n = Math.max(1, Math.ceil(dist(p1, p2) / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      out.push([
        h00 * p1[0] + h10 * m1[0] + h01 * p2[0] + h11 * m2[0],
        h00 * p1[1] + h10 * m1[1] + h01 * p2[1] + h11 * m2[1],
      ]);
    }
  }
  return out;
}

/** A polyline with cumulative arc length, for sampling by distance. */
export class Polyline {
  readonly cum: number[] = [0];
  readonly length: number;
  constructor(readonly pts: Vec[]) {
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + dist(pts[i - 1], pts[i]));
    this.length = this.cum[this.cum.length - 1];
  }

  /** Point and unit tangent at arc length s. Extrapolates straight beyond both ends. */
  at(s: number): { p: Vec; t: Vec } {
    const { pts, cum } = this;
    if (pts.length < 2) return { p: pts[0], t: [1, 0] };
    if (s <= 0) {
      const t = norm(sub(pts[1], pts[0]));
      return { p: add(pts[0], mul(t, s)), t };
    }
    if (s >= this.length) {
      const n = pts.length;
      const t = norm(sub(pts[n - 1], pts[n - 2]));
      return { p: add(pts[n - 1], mul(t, s - this.length)), t };
    }
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const seg = cum[hi] - cum[lo] || 1;
    const k = (s - cum[lo]) / seg;
    return { p: lerpV(pts[lo], pts[hi], k), t: norm(sub(pts[hi], pts[lo])) };
  }

  /** Points offset sideways by `off` (positive = right-hand side), sampled from s0 to s1. */
  offset(off: number, s0: number, s1: number, step = 1.5): Vec[] {
    const out: Vec[] = [];
    if (s1 <= s0) return out;
    const n = Math.max(1, Math.ceil((s1 - s0) / step));
    for (let i = 0; i <= n; i++) {
      const { p, t } = this.at(s0 + ((s1 - s0) * i) / n);
      out.push(add(p, mul(right(t), off)));
    }
    return out;
  }

  /** Strip polygon between two side offsets (lo < hi), from s0 to s1. */
  strip(lo: number, hi: number, s0: number, s1: number, step = 1.5): Vec[] {
    const a = this.offset(hi, s0, s1, step);
    const b = this.offset(lo, s0, s1, step).reverse();
    return a.concat(b);
  }

  /** Closest arc length to a point (coarse, by segment). */
  project(q: Vec): { s: number; d: number } {
    let best = { s: 0, d: Infinity };
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1], b = this.pts[i];
      const ab = sub(b, a);
      const l2 = dot(ab, ab) || 1e-9;
      const k = Math.max(0, Math.min(1, dot(sub(q, a), ab) / l2));
      const p = add(a, mul(ab, k));
      const d = dist(p, q);
      if (d < best.d) best = { s: this.cum[i - 1] + k * Math.sqrt(l2), d };
    }
    return best;
  }

  reversed(): Polyline {
    return new Polyline(this.pts.slice().reverse());
  }
}

/** Intersection of lines p + t*d and q + u*e; returns t and u, or null if parallel. */
export function lineX(p: Vec, d: Vec, q: Vec, e: Vec): { t: number; u: number } | null {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-6) return null;
  const w = sub(q, p);
  return { t: cross(w, e) / den, u: cross(w, d) / den };
}

export function quadBezier(a: Vec, c: Vec, b: Vec, n = 8): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return out;
}

export function cubicBezier(a: Vec, c1: Vec, c2: Vec, b: Vec, n = 10): Vec[] {
  const out: Vec[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const k0 = u * u * u, k1 = 3 * u * u * t, k2 = 3 * u * t * t, k3 = t * t * t;
    out.push([
      k0 * a[0] + k1 * c1[0] + k2 * c2[0] + k3 * b[0],
      k0 * a[1] + k1 * c1[1] + k2 * c2[1] + k3 * b[1],
    ]);
  }
  return out;
}

export function circle(c: Vec, r: number, n = 48): Vec[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r] as Vec;
  });
}

/** Rectangle polygon centred at c, size w x h, rotated by angle (clockwise on screen). */
export function rectPoly(c: Vec, w: number, h: number, angle = 0): Vec[] {
  const cs = Math.cos(angle), sn = Math.sin(angle);
  return ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as Vec[]).map(
    ([x, y]) => [c[0] + x * cs - y * sn, c[1] + x * sn + y * cs] as Vec,
  );
}

export function polyArea(p: Vec[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length;
    a += p[i][0] * p[j][1] - p[j][0] * p[i][1];
  }
  return a / 2;
}

export function centroid(p: Vec[]): Vec {
  let x = 0, y = 0;
  for (const q of p) {
    x += q[0];
    y += q[1];
  }
  return [x / p.length, y / p.length];
}

export function bbox(p: Vec[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

export function pointInPoly(q: Vec, p: Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if (yi > q[1] !== yj > q[1] && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from a point to a segment. */
export function segDist(q: Vec, a: Vec, b: Vec): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab) || 1e-9;
  const k = Math.max(0, Math.min(1, dot(sub(q, a), ab) / l2));
  return dist(q, add(a, mul(ab, k)));
}

/** Convex polygons overlap test (separating axis). */
export function convexOverlap(a: Vec[], b: Vec[], margin = 0): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const n = norm(right(sub(q, p)));
      let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
      for (const v of a) {
        const d = dot(v, n);
        amin = Math.min(amin, d);
        amax = Math.max(amax, d);
      }
      for (const v of b) {
        const d = dot(v, n);
        bmin = Math.min(bmin, d);
        bmax = Math.max(bmax, d);
      }
      if (amax + margin <= bmin || bmax + margin <= amin) return false;
    }
  }
  return true;
}

/** Sutherland-Hodgman clip of any polygon against an axis-aligned rectangle. */
export function clipRect(poly: Vec[], x0: number, y0: number, x1: number, y1: number): Vec[] {
  let out = poly;
  const edges: [(p: Vec) => boolean, (a: Vec, b: Vec) => Vec][] = [
    [(p) => p[0] >= x0, (a, b) => lerpV(a, b, (x0 - a[0]) / (b[0] - a[0]))],
    [(p) => p[0] <= x1, (a, b) => lerpV(a, b, (x1 - a[0]) / (b[0] - a[0]))],
    [(p) => p[1] >= y0, (a, b) => lerpV(a, b, (y0 - a[1]) / (b[1] - a[1]))],
    [(p) => p[1] <= y1, (a, b) => lerpV(a, b, (y1 - a[1]) / (b[1] - a[1]))],
  ];
  for (const [inside, cut] of edges) {
    if (!out.length) break;
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const cur = inp[i], prev = inp[(i + inp.length - 1) % inp.length];
      const ci = inside(cur), pi = inside(prev);
      if (ci) {
        if (!pi) out.push(cut(prev, cur));
        out.push(cur);
      } else if (pi) out.push(cut(prev, cur));
    }
  }
  return out;
}

/** Deterministic RNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
