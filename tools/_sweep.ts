import { GRIDS, bend, gridAxes, latticePos } from '../src/map/gen/city/geo.ts';
const g = GRIDS.core; const [gx, gy] = gridAxes(g);
const P = (u: number, v: number) => bend(g, [g.origin[0] + gx[0] * u + gy[0] * v, g.origin[1] + gx[1] * u + gy[1] * v]).map(Math.round).join(',');
for (const i of [-4, -3, -2, -1, 0, 1]) console.log('col', i, [-6000, -4500, -3000, -1500, 0, 1500, 3000, 4500, 6000].map((v) => P(latticePos(g, 0, i * 12), v)).join('  '));
for (const j of [-7, -6, -3, 0, 3, 6, 7]) console.log('row', j, [-3000, -2000, -1000, 0, 1000].map((u) => P(u, latticePos(g, 1, j * 14))).join('  '));
