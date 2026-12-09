/**
 * Turns the large office block nearest the city centre into the police station (Step 10):
 * arrests end there and the interior generator gives it a front desk, offices and cells.
 * Idempotent: does nothing if the map already has a police station.
 *
 *   npx tsx tools/add-police.ts [public/maps/district1.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { MapData } from '../src/map/types';

const file = process.argv[2] ?? 'public/maps/district1.json';
const data = JSON.parse(readFileSync(file, 'utf8')) as MapData;
if (data.buildings.some((b) => b.type === 'police')) {
  console.log(`${file}: already has a police station`);
  process.exit(0);
}
const centre: [number, number] = [760, 660];
const area = (p: [number, number][]) => Math.abs(p.reduce((s, a, i) => s + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0)) / 2;
const mid = (p: [number, number][]): [number, number] => [p.reduce((s, a) => s + a[0], 0) / p.length, p.reduce((s, a) => s + a[1], 0) / p.length];
const pick = data.buildings
  .filter((b) => b.type === 'office' && area(b.poly) >= 600 && b.entrances.some((e) => e.kind === 'front'))
  .sort((a, b) => Math.hypot(...(mid(a.poly).map((v, i) => v - centre[i]) as [number, number])) - Math.hypot(...(mid(b.poly).map((v, i) => v - centre[i]) as [number, number])))[0];
if (!pick) throw new Error('no office big enough');
pick.type = 'police';
pick.name = 'Central Police Station';
pick.floors = Math.max(2, pick.floors);
writeFileSync(file, JSON.stringify(data));
console.log(`${file}: ${pick.id} at ${mid(pick.poly).map(Math.round)} is now the police station (${Math.round(area(pick.poly))} m²)`);
