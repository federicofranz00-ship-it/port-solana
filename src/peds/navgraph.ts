import type { MapGeometry, NodeGeom, RoadEnd, RoadGeom } from '../map/build';
import { add, bbox, dist, lineX, mul, norm, pointInPoly, quadBezier, right, sub } from '../map/geom';
import type { Building, Vec } from '../map/types';

/**
 * Walking graph for pedestrians, built from the map: a line down the middle of every sidewalk,
 * corners around each junction, crossings (zebras at controlled junctions, plain gaps elsewhere),
 * a link from every building door to the nearest sidewalk, and waiting spots at bus stops.
 */

export interface Crossing {
  /** Map node (junction) and the road end the crossing goes over. */
  node: string;
  key: string;
  /** Traffic lights decide (otherwise: wait for a gap). */
  signal: boolean;
  /** Both kerbs. */
  a: Vec;
  b: Vec;
}

export interface PEdge {
  to: number;
  len: number;
  cross?: Crossing;
}

export interface PNode {
  id: number;
  p: Vec;
  edges: PEdge[];
  /** Sidewalk this node is on (for side-of-road checks), if any. */
  road?: string;
}

export interface Door {
  b: Building;
  /** Threshold point (on the wall) and a point just outside. */
  at: Vec;
  out: Vec;
  /** Outward normal. */
  n: Vec;
  node: number;
  kind: 'front' | 'back' | 'service' | 'garage';
}

export interface StopSpot {
  id: string;
  /** Where waiting people stand (kerb side of the shelter) and which way they face. */
  spot: Vec;
  face: number;
  /** Along-the-kerb direction. */
  t: Vec;
  node: number;
}

const SPACING = 6.5;
const CELL = 16;
const CROSS_AT = 2.2; // middle of the zebra, from the junction trim

export class PedGraph {
  readonly nodes: PNode[] = [];
  readonly doors: Door[] = [];
  readonly doorsOf = new Map<string, Door[]>();
  readonly stops = new Map<string, StopSpot>();
  private grid = new Map<string, number[]>();
  /** Sidewalk end nodes per road end key and side (+1 = right of the end's outward direction). */
  private ends = new Map<string, number>();
  private landings = new Map<string, number>();
  /** Road centre-line segments for "does this path cross a road" checks. */
  private roadSegs = new Map<string, [Vec, Vec][]>();
  private bldGrid = new Map<string, Building[]>();

  constructor(private geo: MapGeometry) {
    for (const rg of geo.roads.values()) this.indexRoad(rg);
    for (const b of geo.data.buildings) {
      const bb = bbox(b.poly);
      for (let cx = Math.floor(bb.x0 / 32); cx <= Math.floor(bb.x1 / 32); cx++)
        for (let cy = Math.floor(bb.y0 / 32); cy <= Math.floor(bb.y1 / 32); cy++) {
          const k = `${cx},${cy}`;
          let l = this.bldGrid.get(k);
          if (!l) this.bldGrid.set(k, (l = []));
          l.push(b);
        }
    }
    for (const rg of geo.roads.values()) this.sidewalks(rg);
    for (const ng of geo.nodes.values()) this.junction(ng);
    for (const b of geo.data.buildings) this.buildingDoors(b);
    this.busStops();
  }

  // --- construction ------------------------------------------------------------------------------

  private addNode(p: Vec, road?: string): number {
    const id = this.nodes.length;
    this.nodes.push({ id, p, edges: [], road });
    const k = this.key(p[0], p[1]);
    let c = this.grid.get(k);
    if (!c) this.grid.set(k, (c = []));
    c.push(id);
    return id;
  }

  private link(a: number, b: number, cross?: Crossing): void {
    if (a === b) return;
    const len = dist(this.nodes[a].p, this.nodes[b].p);
    this.nodes[a].edges.push({ to: b, len, cross });
    this.nodes[b].edges.push({ to: a, len, cross });
  }

