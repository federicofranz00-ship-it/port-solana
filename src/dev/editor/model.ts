import { buildMap, type MapGeometry, shapeBox } from '../../map/build';
import { add, centroid, dist, mul, norm, pointInPoly, polyArea, sub } from '../../map/geom';
import type { Vec } from '../../map/types';
import type { Building, BuildingType, Lot, MapData, MapNode, Prop, PropType, Road } from '../../map/types';

export type Sel =
  | { kind: 'node'; id: string }
  | { kind: 'road'; id: string }
  | { kind: 'building'; id: string }
  | { kind: 'lot'; id: string }
  | { kind: 'prop'; id: string };

export type RoadPreset = Omit<Road, 'id' | 'a' | 'b' | 'points'>;

export const ROAD_PRESETS: Record<string, RoadPreset> = {
  'Street 1+1': { kind: 'street', lanesF: 1, lanesB: 1, laneWidth: 3.4, sidewalk: 3, speed: 40 },
  'Street 2+2': { kind: 'street', lanesF: 2, lanesB: 2, laneWidth: 3.4, sidewalk: 4, speed: 50 },
  'One-way 2': { kind: 'street', lanesF: 2, lanesB: 0, laneWidth: 3.4, sidewalk: 3.5, speed: 50 },
  'Avenue + median': { kind: 'avenue', lanesF: 2, lanesB: 2, laneWidth: 3.4, sidewalk: 4, speed: 60, median: 4 },
  'Coastal 1+1': { kind: 'coastal', lanesF: 1, lanesB: 1, laneWidth: 3.6, sidewalk: 4, speed: 60 },
  Alley: { kind: 'alley', lanesF: 1, lanesB: 0, laneWidth: 4, sidewalk: 0, speed: 20, markings: false },
};

const ensureCW = (p: Vec[]): Vec[] => (polyArea(p) >= 0 ? p : p.slice().reverse());

/** Editable map: working data, generated geometry, undo history. */
export class EditorModel {
  data: MapData;
  geo!: MapGeometry;
  boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
  buildMs = 0;
  dirty = false;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private listeners = new Set<() => void>();

  constructor(data: MapData) {
    this.data = data;
    this.rebuild();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    for (const l of this.listeners) l();
  }

  /** Regenerates junctions, markings, lanes. */
  rebuild(): void {
    const t = performance.now();
    this.geo = buildMap(this.data);
    this.boxes = this.geo.shapes.map(shapeBox);
    this.buildMs = performance.now() - t;
  }

  /** Call before a change: remembers the current state for undo. */
  checkpoint(): void {
    this.undoStack.push(JSON.stringify(this.data));
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack.length = 0;
    this.dirty = true;
  }

  /** Change wrapper: checkpoint, mutate, rebuild, notify. */
  edit(fn: (d: MapData) => void): void {
    this.checkpoint();
    fn(this.data);
    this.rebuild();
    this.emit();
  }

  undo(): boolean {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.redoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(s);
    this.rebuild();
    this.emit();
    return true;
  }

  redo(): boolean {
    const s = this.redoStack.pop();
    if (!s) return false;
    this.undoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(s);
    this.rebuild();
    this.emit();
    return true;
  }

  load(data: MapData): void {
    this.data = data;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.dirty = false;
    this.rebuild();
    this.emit();
  }

  // --- lookups -------------------------------------------------------------------------------

  node(id: string): MapNode | undefined {
    return this.data.nodes.find((n) => n.id === id);
  }
  road(id: string): Road | undefined {
    return this.data.roads.find((r) => r.id === id);
  }
  building(id: string): Building | undefined {
    return this.data.buildings.find((b) => b.id === id);
  }
  lot(id: string): Lot | undefined {
    return this.data.lots.find((l) => l.id === id);
  }
  prop(id: string): Prop | undefined {
    return this.data.props.find((p) => p.id === id);
  }

  nextId(prefix: string, list: { id: string }[]): string {
    let max = -1;
    for (const { id } of list) {
      if (!id.startsWith(prefix)) continue;
      const n = Number(id.slice(prefix.length));
      if (Number.isFinite(n) && n > max) max = n;
    }
    return `${prefix}${max + 1}`;
  }

