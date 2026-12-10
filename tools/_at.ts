// Lists the ground shapes under a point, in draw order: npx tsx tools/_at.ts map.json x y
import { readFileSync } from 'node:fs';
import { buildMap } from '../src/map/build.ts';
import { pointInPoly } from '../src/map/geom.ts';
const [f, xs, ys] = process.argv.slice(2);
const m = JSON.parse(readFileSync(f, 'utf8'));
const g = buildMap(m);
const p: [number, number] = [+xs, +ys];
g.shapes.forEach((s: any, i: number) => {
  if (pointInPoly(p, s.pts)) console.log(i, s.layer, s.mat, s.pts.length);
});
