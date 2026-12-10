// ground roads passing under the low part of a highway ramp (where it is near the ground)
import { readFileSync } from 'node:fs';
const m = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const N = new Map<string, any>(m.nodes.map((n: any) => [n.id, n]));
const pts = (r: any) => [N.get(r.a), ...(r.points ?? []).map((p: any) => ({ x: p[0], y: p[1] })), N.get(r.b)].map((n: any) => [n.x, n.y]);
const X = (a: number[], b: number[], c: number[], d: number[]) => {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return false;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t > 0.001 && t < 0.999 && u > 0.001 && u < 0.999;
};
const ramps = m.roads.filter((r: any) => r.kind === 'highway' && (N.get(r.a).level ?? 0) !== (N.get(r.b).level ?? 0));
const ground = m.roads.filter((r: any) => r.kind !== 'highway');
let n = 0;
for (const r of ramps) {
  const P = pts(r);
  for (const g of ground) {
    if (g.a === r.a || g.a === r.b || g.b === r.a || g.b === r.b) continue;
    const Q = pts(g);
    for (let i = 1; i < P.length; i++) for (let k = 1; k < Q.length; k++) if (X(P[i - 1], P[i], Q[k - 1], Q[k])) { n++; console.log(r.name, 'over', g.name ?? g.kind, Q[k].map(Math.round).join(',')); i = P.length; break; }
  }
}
console.log('ramp crossings', n);