  // --- hit testing ---------------------------------------------------------------------------

  /** Topmost selectable thing at p; `tol` is the pick radius in meters. */
  pick(p: Vec, tol: number): Sel | null {
    let best: { sel: Sel; d: number } | null = null;
    const consider = (sel: Sel, d: number) => {
      if (d <= tol && (!best || d < best.d)) best = { sel, d };
    };
    for (const n of this.data.nodes) consider({ kind: 'node', id: n.id }, dist(p, [n.x, n.y]));
    if (best) return (best as { sel: Sel }).sel;
    for (const pr of this.data.props) consider({ kind: 'prop', id: pr.id }, Math.max(0, dist(p, [pr.x, pr.y]) - 0.6));
    if (best) return (best as { sel: Sel }).sel;
    for (let i = this.data.buildings.length - 1; i >= 0; i--) {
      const b = this.data.buildings[i];
      if (pointInPoly(p, b.poly)) return { kind: 'building', id: b.id };
    }
    for (const rg of this.geo.roads.values()) {
      const { d } = rg.line.project(p);
      consider({ kind: 'road', id: rg.road.id }, Math.max(0, d - rg.hw));
    }
    if (best) return (best as { sel: Sel }).sel;
    for (let i = this.data.lots.length - 1; i >= 0; i--) {
      const l = this.data.lots[i];
      if (pointInPoly(p, l.poly)) return { kind: 'lot', id: l.id };
    }
    return null;
  }

  // --- operations ----------------------------------------------------------------------------

  /** Returns the node at p (within tol) or creates one (no checkpoint: call inside edit()). */
  nodeAt(d: MapData, p: Vec, tol: number): MapNode {
    let best: MapNode | undefined;
    let bd = tol;
    for (const n of d.nodes) {
      const dd = dist(p, [n.x, n.y]);
      if (dd <= bd) {
        bd = dd;
        best = n;
      }
    }
    if (best) return best;
    // On a road (asphalt or its sidewalks): split it so the new node becomes a junction, or
    // reuse the end node when the point is close to an end.
    let hit: { id: string; s: number; len: number; dd: number } | null = null;
    for (const rg of this.geo.roads.values()) {
      const { s, d: dd } = rg.line.project(p);
      if (dd <= rg.hw + rg.sw && (!hit || dd < hit.dd)) hit = { id: rg.road.id, s, len: rg.line.length, dd };
    }
    if (hit) {
      const r = d.roads.find((x) => x.id === hit.id)!;
      const end = hit.s < 6 ? r.a : hit.s > hit.len - 6 ? r.b : null;
      const n = end && d.nodes.find((x) => x.id === end);
      return n || this.splitRoad(d, hit.id, p);
    }
    const n: MapNode = { id: this.nextId('n', d.nodes), x: round(p[0]), y: round(p[1]) };
    d.nodes.push(n);
    return n;
  }

  /** Splits a road at the point closest to p. */
  splitRoad(d: MapData, roadId: string, p: Vec): MapNode {
    const rg = this.geo.roads.get(roadId)!;
    const r = d.roads.find((x) => x.id === roadId)!;
    const { s } = rg.line.project(p);
    const at = rg.line.at(s).p;
    const n: MapNode = { id: this.nextId('n', d.nodes), x: round(at[0]), y: round(at[1]) };
    d.nodes.push(n);
    const before: Vec[] = [], after: Vec[] = [];
    for (const c of r.points ?? []) (rg.line.project(c).s < s ? before : after).push(c);
    const r2: Road = { ...r, id: this.nextId('r', d.roads), a: n.id, points: after.length ? after : undefined };
    r.b = n.id;
    r.points = before.length ? before : undefined;
    d.roads.push(r2);
    return n;
  }

  addRoad(d: MapData, a: string, b: string, preset: RoadPreset): Road | null {
    if (a === b) return null;
    if (d.roads.some((r) => (r.a === a && r.b === b) || (r.a === b && r.b === a))) return null;
    const r: Road = { id: this.nextId('r', d.roads), a, b, ...structuredClone(preset) };
    d.roads.push(r);
    return r;
  }

