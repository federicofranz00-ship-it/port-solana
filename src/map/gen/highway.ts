import type { MapData, MapNode, Road, Vec } from '../types';

/**
 * The Bayline Freeway: a 5 + 5 lane highway that wraps the district on the west, north and east
 * (about 4.7 km). Its ends continue Ocean Drive at both ends of the beach, and two ramps join the
 * north-west and north-east corners of the street grid. No sidewalks, no signals on the main line
 * (the ramps get stop signs), 130 km/h.
 *
 * Idempotent: an older copy (ids starting with `hw`) is removed first. Run on a saved map with
 * `npx tsx tools/add-highway.ts`.
 */
export function addHighway(data: MapData): void {
  data.roads = data.roads.filter((r) => !r.id.startsWith('hw'));
  data.nodes = data.nodes.filter((n) => !n.id.startsWith('hw'));

  const deg = new Map<string, number>();
  for (const r of data.roads) for (const id of [r.a, r.b]) deg.set(id, (deg.get(id) ?? 0) + 1);
  const coastalEnds = new Set<string>();
  for (const r of data.roads) if (r.kind === 'coastal') for (const id of [r.a, r.b]) if (deg.get(id) === 1) coastalEnds.add(id);
  const ends = data.nodes.filter((n) => coastalEnds.has(n.id)).sort((a, b) => a.x - b.x);
  if (ends.length < 2) throw new Error('addHighway: Ocean Drive needs two dead ends');
  const west = ends[0], east = ends[ends.length - 1];
  // the street-grid corners nearest the top-left and top-right of the district
  const usable = data.nodes.filter((n) => (deg.get(n.id) ?? 0) === 2);
  const nw = usable.reduce((a, b) => (b.x + b.y < a.x + a.y ? b : a));
  const ne = usable.reduce((a, b) => (b.x - b.y > a.x - a.y ? b : a));

  const B = { x0: -200, y0: -200, x1: 1720, y1: data.bounds.y1 };
  const oldB = data.bounds;
  // sea and beach reach the new edges
  for (const lot of data.lots) {
    if (lot.kind !== 'sea' && lot.kind !== 'beach') continue;
    lot.poly = lot.poly.map(([x, y]) => [x <= oldB.x0 + 0.01 ? B.x0 : x >= oldB.x1 - 0.01 ? B.x1 : x, y]);
  }
  data.bounds = B;

  const Y = -120; // north leg
  const XW = -140, XE = 1640; // west and east legs
  const j1: MapNode = { id: 'hw_j1', x: nw.x, y: Y };
  const j2: MapNode = { id: 'hw_j2', x: ne.x, y: Y };
  // where the full freeway narrows to 2 + 2 before meeting Ocean Drive
  const R = 95; // bottom corners: quarter circles into the 2 + 2 sections
  const yS = west.y - 8, yE = east.y - 8;
  const sw: MapNode = { id: 'hw_sw', x: XW + R, y: yS };
  const se: MapNode = { id: 'hw_se', x: XE - R, y: yE };
  const arc = (cx: number, cy: number, from: number, to: number): Vec[] => {
    const out: Vec[] = [];
    for (let k = 1; k < 4; k++) {
      const a = from + ((to - from) * k) / 4;
      out.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
    }
    return out;
  };
  data.nodes.push(j1, j2, sw, se);

  const hw = (id: string, a: string, b: string, points: Vec[]): Road => ({
    id, a, b, points, kind: 'highway', name: 'Bayline Freeway',
    lanesF: 5, lanesB: 5, laneWidth: 3.7, median: 3, sidewalk: 0, speed: 130,
  });
  const taper = (id: string, a: string, b: string): Road => ({
    id, a, b, kind: 'highway', name: 'Bayline Freeway', lanesF: 2, lanesB: 2, laneWidth: 3.6, median: 0, sidewalk: 0, speed: 90,
  });
  const ramp = (id: string, a: string, b: string): Road => ({
    id, a, b, kind: 'street', name: 'Freeway Ramp', lanesF: 2, lanesB: 2, laneWidth: 3.5, sidewalk: 0, speed: 70,
  });

  data.roads.push(
    taper('hw_ws', west.id, sw.id),
    hw('hw_w', sw.id, j1.id, [
      ...arc(XW + R, yS - R, Math.PI / 2, Math.PI),
      [XW, yS - R],
      [XW, 1000],
      [XW, 600],
      [XW, 250],
      [XW + 2, 60],
      [XW + 20, Y + 80],
      [XW + 65, Y + 20],
      [XW + 130, Y],
    ]),
    hw('hw_n', j1.id, j2.id, [
      [j1.x + (j2.x - j1.x) * 0.33, Y - 8],
      [j1.x + (j2.x - j1.x) * 0.66, Y + 8],
    ]),
    hw('hw_e', j2.id, se.id, [
      [XE - 130, Y],
      [XE - 65, Y + 20],
      [XE - 20, Y + 80],
      [XE - 2, 60],
      [XE, 250],
      [XE, 600],
      [XE, 1000],
      [XE, yE - R],
      ...arc(XE - R, yE - R, 0, Math.PI / 2),
    ]),
    taper('hw_es', se.id, east.id),
    ramp('hw_rw', nw.id, j1.id),
    ramp('hw_re', ne.id, j2.id),
  );
}
