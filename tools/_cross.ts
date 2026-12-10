// side streets that meet a main road: how many stop there (T) and how many carry on across, per road
import { readFileSync } from 'node:fs';
const m = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const big = (r: any) => r.kind === 'avenue' || r.lanesF + r.lanesB >= 4;
const at = new Map<string, any[]>();
for (const r of m.roads) { if (r.kind === 'highway') continue; for (const k of [r.a, r.b]) (at.get(k) ?? at.set(k, []).get(k)!).push(r); }
const per: Record<string, [number, number]> = {};
let t = 0, f = 0;
for (const rs of at.values()) {
  const bs = rs.filter(big), nb = bs.length, ns = rs.length - nb;
  if (nb >= 2 && ns >= 1) {
    const name = bs[0].name ?? '?';
    per[name] ??= [0, 0];
    if (ns === 1) (t++, per[name][0]++); else (f++, per[name][1]++);
  }
}
console.log(`stop at a main road (T) ${t}, carry on across ${f} (${Math.round((100 * f) / (t + f))}% cross)`);
if (process.argv[3]) for (const [k, [a, b]] of Object.entries(per).sort((x, y) => y[1][0] - x[1][0])) console.log(`  ${k.padEnd(24)} T ${a}  cross ${b}`);
