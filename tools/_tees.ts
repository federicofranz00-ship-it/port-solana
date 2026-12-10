import { readFileSync } from 'node:fs';
import { districtAt } from '../src/map/gen/city/geo.ts';
const m = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const name = process.argv[3];
const N = new Map(m.nodes.map((n: any) => [n.id, n]));
const at = new Map<string, any[]>();
for (const r of m.roads) for (const k of [r.a, r.b]) (at.get(k) ?? at.set(k, []).get(k)!).push(r);
for (const [k, rs] of at) {
  const on = rs.filter((r) => r.name === name);
  if (on.length !== 2 || rs.length !== 3) continue;
  const n: any = N.get(k);
  const side = rs.find((r) => r.name !== name);
  const o: any = N.get(side.a === k ? side.b : side.a);
  const dx = o.x - n.x, dy = o.y - n.y, L = Math.hypot(dx, dy);
  const other = districtAt([n.x - (dx / L) * 60, n.y - (dy / L) * 60]);
  console.log(Math.round(n.x), Math.round(n.y), 'street side', districtAt([n.x + (dx / L) * 60, n.y + (dy / L) * 60])?.zone, '| other side', other?.zone, side.name ?? side.kind);
}
