/**
 * Checks the street network of a map for the faults that make junctions look broken.
 *   npx tsx tools/check-roads.ts [map.json]
 * Reports: junctions with more than 4 arms, arms meeting at a sharp angle, very short roads, roads
 * eaten by their junctions, ground roads crossing without a junction, signal/stop poles standing
 * in a road, and dead ends.
 */
import { readFileSync } from 'node:fs';
import type { MapData, Vec } from '../src/map/types.ts';
import { buildMap } from '../src/map/build.ts';
import { cross, dist, dot, sub } from '../src/map/geom.ts';

const file = process.argv[2] ?? 'public/maps/city.json';
const data = JSON.parse(readFileSync(file, 'utf8')) as MapData;
const geo = buildMap(data);
const ground = (id: string) => (geo.data.nodes.find((n) => n.id === id)?.level ?? 0) === 0;
const at = (p: Vec) => `(${Math.round(p[0])},${Math.round(p[1])})`;

const out: Record<string, string[]> = { arms: [], angle: [], short: [], eaten: [], crossing: [], pole: [], dead: [] };

for (const ng of geo.nodes.values()) {
  const n = ng.node;
  if ((n.level ?? 0) !== 0 || ng.control === 'roundabout') continue;
  const ends = ng.ends.filter((e) => e.rg.road.kind !== 'highway');
  if (ends.length === 1) out.dead.push(at([n.x, n.y]));
  if (ends.length > 4) out.arms.push(`${at([n.x, n.y])} ${ends.length} arms`);
  if (ends.length >= 2) {
    const a = ends.map((e) => Math.atan2(e.dir[1], e.dir[0])).sort((x, y) => x - y);
    let min = Infinity;
    for (let i = 0; i < a.length; i++) {
      const d = i + 1 < a.length ? a[i + 1] - a[i] : a[0] + 2 * Math.PI - a[i];
      min = Math.min(min, d);
    }
    const deg = (min * 180) / Math.PI;
    if (ends.length >= 3 && deg < 50) out.angle.push(`${at([n.x, n.y])} ${deg.toFixed(0)}°`);
    // a two-way node that kinks hard is a broken road
    if (ends.length === 2 && deg < 120) out.angle.push(`${at([n.x, n.y])} bend ${deg.toFixed(0)}°`);
  }
}

for (const rg of geo.roads.values()) {
  const r = rg.road;
  if (r.kind === 'highway' || !ground(r.a)) continue;
  const L = rg.line.length;
  if (L < 30) out.short.push(`${r.id} ${r.name ?? r.kind} ${L.toFixed(0)} m at ${at(rg.line.at(L / 2).p)}`);
  if (rg.trimA + rg.trimB > L * 0.85) out.eaten.push(`${r.id} ${r.name ?? r.kind} ${L.toFixed(0)} m, trims ${rg.trimA.toFixed(0)}+${rg.trimB.toFixed(0)}`);
}

// ground roads crossing each other away from a shared node
type Seg = { a: Vec; b: Vec; road: string; ends: [string, string] };
const CELL = 100;
const grid = new Map<string, Seg[]>();
const groundRoads = [...geo.roads.values()].filter((rg) => rg.road.kind !== 'highway' && ground(rg.road.a) && ground(rg.road.b));
for (const rg of groundRoads) {
  const P = rg.line.pts;
  for (let i = 1; i < P.length; i++) {
    const s: Seg = { a: P[i - 1], b: P[i], road: rg.road.id, ends: [rg.road.a, rg.road.b] };
    const x0 = Math.floor(Math.min(s.a[0], s.b[0]) / CELL), x1 = Math.floor(Math.max(s.a[0], s.b[0]) / CELL);
    const y0 = Math.floor(Math.min(s.a[1], s.b[1]) / CELL), y1 = Math.floor(Math.max(s.a[1], s.b[1]) / CELL);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) (grid.get(`${x},${y}`) ?? grid.set(`${x},${y}`, []).get(`${x},${y}`)!).push(s);
  }
}
const seen = new Set<string>();
for (const segs of grid.values())
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const s = segs[i], t = segs[j];
      if (s.road === t.road || s.ends.some((e) => t.ends.includes(e))) continue;
      const d = sub(s.b, s.a), e = sub(t.b, t.a);
      const den = cross(d, e);
      if (Math.abs(den) < 1e-9) continue;
      const w = sub(t.a, s.a);
      const u = cross(w, e) / den, v = cross(w, d) / den;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      const key = [s.road, t.road].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      out.crossing.push(`${s.road} x ${t.road} at ${at([s.a[0] + d[0] * u, s.a[1] + d[1] * u])}`);
    }

// poles inside the asphalt of a road
const near = (p: Vec) => {
  const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL);
  const r: Seg[] = [];
  for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) r.push(...(grid.get(`${x},${y}`) ?? []));
  return r;
};
for (const d of geo.decor) {
  if (d.type !== 'traffic_light' && d.type !== 'stop_sign') continue;
  const p: Vec = [d.x, d.y];
  for (const s of near(p)) {
    const rg = geo.roads.get(s.road)!;
    const ab = sub(s.b, s.a);
    const k = Math.max(0, Math.min(1, dot(sub(p, s.a), ab) / (dot(ab, ab) || 1e-9)));
    const q: Vec = [s.a[0] + ab[0] * k, s.a[1] + ab[1] * k];
    if (dist(p, q) < rg.hw - 0.3) {
      out.pole.push(`${d.type} ${d.id} in ${s.road} (${rg.road.name ?? rg.road.kind}) at ${at(p)}`);
      break;
    }
  }
}

const roads = groundRoads.length;
console.log(`${file}: ${data.nodes.length} nodes, ${data.roads.length} roads (${roads} ground)`);
for (const [k, v] of Object.entries(out)) {
  console.log(`${k.padEnd(9)} ${v.length}`);
  for (const line of v.slice(0, k === 'dead' ? 0 : 12)) console.log(`    ${line}`);
}
