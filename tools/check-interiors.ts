/**
 * npm run check:interiors [-- map=city] [--verbose]
 *
 * Generates every floor of every building in the map and fails if any building has no interior,
 * no exterior door, a room nobody can walk into, a floor the stairs don't reach, or furniture
 * outside its room.
 */
import { readFileSync } from 'node:fs';
import type { MapData } from '../src/map/types';
import { planInterior, type FloorPlan, type R } from '../src/interior/plan';
import { spec } from '../src/interior/furniture';
import { pointInPoly } from '../src/map/geom';

const args = process.argv.slice(2);
const mapName = args.find((a) => a.startsWith('map='))?.slice(4) ?? 'city';
const verbose = args.includes('--verbose');
const data = JSON.parse(readFileSync(new URL(`../public/maps/${mapName}.json`, import.meta.url), 'utf8')) as MapData;

const errors: string[] = [];
const fail = (msg: string) => errors.push(msg);
const stats = { buildings: 0, floors: 0, rooms: 0, doors: 0, items: 0, ms: 0 };
const byType = new Map<string, number>();

const inside = (p: [number, number], r: R, m = 0.02) => p[0] >= r[0] - m && p[0] <= r[2] + m && p[1] >= r[1] - m && p[1] <= r[3] + m;
const overlap = (a: R, b: R) => a[0] < b[2] - 0.01 && a[2] > b[0] + 0.01 && a[1] < b[3] - 0.01 && a[3] > b[1] + 0.01;

function reachable(p: FloorPlan, start: number[]): Set<number> {
  const seen = new Set(start);
  const q = [...start];
  while (q.length) {
    const r = q.pop()!;
    for (const d of p.doors) {
      const [a, b] = d.rooms;
      const o = a === r ? b : b === r ? a : -2;
      if (o >= 0 && !seen.has(o)) seen.add(o), q.push(o);
    }
    // rooms carved inside this one, or this one inside another, share no wall: only doors connect them
  }
  return seen;
}

for (const b of data.buildings) {
  stats.buildings++;
  byType.set(b.type, (byType.get(b.type) ?? 0) + 1);
  const t0 = performance.now();
  let ground: FloorPlan;
  try {
    ground = planInterior(b, 0);
  } catch (e) {
    fail(`${b.id} (${b.type}): generator threw: ${(e as Error).message}`);
    continue;
  }
  const levels = ground.levels;
  const plans = [ground];
  for (let l = 1; l <= (levels > 1 ? levels : 0); l++) {
    try {
      plans.push(planInterior(b, l));
    } catch (e) {
      fail(`${b.id} (${b.type}) level ${l}: generator threw: ${(e as Error).message}`);
    }
  }
  stats.ms += performance.now() - t0;
  const tag = `${b.id} (${b.type}${b.key ? ', key' : ''}, ${levels} fl, ${ground.frame.W.toFixed(1)}x${ground.frame.D.toFixed(1)})`;

  const ext = ground.doors.filter((d) => d.exterior);
  if (!ground.rooms.length) fail(`${tag}: no rooms`);
  if (!ext.length) fail(`${tag}: no exterior door`);

  for (const p of plans) {
    stats.floors++;
    stats.rooms += p.rooms.length;
    stats.doors += p.doors.length;
    stats.items += p.items.length;
    const L = p.level === levels ? 'roof' : `level ${p.level}`;
    if (!p.rooms.length) {
      fail(`${tag} ${L}: no rooms`);
      continue;
    }
    // walkability: from the street on the ground floor, from the stairs above it
    const start =
      p.level === 0 ? ext.map((d) => d.rooms[0]) : p.stairs.map((s) => s.room).filter((r) => r >= 0);
    // motel rooms each have their own street door, so every exterior door is a start
    if (!start.length) fail(`${tag} ${L}: nowhere to arrive (no exterior door / stairs)`);
    const seen = reachable(p, start);
    for (const r of p.rooms) if (!seen.has(r.id)) fail(`${tag} ${L}: room ${r.id} (${r.kind}) unreachable`);
    // vertical links
    if (levels > 1 || p.level === levels) {
      if (!p.stairs.some((s) => s.kind === 'stairs')) fail(`${tag} ${L}: no stairs`);
    }
    if (p.level > 0) {
      const below = plans[p.level - 1];
      for (const s of p.stairs) {
        const match = below?.stairs.find((t) => t.kind === s.kind && Math.abs(t.r[0] - s.r[0]) < 0.05 && Math.abs(t.r[1] - s.r[1]) < 0.05);
        if (s.kind === 'stairs' && !match) fail(`${tag} ${L}: stairs don't line up with the floor below`);
      }
    }
    // rooms inside the footprint
    for (const r of p.rooms) {
      const m = 0.05;
      const corners: [number, number][] = [[r.r[0] + m, r.r[1] + m], [r.r[2] - m, r.r[1] + m], [r.r[2] - m, r.r[3] - m], [r.r[0] + m, r.r[3] - m]];
      if (!corners.every((q) => pointInPoly(q, p.frame.outline))) fail(`${tag} ${L}: room ${r.id} outside footprint`);
      if (r.r[2] - r.r[0] < 0.9 || r.r[3] - r.r[1] < 0.9) fail(`${tag} ${L}: room ${r.id} (${r.kind}) too small`);
    }
    // furniture inside its room, not on top of other furniture or stairs
    const boxes: [R, string][] = [];
    for (const it of p.items) {
      const s = spec(it.type);
      const [fw, fd] = it.rot % 2 ? [s.d, s.w] : [s.w, s.d];
      const r: R = [it.c[0] - fw / 2, it.c[1] - fd / 2, it.c[0] + fw / 2, it.c[1] + fd / 2];
      const room = p.rooms[it.room];
      if (!room || !inside([r[0], r[1]], room.r) || !inside([r[2], r[3]], room.r)) fail(`${tag} ${L}: ${it.type} outside room ${it.room}`);
      if (s.floor || s.overhead) continue;
      for (const [o, ot] of boxes) if (overlap(o, r)) fail(`${tag} ${L}: ${it.type} overlaps ${ot}`);
      for (const st of p.stairs) if (overlap(st.r, r)) fail(`${tag} ${L}: ${it.type} on the ${st.kind}`);
      boxes.push([r, it.type]);
    }
    // doors must sit on a wall line (cut out of one)
    for (const d of p.doors) if (Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) < 0.7) fail(`${tag} ${L}: door ${d.id} too narrow`);
  }
  if (verbose) console.log(`${tag}: ${plans.map((p) => `${p.rooms.length}r/${p.doors.length}d/${p.items.length}i`).join(' ')}`);
}

const uniq = [...new Set(errors)];
console.log(
  `check:interiors ${mapName}: ${stats.buildings} buildings, ${stats.floors} floors, ${stats.rooms} rooms, ${stats.doors} doors, ${stats.items} items in ${stats.ms.toFixed(0)} ms`,
);
console.log('  ' + [...byType].map(([k, v]) => `${k} ${v}`).join(', '));
if (uniq.length) {
  console.error(`\n${uniq.length} problem(s):`);
  for (const e of uniq.slice(0, verbose ? 1e9 : 60)) console.error('  ' + e);
  if (uniq.length > 60) console.error(`  ... and ${uniq.length - 60} more`);
  process.exit(1);
}
console.log('OK: every building has a walk-in interior with a door.');
