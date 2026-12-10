import type { Lot, MapData, Vec } from '../../types';
import { polyArea, rectPoly } from '../../geom';
import { W, geography, stripPoly } from './geo';
import { buildNet } from './net';
import { populate } from './blocks';

/**
 * The first city: a ~11 x 11 km coastal city on a bay (see geo.ts for the layout). Run once by
 * `npm run gen:map`; the JSON it writes is the map the game loads.
 */

export const AIRPORT: Vec[] = [[2060, 3640], [3700, 3640], [3700, 5020], [2060, 5020]];
export const GOLF: Vec[][] = [
  [[2950, 8250], [3650, 8250], [3650, 8800], [2950, 8800]],
  [[8180, 400], [8560, 400], [8560, 1050], [8180, 1050]].map(([x, y]) => [x + 520, y] as Vec),
];
export const PARKS: Vec[][] = [
  [[6380, 5420], [6560, 5420], [6560, 5800], [6380, 5800]],
  [[4420, 2300], [4650, 2300], [4650, 2520], [4420, 2520]],
  [[2700, 10050], [3000, 10050], [3000, 10300], [2700, 10300]],
];

const PAVED: Vec[][] = [
  [[5490, 5270], [6440, 5270], [6440, 6095], [5490, 6095]],
  [[5600, 6335], [6480, 6335], [6540, 7230], [6100, 7520], [5590, 7110]],
  [[8800, 5700], [9420, 5700], [9400, 7020], [8860, 7020]],
];

/** A polygon pushed out from its centroid by `d` (beach strips are long and thin: use the local normal). */
function outset(poly: Vec[], d: number): Vec[] {
  return poly.map((p, i) => {
    const a = poly[(i - 1 + poly.length) % poly.length], b = poly[(i + 1) % poly.length];
    const t = [b[0] - a[0], b[1] - a[1]];
    const L = Math.hypot(t[0], t[1]) || 1;
    const n: Vec = [-t[1] / L, t[0] / L];
    const s = polyArea(poly) >= 0 ? -1 : 1;
    return [p[0] + n[0] * d * s, p[1] + n[1] * d * s] as Vec;
  });
}

export function generateCity(seed = 11): MapData {
  const g = geography(seed);
  const lots: Lot[] = [];
  let lid = 0;
  const lot = (kind: Lot['kind'], surface: Lot['surface'], poly: Vec[]) => {
    lots.push({ id: `l${lid++}`, kind, surface, poly: clockwise(poly.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as Vec)) });
  };
  const rivers = g.rivers.map((r) => stripPoly(r.pts, r.w0, r.w1));
  // nothing is built on the beach (streets included)
  const keepOut = [AIRPORT, ...GOLF, ...PARKS, ...g.beaches.map((b) => outset(b, 6))];
  const net = buildNet(seed, [g.mainland, ...g.islands.map((i) => i.poly)], [...rivers, ...g.lakes], g.coast, keepOut);

  // land first, then what sits on it, then water cut into it
  lot('land', 'grass', g.mainland);
  for (const i of g.islands) lot('land', 'grass', i.poly);
  for (const f of net.fills) lot('land', 'grass', f);
  // swamp and farmland in the far west
  lot('field', 'marsh', [[-40, -40], [1320, -40], [1320, W + 40], [-40, W + 40]]);
  for (const b of g.beaches) lot('beach', 'sand', b);
  // paved ground in the dense centres (kept inland of the shore and the river)
  for (const p of PAVED) lot('plaza', 'concrete', p);
  for (const r of rivers) lot('water', 'water', r);
  for (const l of g.lakes) lot('water', 'water', l);

  const data: MapData = {
    version: 1,
    name: 'city',
    bounds: { x0: 0, y0: 0, x1: W, y1: W },
    ground: 'water',
    spawn: { x: net.spawnHint[0], y: net.spawnHint[1] },
    nodes: net.nodes,
    roads: net.roads,
    lots,
    buildings: [],
    props: [],
  };
  populate(data, net, seed, { airport: AIRPORT, golf: GOLF, parks: PARKS, islands: g.islands });
  return data;
}

/** Footprints are stored clockwise on screen (positive shoelace area with y down). */
export function clockwise(p: Vec[]): Vec[] {
  return polyArea(p) >= 0 ? p : p.slice().reverse();
}

export { rectPoly };
