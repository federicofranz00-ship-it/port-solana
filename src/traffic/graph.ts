import type { Connector, Lane, MapGeometry } from '../map/build';
import { laneLevel } from '../map/levels';
import { Polyline, dist } from '../map/geom';
import type { Vec } from '../map/types';

/**
 * Lookups over the lane graph used by the traffic AI and the GPS: sibling lanes (same road and
 * direction), a spatial index for "which lane is here", and shortest routes.
 */
export class RoadGraph {
  readonly lanes: Lane[];
  /** Lanes of the same road and direction, innermost first. */
  private sib = new Map<string, Lane[]>();
  /** Connectors that enter each lane. */
  readonly into = new Map<string, Connector[]>();
  private grid = new Map<string, Lane[]>();
  private readonly CELL = 24;

  constructor(readonly geo: MapGeometry) {
    this.lanes = [...geo.lanes.lanes.values()];
    for (const l of this.lanes) {
      const k = `${l.road}:${l.dir}`;
      let a = this.sib.get(k);
      if (!a) this.sib.set(k, (a = []));
      a.push(l);
      // spatial index by every lane point
      const seen = new Set<string>();
      for (const p of l.line.pts) {
        const ck = this.cellKey(p[0], p[1]);
        if (seen.has(ck)) continue;
        seen.add(ck);
        let c = this.grid.get(ck);
        if (!c) this.grid.set(ck, (c = []));
        c.push(l);
      }
    }
    for (const a of this.sib.values()) a.sort((x, y) => x.index - y.index);
    for (const c of geo.lanes.connectors) {
      let a = this.into.get(c.to);
      if (!a) this.into.set(c.to, (a = []));
      a.push(c);
    }
  }

  private cellKey(x: number, y: number): string {
    return `${Math.floor(x / this.CELL)},${Math.floor(y / this.CELL)}`;
  }

  lane(id: string): Lane | undefined {
    return this.geo.lanes.lanes.get(id);
  }

  siblings(l: Lane): Lane[] {
    return this.sib.get(`${l.road}:${l.dir}`) ?? [l];
  }

  /** The neighbour lane one step toward the inside (-1) or the kerb (+1). */
  neighbour(l: Lane, step: -1 | 1): Lane | undefined {
    return this.siblings(l)[l.index + step];
  }

  /** Every connector that leaves this road end, from any of its lanes. */
  exits(l: Lane): Connector[] {
    return this.siblings(l).flatMap((s) => this.geo.lanes.next.get(s.id) ?? []);
  }

  /** Lanes with a point within roughly r metres of p (by grid cell). */
  lanesNear(p: Vec, r: number): Lane[] {
    const out = new Set<Lane>();
    const n = Math.ceil(r / this.CELL);
    const cx = Math.floor(p[0] / this.CELL), cy = Math.floor(p[1] / this.CELL);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const l of this.grid.get(`${cx + i},${cy + j}`) ?? []) out.add(l);
    return [...out];
  }

  /**
   * Nearest lane to a point. With a heading, lanes running the other way are penalised, so a car
   * snaps to its own side of the road.
   */
  nearest(p: Vec, heading?: number, maxD = 30, level?: 0 | 1): { lane: Lane; s: number; d: number } | null {
    let best: { lane: Lane; s: number; d: number } | null = null;
    let bestScore = Infinity;
    const r = Math.ceil(maxD / this.CELL);
    const cx = Math.floor(p[0] / this.CELL), cy = Math.floor(p[1] / this.CELL);
    const seen = new Set<Lane>();
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j++) {
        for (const l of this.grid.get(`${cx + i},${cy + j}`) ?? []) {
          if (seen.has(l)) continue;
          seen.add(l);
          const pr = l.line.project(p);
          if (pr.d > maxD) continue;
          if (level !== undefined && laneLevel(l, pr.s) !== level) continue;
          let score = pr.d;
          if (heading !== undefined) {
            const t = l.line.at(pr.s).t;
            const c = Math.cos(heading) * t[0] + Math.sin(heading) * t[1];
            if (c < 0) score += 12;
          }
          if (score < bestScore) (bestScore = score), (best = { lane: l, s: pr.s, d: pr.d });
        }
      }
    return best;
  }

  /**
   * Shortest drive (by time) from a lane position to the lane nearest the target. Lane changes
   * are allowed anywhere on a road at a small cost. Returns the polylines to draw, in order.
   */
  route(from: { lane: Lane; s: number }, to: { lane: Lane; s: number }): Vec[][] | null {
    const cost = (l: Lane) => l.line.length / Math.max(4, l.speed);
    const g = new Map<string, number>([[from.lane.id, 0]]);
    const prev = new Map<string, { lane: string; conn?: Connector }>();
    const open = new Heap<string>();
    open.push(0, from.lane.id);
    const goal = to.lane.id;
    const target = to.lane.line.at(to.s).p;
    const h = (l: Lane) => dist(l.line.pts[l.line.pts.length - 1], target) / 20;
    let found = false;
    let guard = 0;
    const done = new Set<string>();
    while (open.size && guard++ < 400000) {
      const id = open.pop()!;
      if (done.has(id)) continue;
      done.add(id);
      if (id === goal) {
        found = true;
        break;
      }
      const l = this.lane(id)!;
      const gl = g.get(id)!;
      const relax = (nid: string, c: number, conn?: Connector) => {
        const ng = gl + c;
        if (ng < (g.get(nid) ?? Infinity)) {
          g.set(nid, ng);
          prev.set(nid, { lane: id, conn });
          open.push(ng + h(this.lane(nid)!), nid);
        }
      };
      for (const c of this.geo.lanes.next.get(id) ?? []) relax(c.to, cost(l) + c.line.length / 6, c);
      for (const s of this.siblings(l)) if (s !== l) relax(s.id, 2, undefined);
    }
    if (!found) return null;
    // walk back
    const chain: { lane: string; conn?: Connector }[] = [];
    let cur = goal;
    while (cur !== from.lane.id) {
      const p = prev.get(cur)!;
      chain.unshift({ lane: cur, conn: p.conn });
      cur = p.lane;
    }
    const out: Vec[][] = [];
    const piece = (l: Lane, s0: number, s1: number) => {
      if (s1 - s0 < 0.5) return;
      const pts: Vec[] = [];
      for (let s = s0; s < s1; s += 3) pts.push(l.line.at(s).p);
      pts.push(l.line.at(s1).p);
      out.push(pts);
    };
    let lane = from.lane;
    let s0 = from.s;
    for (const step of chain) {
      const next = this.lane(step.lane)!;
      if (step.conn) {
        piece(lane, s0, lane.line.length);
        out.push(step.conn.line.pts);
        s0 = 0;
      } else {
        // lane change: continue on the sibling from the same spot
        piece(lane, s0, s0 + 6);
        s0 = Math.min(next.line.length, s0 + 6);
      }
      lane = next;
    }
    piece(lane, lane === from.lane ? s0 : s0, lane === to.lane ? Math.max(s0, to.s) : lane.line.length);
    return out;
  }
}

/** Heading change per metre along a polyline near distance s (for curve speeds). */
export function curvature(line: Polyline, s: number): number {
  const a = line.at(s - 1.5).t, b = line.at(s + 1.5).t;
  const d = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
  return Math.abs(d) / 3;
}

/** Binary min-heap keyed by number. */
class Heap<T> {
  private k: number[] = [];
  private v: T[] = [];
  get size(): number {
    return this.k.length;
  }
  push(key: number, val: T): void {
    const { k, v } = this;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): T | undefined {
    const { k, v } = this;
    if (!k.length) return undefined;
    const top = v[0];
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
}
