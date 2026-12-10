import type { RoadKind, Vec } from '../../types';
import { add, dist, dot, mul, norm, sub } from '../../geom';

/**
 * Turns a soup of drawn street lines into a road network: every crossing becomes a junction,
 * line ends that stop just short of another street are pulled onto it (T-junctions), points
 * closer than a few metres merge, very short pieces collapse and short dead-end stubs go.
 * Real cities look like this: grids from different eras meeting at odd angles.
 */

export interface LineAttr {
  kind: RoadKind;
  lanesF: number;
  lanesB: number;
  laneWidth: number;
  sidewalk: number;
  speed: number;
  median?: number;
  markings?: boolean;
  name?: string;
  /** Higher ranks win when two lines overlap, and are never pruned as stubs. */
  rank: number;
  /** Ends may be pulled onto a nearby street (default true). */
  snap?: boolean;
}

export interface SoupLine {
  pts: Vec[];
  attr: LineAttr;
}

export interface Graph {
  nodes: Map<number, Vec>;
  edges: { a: number; b: number; pts: Vec[]; attr: LineAttr }[];
}

const SNAP = 24;
const MERGE = 6;
const MIN_EDGE = 16;
const STUB = 40;

class Grid<T> {
  private cells = new Map<string, T[]>();
  constructor(private size: number) {}
  add(v: T, x0: number, y0: number, x1: number, y1: number): void {
    const S = this.size;
    for (let x = Math.floor(x0 / S); x <= Math.floor(x1 / S); x++)
      for (let y = Math.floor(y0 / S); y <= Math.floor(y1 / S); y++) {
        const k = `${x},${y}`;
        let l = this.cells.get(k);
        if (!l) this.cells.set(k, (l = []));
        l.push(v);
      }
  }
  query(x0: number, y0: number, x1: number, y1: number): Set<T> {
    const S = this.size;
    const out = new Set<T>();
    for (let x = Math.floor(x0 / S); x <= Math.floor(x1 / S); x++)
      for (let y = Math.floor(y0 / S); y <= Math.floor(y1 / S); y++) for (const v of this.cells.get(`${x},${y}`) ?? []) out.add(v);
    return out;
  }
}