  private key(x: number, y: number): string {
    return `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
  }

  private indexRoad(rg: RoadGeom): void {
    const pts = rg.line.pts;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const k = `${Math.floor((a[0] + b[0]) / 64)},${Math.floor((a[1] + b[1]) / 64)}`;
      let l = this.roadSegs.get(k);
      if (!l) this.roadSegs.set(k, (l = []));
      l.push([a, b]);
    }
  }

  /** Lateral offset of the walking line from the road centre. */
  private walkOff(rg: RoadGeom): number {
    return rg.hw + rg.sw * 0.45;
  }

  /** Both sidewalks of a road as chains of nodes. */
  private sidewalks(rg: RoadGeom): void {
    if (rg.sw < 1.2) return;
    const L = rg.line.length;
    const s0 = rg.trimA, s1 = L - rg.trimB;
    if (s1 - s0 < 2) return;
    // bus shelters stand on the walking line: walk past them on the kerb side
    const detours: { side: number; a: number; b: number }[] = [];
    for (const st of this.geo.busStops) {
      const lane = this.geo.lanes.lanes.get(st.lane);
      if (!lane || lane.road !== rg.road.id) continue;
      const { t } = lane.line.at(st.s);
      const c = sub(st.p, mul(t, 1.5));
      const pr = rg.line.project(c);
      const rt = right(rg.line.at(pr.s).t);
      const side = (c[0] - rg.line.at(pr.s).p[0]) * rt[0] + (c[1] - rg.line.at(pr.s).p[1]) * rt[1] > 0 ? 1 : -1;
      detours.push({ side, a: pr.s - 3.4, b: pr.s + 3.4 });
    }
    for (const side of [-1, 1]) {
      const ss = new Set<number>([s0, s1]);
      const n = Math.max(1, Math.round((s1 - s0) / SPACING));
      for (let i = 1; i < n; i++) ss.add(s0 + ((s1 - s0) * i) / n);
      if (rg.crossA) ss.add(s0 + CROSS_AT);
      if (rg.crossB) ss.add(s1 - CROSS_AT);
      const mine = detours.filter((d) => d.side === side);
      for (const d of mine) for (const s of [d.a - 1.2, d.a, d.b, d.b + 1.2]) if (s > s0 + 0.5 && s < s1 - 0.5) ss.add(s);
      const list = [...ss].filter((s) => s >= s0 && s <= s1).sort((x, y) => x - y);
      const ids: number[] = [];
      for (const s of list) {
        const { p, t } = rg.line.at(s);
        const det = mine.some((d) => s >= d.a - 0.01 && s <= d.b + 0.01);
        const w = side * (det ? rg.hw + 0.45 : this.walkOff(rg));
        ids.push(this.addNode(add(p, mul(right(t), w)), rg.road.id));
      }
      for (let i = 1; i < ids.length; i++) this.link(ids[i - 1], ids[i]);
      // end bookkeeping: at end A the outward direction is +t (end side = road side), at B it is -t
      this.ends.set(`${rg.road.id}:a|${side}`, ids[0]);
      this.ends.set(`${rg.road.id}:b|${-side}`, ids[ids.length - 1]);
      const ia = list.indexOf(s0 + CROSS_AT), ib = list.indexOf(s1 - CROSS_AT);
      if (rg.crossA && ia >= 0) this.landings.set(`${rg.road.id}:a|${side}`, ids[ia]);
      if (rg.crossB && ib >= 0) this.landings.set(`${rg.road.id}:b|${-side}`, ids[ib]);
    }
  }

  private endPt(e: RoadEnd, u: number, w: number): { p: Vec; back: Vec } {
    const s = e.atA ? u : e.rg.line.length - u;
    const { p, t } = e.rg.line.at(s);
    const dir = e.atA ? t : mul(t, -1);
    return { p: add(p, mul(right(dir), w)), back: mul(dir, -1) };
  }

  /** Corners between neighbouring road ends, and the crossings over each end. */
  private junction(ng: NodeGeom): void {
    const ends = ng.ends.filter((e) => e.rg.sw >= 1.2);
    const n = ng.ends.length;
    if (ng.control === 'roundabout') {
      this.roundabout(ng);
      return;
    }
    // corners
    for (let i = 0; i < n && n >= 2; i++) {
      const e = ng.ends[i], f = ng.ends[(i + 1) % n];
      const A = this.ends.get(`${e.key}|1`), B = this.ends.get(`${f.key}|-1`);
      if (A === undefined || B === undefined) continue;
      const pa = this.endPt(e, e.trim, this.walkOff(e.rg)), pb = this.endPt(f, f.trim, -this.walkOff(f.rg));
      const x = lineX(pa.p, pa.back, pb.p, pb.back);
      if (x && x.t > 0 && x.u > 0 && x.t < 40 && x.u < 40) {
        const pts = quadBezier(pa.p, add(pa.p, mul(pa.back, x.t)), pb.p, 4).slice(1, -1);
        let prev = A;
        for (const q of pts) {
          const id = this.addNode(q);
          this.link(prev, id);
          prev = id;
        }
        this.link(prev, B);
      } else this.link(A, B);
    }
    // crossings: zebras where the map painted them, plain crossings at other real junctions
    for (const e of ends) {
      const zebra = e.atA ? e.rg.crossA : e.rg.crossB;
      if (zebra) {
        const a = this.landings.get(`${e.key}|-1`), b = this.landings.get(`${e.key}|1`);
        if (a === undefined || b === undefined) continue;
        const u = e.trim + CROSS_AT;
        this.link(a, b, {
          node: ng.node.id, key: e.key, signal: ng.control === 'signal',
          a: this.endPt(e, u, -e.rg.hw).p, b: this.endPt(e, u, e.rg.hw).p,
        });
      } else if (n >= 3 || n === 1) {
        const a = this.ends.get(`${e.key}|-1`), b = this.ends.get(`${e.key}|1`);
        if (a === undefined || b === undefined) continue;
        this.link(a, b, {
          node: ng.node.id, key: e.key, signal: false,
          a: this.endPt(e, e.trim, -e.rg.hw).p, b: this.endPt(e, e.trim, e.rg.hw).p,
        });
      }
    }
  }

  private roundabout(ng: NodeGeom): void {
    const R = ng.node.radius ?? 16;
    const sw = Math.max(0, ...ng.ends.map((e) => e.rg.sw));
    if (sw < 1.2) return;
    const c: Vec = [ng.node.x, ng.node.y];
    const ring: number[] = [];
    const N = 20;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      ring.push(this.addNode([c[0] + Math.cos(a) * (R + sw * 0.5), c[1] + Math.sin(a) * (R + sw * 0.5)]));
    }
    for (let i = 0; i < N; i++) this.link(ring[i], ring[(i + 1) % N]);
    const nearestRing = (p: Vec) => ring.reduce((b, id) => (dist(this.nodes[id].p, p) < dist(this.nodes[b].p, p) ? id : b), ring[0]);
    for (const e of ng.ends) {
      const A = this.ends.get(`${e.key}|-1`), B = this.ends.get(`${e.key}|1`);
      if (A !== undefined) this.link(A, nearestRing(this.nodes[A].p));
      if (B !== undefined) this.link(B, nearestRing(this.nodes[B].p));
      if (A !== undefined && B !== undefined)
        this.link(A, B, {
          node: ng.node.id, key: e.key, signal: false,
          a: this.endPt(e, e.trim, -e.rg.hw).p, b: this.endPt(e, e.trim, e.rg.hw).p,
        });
    }
  }

  /** Does the segment a-b go through a building (other than `own` near its start) or over a road? */
  private blocked(a: Vec, b: Vec): boolean {
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    const seen = new Set<Building>();
    for (let cx = Math.floor(x0 / 32); cx <= Math.floor(x1 / 32); cx++)
      for (let cy = Math.floor(y0 / 32); cy <= Math.floor(y1 / 32); cy++)
        for (const bd of this.bldGrid.get(`${cx},${cy}`) ?? []) {
          if (seen.has(bd)) continue;
          seen.add(bd);
          if (segPoly(a, b, bd.poly)) return true;
        }
    for (let cx = Math.floor(x0 / 64) - 1; cx <= Math.floor(x1 / 64) + 1; cx++)
      for (let cy = Math.floor(y0 / 64) - 1; cy <= Math.floor(y1 / 64) + 1; cy++)
        for (const [p, q] of this.roadSegs.get(`${cx},${cy}`) ?? []) if (segX(a, b, p, q)) return true;
    return false;
  }

  private buildingDoors(b: Building): void {
    const out: Door[] = [];
    for (const en of b.entrances) {
      if (en.kind === 'garage') continue;
      const p0 = b.poly[en.edge], p1 = b.poly[(en.edge + 1) % b.poly.length];
      const at: Vec = [p0[0] + (p1[0] - p0[0]) * en.t, p0[1] + (p1[1] - p0[1]) * en.t];
      let nrm = right(norm(sub(p1, p0)));
      if (pointInPoly(add(at, mul(nrm, 0.5)), b.poly)) nrm = mul(nrm, -1);
      const o = add(at, mul(nrm, 0.7));
      // nearest sidewalk node reachable in a straight line
      // (nearest first: the first one not blocked wins)
      // (a small search first: most doors are a few metres from the sidewalk)
      let best = -1;
      const from = add(o, mul(nrm, 0.05));
      for (const r of [12, 40]) {
        const cands: [number, number][] = [];
        for (const id of this.around(o, r)) {
          const nd = this.nodes[id];
          if (!nd.road) continue;
          const d = dist(nd.p, o);
          if (r === 40 || d <= r) cands.push([d, id]);
        }
        cands.sort((x, y) => x[0] - y[0]);
        for (const [, id] of cands)
          if (!this.blocked(from, this.nodes[id].p)) {
            best = id;
            break;
          }
        if (best >= 0) break;
      }
      if (best < 0) continue;
      const id = this.addNode(o);
      this.link(id, best);
      out.push({ b, at, out: o, n: nrm, node: id, kind: en.kind });
    }
    if (out.length) {
      this.doorsOf.set(b.id, out);
      this.doors.push(...out);
    }
  }

  private busStops(): void {
    for (const st of this.geo.busStops) {
      const lane = this.geo.lanes.lanes.get(st.lane);
      const rg = lane && this.geo.roads.get(lane.road);
      if (!lane || !rg) continue;
      const { p, t } = lane.line.at(st.s - 1.5);
      // kerb edge: from the lane centre out to the road edge, then a step onto the sidewalk
      const toKerb = rg.road.laneWidth / 2 + 0.55;
      const spot = add(p, mul(right(t), toKerb));
      const node = this.nearest(spot, 12);
      if (node < 0) continue;
      this.stops.set(st.id, { id: st.id, spot, face: Math.atan2(-t[0], t[1]), t, node });
    }
  }

  // --- queries -----------------------------------------------------------------------------------

  /** Node ids in the grid cells within r of p. */
  around(p: Vec, r: number): number[] {
    const out: number[] = [];
    const n = Math.ceil(r / CELL);
    const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const id of this.grid.get(`${cx + i},${cy + j}`) ?? []) out.push(id);
    return out;
  }

  nearest(p: Vec, maxD = 30): number {
    let best = -1;
    let bd = maxD;
    for (const id of this.around(p, maxD)) {
      if (!this.nodes[id].edges.length) continue;
      const d = dist(this.nodes[id].p, p);
      if (d < bd) (bd = d), (best = id);
    }
    return best;
  }

  /** Shortest walk between two nodes (A*). Returns node ids, or null. */
  route(from: number, to: number, maxNodes = 6000): number[] | null {
    if (from < 0 || to < 0) return null;
    if (from === to) return [from];
    const goal = this.nodes[to].p;
    const g = new Map<number, number>([[from, 0]]);
    const prev = new Map<number, number>();
    const heap = new Heap();
    heap.push(from, dist(this.nodes[from].p, goal));
    const closed = new Set<number>();
    while (heap.size && closed.size < maxNodes) {
      const id = heap.pop();
      if (id === to) break;
      if (closed.has(id)) continue;
      closed.add(id);
      const gi = g.get(id)!;
      for (const e of this.nodes[id].edges) {
        // crossings cost a little extra (people prefer to stay on their side)
        const ng = gi + e.len + (e.cross ? (e.cross.signal ? 6 : 10) : 0);
        if (ng < (g.get(e.to) ?? Infinity)) {
          g.set(e.to, ng);
          prev.set(e.to, id);
          heap.push(e.to, ng + dist(this.nodes[e.to].p, goal));
        }
      }
    }
    if (!prev.has(to)) return null;
    const out = [to];
    let cur = to;
    while (cur !== from) {
      cur = prev.get(cur)!;
      out.push(cur);
    }
    return out.reverse();
  }

  edge(a: number, b: number): PEdge | undefined {
    return this.nodes[a].edges.find((e) => e.to === b);
  }
}

/** Minimal binary heap of (id, priority). */
class Heap {
  private ids: number[] = [];
  private pr: number[] = [];
  get size(): number {
    return this.ids.length;
  }
  push(id: number, p: number): void {
    const { ids, pr } = this;
    ids.push(id);
    pr.push(p);
    let i = ids.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (pr[j] <= pr[i]) break;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      [pr[i], pr[j]] = [pr[j], pr[i]];
      i = j;
    }
  }
  pop(): number {
    const { ids, pr } = this;
    const top = ids[0];
    const li = ids.pop()!, lp = pr.pop()!;
    if (ids.length) {
      ids[0] = li;
      pr[0] = lp;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < ids.length && pr[l] < pr[m]) m = l;
        if (r < ids.length && pr[r] < pr[m]) m = r;
        if (m === i) break;
        [ids[i], ids[m]] = [ids[m], ids[i]];
        [pr[i], pr[m]] = [pr[m], pr[i]];
        i = m;
      }
    }
    return top;
  }
}

function segX(a: Vec, b: Vec, p: Vec, q: Vec): boolean {
  const x = lineX(a, sub(b, a), p, sub(q, p));
  return !!x && x.t > 0 && x.t < 1 && x.u >= 0 && x.u <= 1;
}

function segPoly(a: Vec, b: Vec, poly: Vec[]): boolean {
  for (let i = 0; i < poly.length; i++) if (segX(a, b, poly[i], poly[(i + 1) % poly.length])) return true;
  return pointInPoly(b, poly);
}
