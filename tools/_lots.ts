import { readFileSync } from 'node:fs';
import { buildMap } from '../src/map/build';
const map = JSON.parse(readFileSync(process.argv[2] ?? 'public/maps/city.json', 'utf8'));
const geo = buildMap(map);
const roads = [...geo.roads.values()];
const segD = (p: number[], a: number[], b: number[]) => { const dx = b[0]-a[0], dy = b[1]-a[1]; const L = dx*dx+dy*dy || 1; let t = ((p[0]-a[0])*dx+(p[1]-a[1])*dy)/L; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0]-a[0]-t*dx, p[1]-a[1]-t*dy); };
const pave = map.lots.filter((l: any) => l.kind === 'apron' || (l.kind === 'generic' && l.surface === 'asphalt'));
const box = (poly: number[][]) => [Math.min(...poly.map(p=>p[0])), Math.min(...poly.map(p=>p[1])), Math.max(...poly.map(p=>p[0])), Math.max(...poly.map(p=>p[1]))];
const pb = pave.map((l: any) => box(l.poly));
let ok = 0, bad: any[] = [];
for (const l of map.lots) {
  if (l.kind !== 'parking') continue;
  const [x0,y0,x1,y1] = box(l.poly);
  // edge midpoints + vertices
  const pts: number[][] = [...l.poly]; for (let i = 0; i < l.poly.length; i++) { const a = l.poly[i], b = l.poly[(i+1)%l.poly.length]; pts.push([(a[0]+b[0])/2,(a[1]+b[1])/2]); }
  let road = false;
  for (const r of roads) { const rb = r.line.pts; if (Math.min(...rb.map(p=>p[0])) > x1 + 40 || Math.max(...rb.map(p=>p[0])) < x0 - 40 || Math.min(...rb.map(p=>p[1])) > y1 + 40 || Math.max(...rb.map(p=>p[1])) < y0 - 40) continue;
    for (const p of pts) { const pr = r.line.project(p as any); if (pr.d < r.hw + r.sw + 1.6) { road = true; break; } } if (road) break; }
  const paved = pb.some((b: number[]) => b[0] < x1 + 1 && b[2] > x0 - 1 && b[1] < y1 + 1 && b[3] > y0 - 1);
  if (road) ok++; else if (paved) ok++; else bad.push([l.id, Math.round((x0+x1)/2), Math.round((y0+y1)/2), Math.round(x1-x0), Math.round(y1-y0)]);
}
console.log('parking lots', ok + bad.length, 'connected', ok, 'cut off', bad.length);
console.log(bad.slice(0, 12).map(b => b.join(' ')).join('\n'));
