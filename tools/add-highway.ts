/**
 * Adds (or rebuilds) the Bayline Freeway on a saved map without regenerating it, so editor
 * changes are kept.
 *
 *   npx tsx tools/add-highway.ts [public/maps/district1.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { addHighway } from '../src/map/gen/highway';
import type { MapData } from '../src/map/types';

const file = process.argv[2] ?? 'public/maps/district1.json';
const data = JSON.parse(readFileSync(file, 'utf8')) as MapData;
addHighway(data);
writeFileSync(file, JSON.stringify(data));
console.log(`${file}: ${data.nodes.length} nodes, ${data.roads.length} roads, bounds ${JSON.stringify(data.bounds)}`);
