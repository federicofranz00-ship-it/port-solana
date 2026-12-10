import type { MapNode, Road, RoadKind, Vec } from '../../types';
import { sub } from '../../geom';

/** What a drawn line becomes: lanes, widths, speed. Higher ranks are bigger roads. */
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
  rank: number;
}

export const ATTR = {
  street: { kind: 'street', lanesF: 1, lanesB: 1, laneWidth: 3.4, sidewalk: 3, speed: 40, rank: 1 },
  border: { kind: 'street', lanesF: 1, lanesB: 1, laneWidth: 3.4, sidewalk: 3, speed: 45, rank: 2 },
  wide: { kind: 'street', lanesF: 2, lanesB: 2, laneWidth: 3.4, sidewalk: 3.5, speed: 50, rank: 3 },
  avenue: { kind: 'avenue', lanesF: 2, lanesB: 2, laneWidth: 3.5, sidewalk: 4, speed: 60, median: 4, rank: 4 },
  rural: { kind: 'street', lanesF: 1, lanesB: 1, laneWidth: 3.5, sidewalk: 0, speed: 80, rank: 2 },
  lane: { kind: 'street', lanesF: 1, lanesB: 1, laneWidth: 3.2, sidewalk: 2, speed: 30, rank: 1 },
  alley: { kind: 'alley', lanesF: 1, lanesB: 0, laneWidth: 4, sidewalk: 0, speed: 20, markings: false, rank: 0 },
} satisfies Record<string, LineAttr>;

/** Node and road table with short ids. */
export class Roads {
  nodes: MapNode[] = [];
  roads: Road[] = [];
  private nid = 0;
  private rid = 0;
  private index = new Map<string, MapNode>();
  node(p: Vec, extra: Partial<MapNode> = {}): MapNode {
    const n: MapNode = { id: `n${this.nid++}`, x: Math.round(p[0] * 10) / 10, y: Math.round(p[1] * 10) / 10, ...extra };
    this.nodes.push(n);
    this.index.set(n.id, n);
    return n;
  }
  road(a: MapNode, b: MapNode, attr: Omit<Road, 'id' | 'a' | 'b'>, pts: Vec[] = []): Road {
    const r: Road = { id: `r${this.rid++}`, a: a.id, b: b.id, ...attr };
    const inner = pts.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as Vec);
    if (inner.length) r.points = inner;
    this.roads.push(r);
    return r;
  }
  byId(id: string): MapNode {
    return this.index.get(id)!;
  }
}

export function roadOf(attr: LineAttr): Omit<Road, 'id' | 'a' | 'b'> {
  const r: Omit<Road, 'id' | 'a' | 'b'> = { kind: attr.kind, lanesF: attr.lanesF, lanesB: attr.lanesB, laneWidth: attr.laneWidth, sidewalk: attr.sidewalk, speed: attr.speed };
  if (attr.median) r.median = attr.median;
  if (attr.markings === false) r.markings = false;
  if (attr.name) r.name = attr.name;
  return r;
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
