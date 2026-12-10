import type { RoadGeom } from './build';
import { add, bbox, mul, norm, right, sub } from './geom';
import { SegHash } from './levels';
import type { MapData, Vec } from './types';

/**
 * Where water meets land. On a map whose ground is water, `land` lots are the coast and the
 * islands; `water` lots (rivers, canals, lakes, pools) cut into the land. The edge between the
 * two is solid, except where a ground-level road crosses the water: there the road gets
 * railings instead (a bridge or a causeway).
 */
export interface Shoreline {
  /** Solid edges (polylines). */
  edges: Vec[][];
  /** Bridge railings (polylines). */
  rails: Vec[][];
}

/** Point-in-polygon for many large polygons: bbox grid + per-polygon row buckets of edges. */
export class PolySet {
  private polys: { pts: Vec[]; b: ReturnType<typeof bbox>; rows: Map<number, number[]> }[] = [];
  private grid = new Map<string, number[]>();
  private static ROW = 16;
  private static CELL = 256;

  constructor(polys: Vec[][]) {
    for (const pts of polys) {
      if (pts.length < 3) continue;
      const b = bbox(pts);
      const rows = new Map<number, number[]>();
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length];
        for (let r = Math.floor(Math.min(a[1], c[1]) / PolySet.ROW); r <= Math.floor(Math.max(a[1], c[1]) / PolySet.ROW); r++) {
          let l = rows.get(r);
          if (!l) rows.set(r, (l = []));
          l.push(i);
        }
      }
      const idx = this.polys.length;
      this.polys.push({ pts, b, rows });
      const C = PolySet.CELL;
      for (let x = Math.floor(b.x0 / C); x <= Math.floor(b.x1 / C); x++)
        for (let y = Math.floor(b.y0 / C); y <= Math.floor(b.y1 / C); y++) {
          const k = `${x},${y}`;
          let l = this.grid.get(k);
          if (!l) this.grid.set(k, (l = []));
          l.push(idx);
        }
    }
  }

  contains(q: Vec): boolean {
    const C = PolySet.CELL;
    for (const i of this.grid.get(`${Math.floor(q[0] / C)},${Math.floor(q[1] / C)}`) ?? []) {
      const P = this.polys[i];
      if (q[0] < P.b.x0 || q[0] > P.b.x1 || q[1] < P.b.y0 || q[1] > P.b.y1) continue;
      let inside = false;
      const pts = P.pts;
      for (const e of P.rows.get(Math.floor(q[1] / PolySet.ROW)) ?? []) {
        const a = pts[e], c = pts[(e + 1) % pts.length];
        if (a[1] > q[1] !== c[1] > q[1] && q[0] < ((c[0] - a[0]) * (q[1] - a[1])) / (c[1] - a[1]) + a[0]) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  }
}

/** Is a point in water? */
export function waterTest(data: MapData): (q: Vec) => boolean {
  const land = new PolySet(data.lots.filter((l) => l.kind === 'land').map((l) => l.poly));
  const water = new PolySet(data.lots.filter((l) => l.surface === 'water' && l.kind !== 'land').map((l) => l.poly));
  const groundWater = data.ground === 'water';
  return (q) => water.contains(q) || (groundWater && !land.contains(q));
}

export function waterEdges(data: MapData, roads: Map<string, RoadGeom>): Shoreline {
  const out: Shoreline = { edges: [], rails: [] };
  const rings = data.lots.filter((l) => l.kind === 'land' || l.surface === 'water').map((l) => l.poly);
  if (!rings.length) return out;
  const wet = waterTest(data);

  // --- bridges: ground roads over water get railings, and the shore under them opens -------
  const lvl = new Map(data.nodes.map((n) => [n.id, n.level ?? 0]));
  const cut = new SegHash(48);
  for (const rg of roads.values()) {
    if (lvl.get(rg.road.a) || lvl.get(rg.road.b)) continue;
    const { line } = rg;
    const half = rg.hw + rg.sw;
    const L = line.length;
    const n = Math.max(2, Math.ceil(L / 2));
    let start = -1;
    for (let i = 0; i <= n + 1; i++) {
      const s = (i / n) * L;
      const w = i <= n && wet(line.at(s).p);
      if (w && start < 0) start = s;
      if (!w && start >= 0) {
        const sa = Math.max(0, start - 3), sb = Math.min(L, s + 3);
        const c = line.offset(0, sa, sb, 2);
        for (let k = 1; k < c.length; k++) cut.add(c[k - 1], c[k], half + 0.6);
        for (const side of [1, -1]) {
          // a railing only where the outside of that edge is water
          let run: Vec[] = [];
          for (const p of line.offset(side * (half + 0.25), sa, sb, 2)) {
            const q = line.project(p);
            const t = line.at(q.s).t;
            const outside = add(p, mul(right(t), side * 1.2));
            if (wet(outside)) run.push(p);
            else {
              if (run.length > 1) out.rails.push(run);
              run = [];
            }
          }
          if (run.length > 1) out.rails.push(run);
        }
        start = -1;
      }
    }
  }

  // --- shore: ring edges with water on exactly one side ------------------------------------
  for (const ring of rings) {
    let run: Vec[] = [];
    const flush = () => {
      if (run.length > 1) out.edges.push(run);
      run = [];
    };
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const d = sub(b, a);
      const len = Math.hypot(d[0], d[1]);
      if (len < 1e-6) continue;
      const k = Math.max(1, Math.ceil(len / 6));
      const nn = right(norm(d));
      for (let j = 0; j < k; j++) {
        const p = add(a, mul(d, j / k)), q = add(a, mul(d, (j + 1) / k));
        const m = mul(add(p, q), 0.5);
        const shore = wet(add(m, mul(nn, 0.7))) !== wet(add(m, mul(nn, -0.7))) && !cut.hit(m);
        if (!shore) {
          flush();
          continue;
        }
        if (!run.length) run.push(p);
        run.push(q);
      }
    }
    flush();
  }
  return out;
}
