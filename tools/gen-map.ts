/**
 * Generates the seeded first district into public/maps/district1.json.
 *   npm run gen:map            (refuses to overwrite an edited map)
 *   npm run gen:map -- --force (regenerate from scratch)
 */
import { existsSync, writeFileSync } from 'node:fs';
import { generateDistrict1 } from '../src/map/gen/district1.ts';
import { buildMap } from '../src/map/build.ts';

const out = 'public/maps/district1.json';
if (existsSync(out) && !process.argv.includes('--force')) {
  console.error(`${out} exists (it may have editor changes). Use --force to regenerate.`);
  process.exit(1);
}
const t0 = performance.now();
const map = generateDistrict1();
const t1 = performance.now();
const geo = buildMap(map);
const t2 = performance.now();
writeFileSync(out, JSON.stringify(map));
const count = (k: string) => map.buildings.filter((b) => b.type === k).length;
console.log(`nodes ${map.nodes.length}, roads ${map.roads.length}, buildings ${map.buildings.length}, lots ${map.lots.length}, props ${map.props.length}`);
console.log(`houses ${count('house')}, stores ${count('store')}, warehouses ${count('warehouse')}, key: ${map.buildings.filter((b) => b.key).map((b) => b.name).join(', ')}`);
console.log(`shapes ${geo.shapes.length}, lanes ${geo.lanes.lanes.size}, connectors ${geo.lanes.connectors.length}, decor ${geo.decor.length}`);
const ctl: Record<string, number> = {};
for (const n of geo.nodes.values()) ctl[n.control] = (ctl[n.control] ?? 0) + 1;
console.log('junction control', ctl);
console.log(`generate ${(t1 - t0).toFixed(0)} ms, build ${(t2 - t1).toFixed(0)} ms, spawn ${map.spawn.x},${map.spawn.y}`);