  /** Inserts a spline control point into a road at the point nearest p. */
  addControlPoint(d: MapData, roadId: string, p: Vec): number {
    const rg = this.geo.roads.get(roadId)!;
    const r = d.roads.find((x) => x.id === roadId)!;
    const { s } = rg.line.project(p);
    const pts = r.points ?? [];
    const i = pts.filter((c) => rg.line.project(c).s < s).length;
    pts.splice(i, 0, [round(p[0]), round(p[1])]);
    r.points = pts;
    return i;
  }

  remove(d: MapData, sel: Sel): void {
    if (sel.kind === 'node') {
      d.roads = d.roads.filter((r) => r.a !== sel.id && r.b !== sel.id);
      d.nodes = d.nodes.filter((n) => n.id !== sel.id);
    } else if (sel.kind === 'road') {
      const r = d.roads.find((x) => x.id === sel.id);
      d.roads = d.roads.filter((x) => x.id !== sel.id);
      // drop nodes left without roads
      if (r)
        for (const nid of [r.a, r.b])
          if (!d.roads.some((x) => x.a === nid || x.b === nid)) d.nodes = d.nodes.filter((n) => n.id !== nid);
    } else if (sel.kind === 'building') d.buildings = d.buildings.filter((x) => x.id !== sel.id);
    else if (sel.kind === 'lot') d.lots = d.lots.filter((x) => x.id !== sel.id);
    else d.props = d.props.filter((x) => x.id !== sel.id);
  }

  /** Merges node `from` into node `into` (drag one node onto another). */
  mergeNodes(d: MapData, from: string, into: string): void {
    for (const r of d.roads) {
      if (r.a === from) r.a = into;
      if (r.b === from) r.b = into;
    }
    d.roads = d.roads.filter((r) => r.a !== r.b);
    const seen = new Set<string>();
    d.roads = d.roads.filter((r) => {
      const k = [r.a, r.b].sort().join('|');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    d.nodes = d.nodes.filter((n) => n.id !== from);
  }

  addBuilding(d: MapData, poly: Vec[], type: BuildingType): Building {
    const b: Building = {
      id: this.nextId('b', d.buildings),
      type,
      poly: ensureCW(poly.map(([x, y]) => [round(x), round(y)] as Vec)),
      floors: type === 'house' ? 1 : type === 'apartment' || type === 'office' || type === 'hotel' ? 4 : 1,
      entrances: [],
    };
    b.entrances = [{ edge: this.streetEdge(b.poly), t: 0.5, kind: 'front' }];
    d.buildings.push(b);
    return b;
  }

  /** Index of the footprint edge whose outside faces the nearest road. */
  streetEdge(poly: Vec[]): number {
    let best = 0, bd = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const along = norm(sub(b, a));
      const out: Vec = [along[1], -along[0]];
      const probe = add(mul(add(a, b), 0.5), mul(out, 4));
      for (const rg of this.geo.roads.values()) {
        const { d } = rg.line.project(probe);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
    }
    return best;
  }

  addLot(d: MapData, poly: Vec[], kind: Lot['kind'], surface: Lot['surface']): Lot {
    const l: Lot = { id: this.nextId('lot', d.lots), kind, surface, poly: ensureCW(poly.map(([x, y]) => [round(x), round(y)] as Vec)) };
    d.lots.push(l);
    return l;
  }

  addProp(d: MapData, p: Vec, type: PropType): Prop {
    const pr: Prop = { id: this.nextId('p', d.props), type, x: round(p[0]), y: round(p[1]), rot: 0 };
    if (type === 'parked_car') Object.assign(pr, { w: 4.7, h: 1.85 });
    if (type === 'gas_canopy') Object.assign(pr, { w: 22, h: 14 });
    d.props.push(pr);
    return pr;
  }

  /** Rotates a polygon item about its centroid. */
  rotatePoly(poly: Vec[], angle: number): Vec[] {
    const c = centroid(poly);
    const cs = Math.cos(angle), sn = Math.sin(angle);
    return poly.map(([x, y]) => {
      const dx = x - c[0], dy = y - c[1];
      return [round(c[0] + dx * cs - dy * sn), round(c[1] + dx * sn + dy * cs)] as Vec;
    });
  }
}

export const round = (v: number) => Math.round(v * 100) / 100;
