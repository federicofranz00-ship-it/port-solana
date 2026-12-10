// Lists the roads that meet at junctions near a point: npx tsx tools/_near.ts map.json x y [r]
import { readFileSync } from 'node:fs';
const [f, xs, ys, rs] = process.argv.slice(2);
const m = JSON.parse(readFileSync(f, 'utf8'));
const x = +xs, y = +ys, R = +(rs ?? 40);
const N = new Map<string, any>(m.nodes.map((n: any) => [n.id, n]));
const P = (n: any) => [n.x ?? n.pos?.[0] ?? n.p?.[0], n.y ?? n.pos?.[1] ?? n.p?.[1]];
for (const n of m.nodes) {
  const [nx, ny] = P(n);
  if (Math.hypot(nx - x, ny - y) > R) continue;
  console.log('node', n.id, Math.round(nx), Math.round(ny));
  for (const r of m.roads) {
    if (r.a !== n.id && r.b !== n.id) continue;
    const o = N.get(r.a === n.id ? r.b : r.a);
    const [ox, oy] = P(o);
    const L = [P(N.get(r.a)), ...(r.points ?? []).map((p: any) => (Array.isArray(p) ? p : [p.x, p.y])), P(N.get(r.b))].reduce((s: number, p: number[], i: number, A: number[][]) => (i ? s + Math.hypot(p[0] - A[i - 1][0], p[1] - A[i - 1][1]) : 0), 0);
    console.log('   ', r.id, r.name ?? '-', r.kind, Math.round(L) + ' m', 'to', Math.round(ox), Math.round(oy));
  }
}
