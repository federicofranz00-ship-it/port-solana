import { readFileSync } from 'node:fs';
import { buildMap } from '../src/map/build.ts';
import { RoadGraph } from '../src/traffic/graph.ts';
const map = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const geo = buildMap(map);
const g = new RoadGraph(geo);
const start = ([0, 30, 60, 120, 250].map((d) => g.nearest([map.spawn.x + d, map.spawn.y]))).find((x) => x)!.lane;
const all = [...geo.lanes.lanes.values()];
const fwd = new Set([start.id]), back = new Set([start.id]);
const rev = new Map<string, string[]>();
for (const l of all) for (const c of g.exits(l)) (rev.get(c.to) ?? rev.set(c.to, []).get(c.to)!).push(l.id);
let q = [start.id];
while (q.length) { const id = q.pop()!; for (const c of g.exits(g.lane(id)!)) if (g.lane(c.to) && !fwd.has(c.to)) fwd.add(c.to), q.push(c.to); }
q = [start.id];
while (q.length) { const id = q.pop()!; for (const p of rev.get(id) ?? []) if (!back.has(p)) back.add(p), q.push(p); }
const kind = (l: { road: string }) => geo.roads.get(l.road)?.road.kind ?? 'ring';
const report = (name: string, set: Set<string>) => {
  const miss = all.filter((l) => !set.has(l.id));
  const byKind: Record<string, number> = {};
  for (const l of miss) byKind[kind(l)] = (byKind[kind(l)] ?? 0) + 1;
  console.log(name, set.size, '/', all.length, byKind, miss.slice(0, 6).map((l) => l.line.pts[0].map(Math.round).join(',')));
};
report('reachable from spawn', fwd);
report('can get back to spawn', back);
