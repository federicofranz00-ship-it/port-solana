// How far can you drive without turning? From every road, keep going straight through junctions
// (the continuation that turns least, if under 20°) while staying within 25° of the heading you
// started on. Reports the longest such runs (ground roads; highways left out).
//   npx tsx tools/_straight.ts map.json [count]
import { readFileSync } from 'node:fs';
type P = number[][];
const m = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const N = new Map<string, any>(m.nodes.map((n: any) => [n.id, n]));
const roads = m.roads.filter((r: any) => r.kind !== 'highway' && !N.get(r.a).level && !N.get(r.b).level);
const pts = (r: any): P => [N.get(r.a), ...(r.points ?? []).map((p: number[]) => ({ x: p[0], y: p[1] })), N.get(r.b)].map((n: any) => [n.x, n.y]);
const at = new Map<string, any[]>();
for (const r of roads) for (const k of [r.a, r.b]) (at.get(k) ?? at.set(k, []).get(k)!).push(r);
const ang = (a: number[], b: number[]) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const diff = (a: number, b: number) => Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
const len = (Q: P) => Q.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - Q[i][0], p[1] - Q[i][1]), 0);
const DEV = (25 * Math.PI) / 180, TURN = (20 * Math.PI) / 180;
const runs: { L: number; from: number[]; to: number[]; names: string[] }[] = [];
for (const r0 of roads)
  for (const rev of [false, true]) {
    let Q = rev ? pts(r0).reverse() : pts(r0);
    let node: string = rev ? r0.a : r0.b;
    const k0 = Q.findIndex((p) => Math.hypot(p[0] - Q[0][0], p[1] - Q[0][1]) > 40);
    const h0 = ang(Q[0], Q[k0 > 0 ? k0 : Q.length - 1]), from = Q[0];
    const seen = new Set<string>([r0.id]), names = new Set<string>();
    let L = 0, cur = r0;
    let stop = false;
    for (;;) {
      // follow the road's own curve: stop where it has turned more than 25° from the start
      let last = Q[0];
      for (const p of Q.slice(1)) {
        const d = Math.hypot(p[0] - last[0], p[1] - last[1]);
        if (d < 40 && p !== Q[Q.length - 1]) continue;
        if (diff(ang(last, p), h0) > DEV) {
          stop = true;
          break;
        }
        L += d;
        last = p;
      }
      if (stop) break;
      names.add(cur.name ?? cur.kind);
      const hin = ang(Q[Q.length - 2], Q[Q.length - 1]);
      let next: any = null, nQ: P = [], best = TURN;
      for (const o of at.get(node) ?? []) {
        if (seen.has(o.id)) continue;
        const R = o.a === node ? pts(o) : pts(o).reverse();
        const d = diff(ang(R[0], R[Math.min(2, R.length - 1)]), hin);
        if (d < best) (best = d), (next = o), (nQ = R);
      }
      if (!next) break;
      seen.add(next.id);
      node = next.a === node ? next.b : next.a;
      cur = next;
      Q = nQ;
    }
    runs.push({ L, from, to: Q[Q.length - 1], names: [...names] });
  }
runs.sort((a, b) => b.L - a.L);
const near = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const out: typeof runs = [];
for (const r of runs) {
  if (out.some((o) => Math.min(near(o.from, r.from) + near(o.to, r.to), near(o.from, r.to) + near(o.to, r.from)) < 1500)) continue;
  out.push(r);
  if (out.length >= Number(process.argv[3] ?? 12)) break;
}
const pct = (q: number) => Math.round(runs[Math.floor(runs.length * q)].L);
console.log(`straight runs: longest ${Math.round(runs[0].L)} m, top 1% ${pct(0.01)} m, top 10% ${pct(0.1)} m, median ${pct(0.5)} m`);
for (const r of out) console.log(`  ${String(Math.round(r.L)).padStart(5)} m  ${r.from.map(Math.round)} -> ${r.to.map(Math.round)}  ${r.names.slice(0, 4).join(', ')}`);