function densify(pts: Vec[], step: number): Vec[] {
  const out: Vec[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const n = Math.max(1, Math.ceil(dist(a, b) / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** Douglas-Peucker. */
export function simplify(pts: Vec[], tol: number): Vec[] {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = pts[i], b = pts[j];
    const ab = sub(b, a);
    const L = Math.hypot(ab[0], ab[1]) || 1e-9;
    let best = -1, bd = tol;
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((pts[k][0] - a[0]) * ab[1] - (pts[k][1] - a[1]) * ab[0]) / L;
      if (d > bd) (bd = d), (best = k);
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

function segX(a: Vec, b: Vec, c: Vec, d: Vec): { t: number; u: number } | null {
  const r = sub(b, a), s = sub(d, c);
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const q = sub(c, a);
  const t = (q[0] * s[1] - q[1] * s[0]) / den;
  const u = (q[0] * r[1] - q[1] * r[0]) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return { t, u };
}

export function planarize(input: SoupLine[]): Graph {
  const lines = input.filter((l) => l.pts.length >= 2).map((l) => ({ pts: densify(l.pts, 25), attr: l.attr }));

  // --- pull loose ends onto nearby streets --------------------------------------------------
  const segGrid = new Grid<[number, number]>(64);
  const indexLines = () => {
    lines.forEach((l, li) => {
      for (let k = 1; k < l.pts.length; k++) {
        const a = l.pts[k - 1], b = l.pts[k];
        segGrid.add([li, k - 1], Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
      }
    });
  };
  indexLines();
  lines.forEach((l, li) => {
    if (l.attr.snap === false) return;
    for (const atStart of [true, false]) {
      const pts = l.pts;
      const E = atStart ? pts[0] : pts[pts.length - 1];
      const inner = atStart ? pts[1] : pts[pts.length - 2];
      const out = norm(sub(E, inner));
      let best: Vec | null = null, bd = SNAP;
      for (const [lj, k] of segGrid.query(E[0] - SNAP, E[1] - SNAP, E[0] + SNAP, E[1] + SNAP)) {
        if (lj === li) continue;
        const a = lines[lj].pts[k], b = lines[lj].pts[k + 1];
        const ab = sub(b, a);
        const l2 = dot(ab, ab) || 1e-9;
        const kk = Math.max(0, Math.min(1, dot(sub(E, a), ab) / l2));
        const P = add(a, mul(ab, kk));
        const d = dist(P, E);
        if (d >= bd || d < 0.5) continue;
        // only straight ahead (no doubling back), and not along a parallel street
        if (dot(sub(P, E), out) < d * 0.5) continue;
        if (Math.abs(dot(norm(ab), out)) > 0.9) continue;
        bd = d;
        best = P;
      }
      if (best) {
        // overshoot a little so the crossing test splits the other street here
        const ext = add(best, mul(out, 0.5));
        if (atStart) pts.unshift(ext);
        else pts.push(ext);
      }
    }
  });

  // --- points: ends and crossings ------------------------------------------------------------
  const P: Vec[] = [];
  const splits: { at: number; p: number }[][] = lines.map(() => []);
  lines.forEach((l, li) => {
    splits[li].push({ at: 0, p: P.push(l.pts[0]) - 1 });
    splits[li].push({ at: l.pts.length - 1, p: P.push(l.pts[l.pts.length - 1]) - 1 });
  });
  const grid2 = new Grid<[number, number]>(64);
  lines.forEach((l, li) => {
    for (let k = 1; k < l.pts.length; k++) {
      const a = l.pts[k - 1], b = l.pts[k];
      grid2.add([li, k - 1], Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
    }
  });
  lines.forEach((l, li) => {
    for (let k = 1; k < l.pts.length; k++) {
      const a = l.pts[k - 1], b = l.pts[k];
      for (const [lj, m] of grid2.query(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]))) {
        if (lj < li || (lj === li && m <= k)) continue;
        if (lj === li && Math.abs(m - (k - 1)) <= 1) continue;
        const c = lines[lj].pts[m], d = lines[lj].pts[m + 1];
        const x = segX(a, b, c, d);
        if (!x) continue;
        const p = P.push(add(a, mul(sub(b, a), x.t))) - 1;
        splits[li].push({ at: k - 1 + x.t, p });
        splits[lj].push({ at: m + x.u, p });
      }
    }
  });

  // --- merge close points (union-find over a grid) ------------------------------------------
  const parent = P.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const pg = new Grid<number>(MERGE * 2);
  P.forEach((p, i) => {
    for (const j of pg.query(p[0] - MERGE, p[1] - MERGE, p[0] + MERGE, p[1] + MERGE)) if (dist(P[j], p) < MERGE) parent[find(i)] = find(j);
    pg.add(i, p[0], p[1], p[0], p[1]);
  });
  const cluster = new Map<number, Vec[]>();
  P.forEach((p, i) => {
    const r = find(i);
    const l = cluster.get(r);
    if (l) l.push(p);
    else cluster.set(r, [p]);
  });
  const nodes = new Map<number, Vec>();
  for (const [r, ps] of cluster) nodes.set(r, [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length]);

  // --- edges between consecutive points along each line ------------------------------------
  let edges: Graph['edges'] = [];
  lines.forEach((l, li) => {
    const sp = splits[li].map((s) => ({ at: s.at, p: find(s.p) })).sort((a, b) => a.at - b.at);
    for (let i = 1; i < sp.length; i++) {
      const s0 = sp[i - 1], s1 = sp[i];
      if (s0.p === s1.p) continue;
      const inner: Vec[] = [];
      for (let k = Math.floor(s0.at) + 1; k <= Math.ceil(s1.at) - 1; k++) if (k > s0.at && k < s1.at) inner.push(l.pts[k]);
      edges.push({ a: s0.p, b: s1.p, pts: [nodes.get(s0.p)!, ...inner, nodes.get(s1.p)!], attr: l.attr });
    }
  });

  const lenOf = (e: Graph['edges'][number]) => {
    let L = 0;
    for (let i = 1; i < e.pts.length; i++) L += dist(e.pts[i - 1], e.pts[i]);
    return L;
  };
  const dedupe = () => {
    const seen = new Map<string, number>();
    const out: Graph['edges'] = [];
    for (const e of edges) {
      if (e.a === e.b) continue;
      const k = e.a < e.b ? `${e.a},${e.b}` : `${e.b},${e.a}`;
      const i = seen.get(k);
      if (i === undefined) {
        seen.set(k, out.length);
        out.push(e);
      } else if (Math.abs(lenOf(out[i]) - lenOf(e)) < Math.max(8, lenOf(e) * 0.3)) {
        if (e.attr.rank > out[i].attr.rank) out[i] = e;
      } else out.push(e);
    }
    edges = out;
  };
  dedupe();

  const degree = () => {
    const d = new Map<number, number>();
    for (const e of edges) {
      d.set(e.a, (d.get(e.a) ?? 0) + 1);
      d.set(e.b, (d.get(e.b) ?? 0) + 1);
    }
    return d;
  };

  // --- collapse very short edges ----------------------------------------------------------------
  for (let pass = 0; pass < 6; pass++) {
    const deg = degree();
    let changed = false;
    const alias = new Map<number, number>();
    const res = (i: number) => {
      while (alias.has(i)) i = alias.get(i)!;
      return i;
    };
    for (const e of edges) {
      const a = res(e.a), b = res(e.b);
      if (a === b || lenOf(e) >= MIN_EDGE) continue;
      // the busier junction stays put
      const [keep, drop] = (deg.get(a) ?? 0) >= (deg.get(b) ?? 0) ? [a, b] : [b, a];
      alias.set(drop, keep);
      changed = true;
    }
    if (!changed) break;
    edges = edges.map((e) => {
      const a = res(e.a), b = res(e.b);
      const pts = e.pts.slice();
      pts[0] = nodes.get(a)!;
      pts[pts.length - 1] = nodes.get(b)!;
      return { ...e, a, b, pts };
    });
    dedupe();
  }

  // --- prune short dead-end stubs (minor streets only) -------------------------------------
  for (let pass = 0; pass < 4; pass++) {
    const deg = degree();
    const before = edges.length;
    edges = edges.filter((e) => !(e.attr.rank <= 1 && (deg.get(e.a) === 1 || deg.get(e.b) === 1) && lenOf(e) < STUB));
    if (edges.length === before) break;
  }

  const used = new Set(edges.flatMap((e) => [e.a, e.b]));
  for (const k of [...nodes.keys()]) if (!used.has(k)) nodes.delete(k);
  return { nodes, edges };
}

/**
 * Joins chains through nodes with exactly two edges of the same kind into single edges (fewer,
 * longer roads), keeping `keep` nodes.
 */
export function mergeChains(g: Graph, keep: Set<number>): Graph {
  const same = (x: LineAttr, y: LineAttr) =>
    x.kind === y.kind && x.lanesF + x.lanesB === y.lanesF + y.lanesB && x.lanesB === y.lanesB && x.name === y.name && (x.median ?? 0) === (y.median ?? 0) && x.sidewalk === y.sidewalk;
  let edges = g.edges.slice();
  for (let pass = 0; pass < 8; pass++) {
    const at = new Map<number, number[]>();
    edges.forEach((e, i) => {
      for (const n of [e.a, e.b]) {
        const l = at.get(n);
        if (l) l.push(i);
        else at.set(n, [i]);
      }
    });
    const dead = new Set<number>();
    const add2: Graph['edges'] = [];
    for (const [n, list] of at) {
      if (list.length !== 2 || keep.has(n)) continue;
      const [i, j] = list;
      if (dead.has(i) || dead.has(j) || i === j) continue;
      let e = edges[i], f = edges[j];
      if (!same(e.attr, f.attr)) continue;
      // orient e to end at n and f to start at n, respecting one-way direction
      let eIn = e.b === n, fOut = f.a === n;
      if (e.attr.lanesB === 0) {
        if (!eIn && !fOut) {
          [e, f] = [f, e];
          eIn = fOut = true;
        } else if (eIn !== fOut) continue;
      }
      const ep = eIn ? e.pts : e.pts.slice().reverse();
      const fp = fOut ? f.pts : f.pts.slice().reverse();
      const a = eIn ? e.a : e.b, b = fOut ? f.b : f.a;
      if (a === b) continue;
      const pts = [...ep, ...fp.slice(1)];
      if (pts.length > 60) continue;
      dead.add(i);
      dead.add(j);
      add2.push({ a, b, pts, attr: e.attr });
    }
    if (!dead.size) break;
    edges = edges.filter((_, i) => !dead.has(i)).concat(add2);
  }
  return { nodes: g.nodes, edges };
}
