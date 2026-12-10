import { geography } from '../src/map/gen/city/geo.ts';
const g = geography(Number(process.argv[2] ?? 1));
const r = (p: number[]) => p.map(Math.round).join(',');
console.log('river', g.river.filter((_: any, i: number) => i % 8 === 0).map(r).join(' '));
const coastAt = (y: number) => { let best = 1e9; for (let i = 1; i < g.coast.length; i++) { const a = g.coast[i - 1], b = g.coast[i]; if ((a[1] - y) * (b[1] - y) <= 0) best = Math.min(best, a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1] || 1)); } return Math.round(best); };
console.log('coast', [-1700, -800, 0, 700, 1500, 2200, 2900, 3500, 4200, 5000, 5800, 6500, 7300].map((y) => `${y}:${coastAt(y)}`).join(' '));
for (const c of (g as any).canals ?? []) console.log('canal', c.filter((_: any, i: number) => i % 6 === 0).map(r).join(' '));
console.log(Object.keys(g).join(' '));
