import type { Building, BuildingType, Entrance, Lot, MapData, MapNode, Prop, Road, Vec, Wall } from '../../types';
import { Polyline, add, catmullRom, centroid, convexOverlap, dist, mul, norm, pointInPoly, polyArea, rectPoly, right, rng, segDist, sub } from '../../geom';
import { roadWidth } from '../../build';
import { PolySet, waterTest } from '../../water';
import type { Net } from './net';
import { W, districtAt, type Zone } from './geo';

/**
 * Everything built along the streets: buildings on every frontage (type and size by district),
 * the key places (gas stations, corner stores, gun shops, police, clinics, the safehouse garage),
 * the airport, the port, golf courses, parks, the beach, farm fields and street trees.
 */

export interface Areas {
  airport: Vec[];
  golf: Vec[][];
  parks: Vec[][];
  islands: { name: string; poly: Vec[] }[];
}

type Z = Zone | 'port' | 'park';

const TYPES: Record<Z, [BuildingType, number][]> = {
  downtown: [['office', 5], ['apartment', 4], ['store', 4], ['hotel', 1.2], ['restaurant', 1.5], ['bar', 1]],
  financial: [['office', 7], ['apartment', 6], ['hotel', 1], ['store', 1.5], ['restaurant', 0.8]],
  midtown: [['store', 4], ['apartment', 4], ['restaurant', 1.5], ['bar', 1.2], ['office', 1.5], ['house', 1.5], ['garage', 0.5], ['workshop', 0.6]],
  uptown: [['house', 6], ['apartment', 3], ['store', 2], ['restaurant', 0.8], ['garage', 0.4], ['motel', 0.3]],
  northside: [['house', 8], ['store', 1.5], ['apartment', 1.5], ['workshop', 0.8], ['garage', 0.6], ['bar', 0.4]],
  tilted: [['house', 7], ['apartment', 2], ['store', 1.5], ['workshop', 0.6], ['motel', 0.3]],
  mixed: [['warehouse', 3], ['workshop', 2], ['store', 2], ['house', 3], ['garage', 1.5], ['apartment', 1]],
  havana: [['store', 4], ['restaurant', 2.5], ['apartment', 3], ['house', 4], ['bar', 1.5], ['garage', 0.4]],
  gables: [['house', 14], ['store', 0.5], ['apartment', 0.5]],
  grove: [['house', 10], ['restaurant', 0.8], ['store', 0.8], ['bar', 0.4]],
  suburb: [['house', 16], ['store', 0.4]],
  westside: [['house', 12], ['store', 0.8], ['motel', 0.3], ['restaurant', 0.4]],
  industrial: [['warehouse', 6], ['workshop', 3], ['garage', 2], ['office', 0.4]],
  deco: [['hotel', 4], ['apartment', 3], ['restaurant', 2], ['bar', 2], ['store', 2]],
  resort: [['hotel', 4], ['apartment', 5], ['store', 0.8], ['restaurant', 0.8]],
  condo: [['apartment', 6], ['hotel', 1.5], ['store', 1], ['house', 1.5]],
  island: [['apartment', 3], ['house', 3], ['store', 1], ['restaurant', 0.6]],
  villas: [['house', 1]],
  rural: [['house', 2], ['warehouse', 1]],
  port: [['warehouse', 5], ['office', 0.5], ['workshop', 1]],
  park: [],
};

const POOL_ZONES: Partial<Record<Z, number>> = { suburb: 0.4, gables: 0.45, grove: 0.35, westside: 0.25, villas: 0.85, condo: 0.2, island: 0.2, uptown: 0.12 };

export function populate(data: MapData, net: Net, seed: number, areas: Areas): void {
  const rand = rng(seed * 101 + 3);
  const { lots, buildings, props } = data;
  const walls: Wall[] = (data.walls = []);
  let bid = 0, pid = 0, lid = lots.length, wid = 0;
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const lv = (n: MapNode) => n.level ?? 0;

  // --- what is where --------------------------------------------------------------------------------
  const wet = waterTest(data);
  const beaches = new PolySet(data.lots.filter((l) => l.kind === 'beach').map((l) => l.poly));
  const keep = new PolySet([areas.airport, ...areas.golf, ...areas.parks]);
  const island = (name: string) => areas.islands.find((i) => i.name === name)!.poly;
  const special: [Vec[], Z][] = [
    [island('port'), 'port'],
    [island('virginia'), 'park'],
    [island('star'), 'villas'],
    [island('palm'), 'villas'],
    ...[0, 1, 2, 3, 4].map((i) => [island(`venetian${i}`), 'villas'] as [Vec[], Z]),
  ];
  const zoneAt = (p: Vec): Z => {
    for (const [poly, z] of special) if (pointInPoly(p, poly)) return z;
    return districtAt(p)?.zone ?? 'northside';
  };

  // --- road lines and clearance -------------------------------------------------------------------------
  const lines = data.roads.map((r) => {
    const a = byId.get(r.a)!, b = byId.get(r.b)!;
    const line = new Polyline(catmullRom([[a.x, a.y], ...(r.points ?? []), [b.x, b.y]], 3));
    const up = lv(a) || lv(b);
    return { r, line, half: roadWidth(r) / 2 + r.sidewalk + (up ? 4 : 0), up: !!up };
  });
  const segs = new Hash<{ a: Vec; b: Vec; clear: number }>(48);
  for (const { line, half } of lines)
    for (let k = 1; k < line.pts.length; k++) {
      const a = line.pts[k - 1], b = line.pts[k];
      segs.add({ a, b, clear: half }, Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half, Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half);
    }
  for (const n of data.nodes)
    if (n.control === 'roundabout') {
      const R = (n.radius ?? 20) + 12;
      segs.add({ a: [n.x, n.y], b: [n.x, n.y], clear: R }, n.x - R, n.y - R, n.x + R, n.y + R);
    }
  const taken = new Hash<Vec[]>(48);
  const onLand = (poly: Vec[]) => {
    const probes = [...poly, centroid(poly)];
    for (const p of probes) if (p[0] < 30 || p[1] < 30 || p[0] > W - 30 || p[1] > W - 30 || wet(p) || beaches.contains(p) || keep.contains(p)) return false;
    return true;
  };
  const blocked = (poly: Vec[], margin: number, land = true) => {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
    const probes: Vec[] = [...poly];
    for (let i = 0; i < poly.length; i++) probes.push(mul(add(poly[i], poly[(i + 1) % poly.length]), 0.5));
    probes.push(centroid(poly));
    for (const s of segs.query(x0, y0, x1, y1)) for (const p of probes) if (segDist(p, s.a, s.b) < s.clear + 0.4) return true;
    for (const o of taken.query(x0 - 2, y0 - 2, x1 + 2, y1 + 2)) if (convexOverlap(poly, o, margin)) return true;
    return land && !onLand(poly);
  };
  const reserve = (poly: Vec[]) => {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    taken.add(poly, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  };

  type L = (typeof lines)[number];
  const frontRect = (L: L, s: number, side: 1 | -1, w: number, d: number, setback: number) => {
    const { p, t } = L.line.at(s + w / 2);
    const n = mul(right(t), side);
    const c = add(p, mul(n, L.half + setback + d / 2));
    return { poly: clockwise(rectPoly(c, w, d, Math.atan2(t[1], t[0]))), facing: mul(n, -1), center: c, t, n };
  };
  const frontEntrance = (poly: Vec[], facing: Vec, kind: Entrance['kind'], t: number): Entrance => {
    let best = -2, bi = 0;
    for (let i = 0; i < poly.length; i++) {
      const e = norm(sub(poly[(i + 1) % poly.length], poly[i]));
      const d = e[1] * facing[0] - e[0] * facing[1];
      if (d > best) (best = d), (bi = i);
    }
    return { edge: bi, t, kind };
  };
  const round = (poly: Vec[]) => poly.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100] as Vec);
  const addBuilding = (poly: Vec[], type: BuildingType, floors: number, facing: Vec, extra: Partial<Building> = {}) => {
    const front = frontEntrance(poly, facing, type === 'garage' || type === 'workshop' ? 'garage' : 'front', 0.35 + rand() * 0.3);
    const entrances: Entrance[] = [front];
    if (type !== 'house' || rand() < 0.5) entrances.push({ edge: (front.edge + 2) % 4, t: 0.3 + rand() * 0.4, kind: type === 'house' ? 'back' : 'service' });
    const b: Building = { id: `b${bid++}`, type, poly: round(poly), floors, entrances, ...extra };
    buildings.push(b);
    reserve(poly);
    return b;
  };
  const addLot = (poly: Vec[], kind: Lot['kind'], surface: Lot['surface'], reserveIt = true) => {
    lots.push({ id: `l${lid++}`, kind, surface, poly: clockwise(round(poly)) });
    if (reserveIt) reserve(poly);
  };
  const prop = (type: Prop['type'], p: Vec, rot = 0, extra: Partial<Prop> = {}) =>
    props.push({ id: `p${pid++}`, type, x: Math.round(p[0] * 100) / 100, y: Math.round(p[1] * 100) / 100, rot: Math.round(rot * 1000) / 1000, ...extra });
  const parkCars = (poly: Vec[], chance: number) => {
    const [p0, p1, , p3] = poly;
    const along = norm(sub(p1, p0)), across = norm(sub(p3, p0));
    const Lr = dist(p0, p1), D = dist(p0, p3);
    if (D < 11) return;
    for (const [base, inward] of [[p0, across], [p3, mul(across, -1)]] as [Vec, Vec][])
      for (let s = 2.8; s <= Lr - 1.5; s += 2.6) if (rand() < chance) prop('parked_car', add(add(base, mul(along, s)), mul(inward, 2.5)), Math.atan2(inward[1], inward[0]));
  };

  // --- big special areas ------------------------------------------------------------------------------
  airport(areas.airport);
  for (const g of areas.golf) golf(g);
  for (const p of areas.parks) park(p, 0.004);
  port();
  beach();
  park(island('virginia'), 0.0012);
  // highways that run off the north edge stop at a barrier
  for (const { p, t } of net.closed) {
    const ang = Math.atan2(t[1], t[0]) + Math.PI / 2;
    for (const k of [-1, 1]) prop('road_closed', add(p, mul(right(t), k * 7.5)), ang, { w: 12 });
  }

  // --- key places -------------------------------------------------------------------------------------
  const mid = lines.map((L) => L.line.at(L.line.length / 2).p);
  /** Tries road sides near `target` (nearest first) until `fit` succeeds. */
  const near = (target: Vec, ok: (L: L) => boolean, fit: (L: L, s: number, side: 1 | -1) => boolean, maxD = 700): boolean => {
    const order = lines.map((L, i) => ({ L, d: dist(mid[i], target) })).filter((x) => x.d < maxD && !x.L.up && x.L.r.kind !== 'highway' && ok(x.L)).sort((a, b) => a.d - b.d);
    for (const { L } of order.slice(0, 60))
      for (let s = 12; s < L.line.length - 30; s += 9) for (const side of [1, -1] as const) if (fit(L, s, side)) return true;
    return false;
  };
  const bigRoad = (L: L) => L.r.kind === 'avenue' || L.r.lanesF + L.r.lanesB >= 4;
  const anyStreet = (L: L) => L.r.kind !== 'alley';

  // the safehouse: a lock-up garage in midtown, and the start point in front of it
  let spawn: Vec = net.spawnHint;
  near(net.spawnHint, (L) => L.r.kind === 'street' && L.r.lanesB > 0, (L, s, side) => {
    const g = frontRect(L, s, side, 12, 14, 1.5);
    if (blocked(g.poly, 0.5)) return false;
    addBuilding(g.poly, 'garage', 1, g.facing, { name: 'Lock-up garage' });
    const at = L.line.at(s + 6 + 9);
    spawn = add(at.p, mul(right(at.t), side * (L.half - 1.2)));
    return true;
  });

  const gasStation = (target: Vec) =>
    near(target, bigRoad, (L, s, side) => {
      const lot = frontRect(L, s, side, 46, 36, 0.5);
      if (blocked(lot.poly, 0.5)) return false;
      addLot(lot.poly, 'gas_station', 'concrete');
      const ang = Math.atan2(lot.t[1], lot.t[0]);
      const canopy = add(add(lot.center, mul(lot.n, -6)), mul(lot.t, -6));
      prop('gas_canopy', canopy, ang, { w: 20, h: 12 });
      for (const [u, v] of [[-6, -2.5], [0, -2.5], [6, -2.5], [-6, 2.5], [0, 2.5], [6, 2.5]] as Vec[]) prop('gas_pump', add(canopy, add(mul(lot.t, u), mul(lot.n, v))), ang);
      const store = clockwise(rectPoly(add(add(lot.center, mul(lot.n, 10.5)), mul(lot.t, 14)), 14, 10, ang));
      addBuilding(store, 'gas_store', 1, lot.facing, { key: true, name: 'Gas station store' });
      return true;
    });
  const withParking = (type: BuildingType, w: number, d: number, extra: Partial<Building>, ok: (L: L) => boolean) => (target: Vec) =>
    near(target, ok, (L, s, side) => {
      const b = frontRect(L, s, side, w, d, 1);
      const pk = frontRect(L, s + w + 1.5, side, Math.max(14, w * 0.8), Math.max(14, d), 0.5);
      if (blocked(b.poly, 0.5) || blocked(pk.poly, 0.5)) return false;
      addBuilding(b.poly, type, extra.floors ?? 1, b.facing, extra);
      addLot(pk.poly, 'parking', 'parking');
      parkCars(pk.poly, 0.4);
      return true;
    });
  const miniMarket = withParking('minimarket', 18, 12, { key: true, roofSprite: 'bld_minimarket_roof', name: 'Mini-market' }, anyStreet);
  const gunShop = withParking('gunshop', 15, 12, { key: true, name: 'Gun shop' }, anyStreet);
  const police = withParking('police', 34, 24, { floors: 3, name: 'Police station' }, bigRoad);
  const clinic = withParking('clinic', 26, 18, { floors: 2, name: 'Clinic' }, anyStreet);
  const hospital = withParking('clinic', 64, 40, { floors: 7, name: 'Hospital' }, bigRoad);

  const PLACES: [(t: Vec) => boolean, Vec[]][] = [
    [gasStation, [[5470, 4650], [4720, 2400], [2580, 6400], [4120, 8300], [3380, 10200], [1920, 1300], [5980, 1200], [9380, 1800], [8840, 4300], [4700, 6350], [2560, 9000], [5420, 7100]]],
    [miniMarket, [[5650, 4800], [6000, 5700], [4300, 6200], [5000, 2600], [3000, 1500], [9200, 6400], [9300, 2600], [2900, 6400], [4400, 9300], [5300, 8300], [8200, 9300], [2200, 8500], [6000, 3800], [3800, 4300]]],
    [gunShop, [[5250, 4100], [4500, 6700], [2400, 2200], [9000, 6800], [3200, 9600], [5800, 2000]]],
    [police, [[6000, 5500], [4400, 1900], [2900, 6800], [9250, 6200], [4300, 9000]]],
    [clinic, [[5500, 3000], [3500, 7000], [9100, 4000], [2300, 9800], [8300, 9600], [3000, 2600], [4800, 5100]]],
    [hospital, [[5800, 4500], [3600, 8000]]],
  ];
  // the first gas station / mini-market / gun shop go nearest the start point
  for (const [place, targets] of PLACES) for (const t of targets) place(t);

  // --- every street frontage --------------------------------------------------------------------------
  const pick = (z: Z): BuildingType => {
    const list = TYPES[z];
    let k = rand() * list.reduce((s, [, w]) => s + w, 0);
    for (const [t, w] of list) if ((k -= w) <= 0) return t;
    return list[0][0];
  };
  const tall = (lo: number, hi: number) => Math.round(lo + rand() * rand() * (hi - lo));
  const dims = (z: Z, t: BuildingType): { w: number; d: number; set: number; gap: number; floors: number } => {
    const big = z === 'downtown' || z === 'financial';
    switch (t) {
      case 'house':
        if (z === 'villas') return { w: 20 + rand() * 12, d: 16 + rand() * 8, set: 10 + rand() * 8, gap: 12 + rand() * 12, floors: rand() < 0.6 ? 2 : 1 };
        if (z === 'rural') return { w: 12 + rand() * 6, d: 10 + rand() * 5, set: 15 + rand() * 25, gap: 120 + rand() * 260, floors: 1 };
        return { w: 10 + rand() * 6, d: 9 + rand() * 6, set: 5 + rand() * 4, gap: 5 + rand() * 7, floors: rand() < 0.3 ? 2 : 1 };
      case 'warehouse':
        if (z === 'rural') return { w: 18 + rand() * 12, d: 14 + rand() * 8, set: 20 + rand() * 30, gap: 200 + rand() * 300, floors: 1 };
        return { w: 26 + rand() * 30, d: 22 + rand() * 20, set: 4 + rand() * 4, gap: 4 + rand() * 8, floors: 1 };
      case 'workshop':
      case 'garage':
        return { w: 14 + rand() * 8, d: 12 + rand() * 8, set: 3 + rand() * 3, gap: 3 + rand() * 5, floors: 1 };
      case 'motel':
        return { w: 30 + rand() * 12, d: 11, set: 7, gap: 6, floors: 2 };
      case 'hotel':
        if (z === 'deco') return { w: 22 + rand() * 16, d: 16 + rand() * 10, set: 1.5 + rand() * 3, gap: 1.5 + rand() * 3, floors: 3 + Math.floor(rand() * 3) };
        return { w: 30 + rand() * 20, d: 22 + rand() * 12, set: 3, gap: 4, floors: tall(8, 32) };
      case 'office':
      case 'apartment':
        if (big) return { w: 22 + rand() * 24, d: 22 + rand() * 18, set: 1 + rand() * 2, gap: 2 + rand() * 4, floors: tall(z === 'financial' ? 10 : 5, 50) };
        if (z === 'resort' || z === 'condo') return { w: 28 + rand() * 18, d: 20 + rand() * 12, set: 4 + rand() * 4, gap: 6 + rand() * 8, floors: tall(5, 34) };
        return { w: 14 + rand() * 14, d: 13 + rand() * 10, set: 1 + rand() * 3, gap: 2 + rand() * 4, floors: 2 + Math.floor(rand() * 4) };
      default:
        return z === 'havana' || z === 'midtown' || z === 'deco' || big
          ? { w: 10 + rand() * 14, d: 12 + rand() * 10, set: 0.6, gap: 0.8 + rand() * 1.5, floors: 1 + Math.floor(rand() * 3) }
          : { w: 11 + rand() * 9, d: 10 + rand() * 6, set: 2 + rand() * 3, gap: 3 + rand() * 4, floors: 1 + Math.floor(rand() * 2) };
    }
  };
  /** Yard trees wait until every building stands, then go only where the ground is free. */
  const yard: ['palm' | 'tree', Vec][] = [];
  const TREES: Partial<Record<Z, number>> = { suburb: 0.6, gables: 0.75, grove: 0.85, westside: 0.5, villas: 0.9, northside: 0.4, tilted: 0.4, uptown: 0.4, island: 0.5 };
  for (const L of lines) {
    if (L.up || L.r.kind === 'alley' || L.r.kind === 'highway') continue;
    for (const side of [1, -1] as const) {
      let s = 6 + rand() * 4;
      while (s < L.line.length - 8) {
        const here = L.line.at(s).p;
        const z = zoneAt(here);
        if (z === 'park' || !TYPES[z].length) {
          s += 30;
          continue;
        }
        const t = pick(z);
        const d = dims(z, t);
        let placed = false;
        for (const shrink of [1, 0.75, 0.55]) {
          const w = d.w * (shrink === 1 ? 1 : 0.85), dd = d.d * shrink;
          if (s + w > L.line.length - 4) break;
          const r = frontRect(L, s, side, w, dd, d.set);
          if (blocked(r.poly, 0.3)) continue;
          const extra: Partial<Building> = {};
          if (t === 'house' && rand() < (z === 'villas' || z === 'grove' || z === 'gables' ? 0.85 : 0.55)) extra.roof = 'terracotta';
          // glass towers; painted roofs in the beach quarter
          if ((t === 'office' || t === 'apartment' || t === 'hotel') && d.floors >= 12 && rand() < 0.7) extra.roof = 'glass';
          else if (z === 'deco' && t !== 'house') extra.roof = 'pastel';
          else if ((z === 'resort' || z === 'condo' || z === 'havana' || z === 'grove') && t !== 'house' && rand() < 0.35) extra.roof = 'pastel';
          addBuilding(r.poly, t, d.floors, r.facing, extra);
          // back yard: a pool, trees
          const pool = POOL_ZONES[z] ?? 0;
          if (t === 'house' && rand() < pool) {
            const pw = z === 'villas' ? 6 + rand() * 4 : 3.5 + rand() * 2, pl = z === 'villas' ? 10 + rand() * 6 : 6 + rand() * 3;
            const c = add(r.center, mul(r.n, dd / 2 + 3 + pw / 2));
            const poly = clockwise(rectPoly(add(c, mul(r.t, (rand() - 0.5) * (w - pl) * 0.6)), pl, pw, Math.atan2(r.t[1], r.t[0])));
            if (!blocked(poly, 0.8)) {
              addLot(poly, 'water', 'water');
            }
          }
          if (rand() < (TREES[z] ?? 0.15)) yard.push([rand() < 0.55 ? 'palm' : 'tree', add(add(r.center, mul(r.n, dd / 2 + 6 + rand() * 6)), mul(r.t, (rand() - 0.5) * w))]);
          if ((t === 'store' || t === 'restaurant' || t === 'office') && rand() < 0.12) {
            const pk = frontRect(L, s, side, Math.max(14, w), 16, d.set + dd + 1);
            if (!blocked(pk.poly, 0.4)) {
              addLot(pk.poly, 'parking', 'parking');
              parkCars(pk.poly, 0.35);
            }
          }
          s += w + d.gap;
          placed = true;
          break;
        }
        if (!placed) s += 4;
      }
    }
  }

  for (const [type, p] of yard) if (!blocked(rectPoly(p, 2.5, 2.5), 0.3)) prop(type, p);

  // --- street trees, sidewalk furniture, farm fields --------------------------------------------------
  for (const L of lines) {
    if (L.up || L.r.kind === 'highway') continue;
    const r = L.r;
    if (r.median && r.median >= 4) {
      const dv = -roadWidth(r) / 2 + r.lanesB * r.laneWidth + r.median / 2;
      for (let s = 30; s < L.line.length - 30; s += 22) {
        const { p, t } = L.line.at(s);
        prop('palm', add(p, mul(right(t), dv)));
      }
    }
    const z = zoneAt(L.line.at(L.line.length / 2).p);
    if (r.sidewalk >= 3 && (z === 'downtown' || z === 'financial' || z === 'deco' || z === 'midtown' || z === 'havana'))
      for (let s = 20; s < L.line.length - 20; s += 50 + rand() * 40) {
        const { p, t } = L.line.at(s);
        const side = rand() < 0.5 ? 1 : -1;
        prop(rand() < 0.5 ? 'bench' : 'bin', add(p, mul(right(t), side * (L.half - 0.9))), Math.atan2(t[1], t[0]));
      }
  }
  // farm fields and mangroves in the far west
  for (let x = 60; x < 1280; x += 170 + rand() * 60)
    for (let y = 7600; y < W - 80; y += 140 + rand() * 50) {
      const f = clockwise(rectPoly([x + 60, y + 50], 120 + rand() * 40, 80 + rand() * 30, (rand() - 0.5) * 0.1));
      if (!blocked(f, 2)) addLot(f, 'field', rand() < 0.5 ? 'dirt' : 'grass');
    }
  // mangroves around the swamp ponds
  for (const l of data.lots) {
    if (l.kind !== 'water' || l.poly[0][0] > 1300 || Math.abs(polyArea(l.poly)) < 400) continue;
    const c = centroid(l.poly);
    for (let i = 0; i < l.poly.length; i++) {
      if (rand() < 0.35) continue;
      const p = l.poly[i];
      const out = norm(sub(p, c));
      const q = add(p, mul(out, 2 + rand() * 6));
      if (!wet(q) && !blocked(rectPoly(q, 2, 2), 0)) prop('mangrove', q);
    }
  }
  for (let i = 0; i < 2600; i++) {
    const p: Vec = [40 + rand() * 1250, 60 + rand() * 7400];
    const nearWater = wet(add(p, [8, 0])) || wet(add(p, [-8, 0])) || wet(add(p, [0, 8])) || wet(add(p, [0, -8]));
    if (wet(p) || (!nearWater && rand() < 0.6)) continue;
    if (!blocked(rectPoly(p, 2, 2), 0)) prop(nearWater ? 'mangrove' : 'tree', p);
  }

  data.spawn = { x: Math.round(spawn[0] * 10) / 10, y: Math.round(spawn[1] * 10) / 10 };
  void wid;

  // ======================================================================================================

  function airport(poly: Vec[]): void {
    const [x0, y0] = poly[0], [x1, y1] = poly[2];
    addLot(poly, 'field', 'grass', false);
    // two parallel runways, a cross runway, taxiways and aprons
    const runway = (c: Vec, w: number, h: number, a = 0) => addLot(rectPoly(c, w, h, a), 'runway', 'asphalt', false);
    runway([(x0 + x1) / 2, y0 + 230], x1 - x0 - 160, 60);
    runway([(x0 + x1) / 2, y1 - 250], x1 - x0 - 260, 60);
    runway([(x0 + x1) / 2 + 120, (y0 + y1) / 2], 900, 45, -0.55);
    addLot(rectPoly([(x0 + x1) / 2, y0 + 330], x1 - x0 - 300, 24), 'parking', 'asphalt', false);
    addLot(rectPoly([(x0 + x1) / 2, y1 - 350], x1 - x0 - 400, 24), 'parking', 'asphalt', false);
    const apron: Vec[] = rectPoly([(x0 + x1) / 2, (y0 + y1) / 2 - 10], 700, 180);
    addLot(apron, 'parking', 'concrete', false);
    // terminal and hangars along the apron
    const tc: Vec = [(x0 + x1) / 2, (y0 + y1) / 2 - 150];
    const term = clockwise(rectPoly(tc, 380, 60));
    buildings.push({ id: `b${bid++}`, type: 'office', poly: round(term), floors: 3, name: 'Airport terminal', entrances: [{ edge: 2, t: 0.5, kind: 'front' }, { edge: 0, t: 0.3, kind: 'service' }, { edge: 0, t: 0.7, kind: 'service' }] });
    for (let i = 0; i < 4; i++) {
      const h = clockwise(rectPoly([x0 + 160 + i * 70, (y0 + y1) / 2 + 40], 56, 46));
      buildings.push({ id: `b${bid++}`, type: 'warehouse', poly: round(h), floors: 1, name: 'Hangar', entrances: [{ edge: 0, t: 0.5, kind: 'service' }, { edge: 2, t: 0.5, kind: 'front' }] });
    }
    // perimeter fence with a gate on the north side
    const inset = 12;
    const gx = (x0 + x1) / 2;
    walls.push({ id: `w${wid++}`, kind: 'fence', pts: [[gx - 15, y0 + inset], [x0 + inset, y0 + inset], [x0 + inset, y1 - inset], [x1 - inset, y1 - inset], [x1 - inset, y0 + inset], [gx + 15, y0 + inset]] });
    // a driveway from the gate to the terminal
    addLot(rectPoly([gx, (y0 + inset + tc[1] - 30) / 2], 22, tc[1] - 30 - y0 - inset + 30), 'parking', 'asphalt', false);
    reserve(poly);
  }

  function golf(poly: Vec[]): void {
    addLot(poly, 'golf', 'grass');
    const b = bboxOf(poly);
    for (let i = 0; i < 9; i++) {
      const c: Vec = [b.x0 + 40 + rand() * (b.x1 - b.x0 - 80), b.y0 + 40 + rand() * (b.y1 - b.y0 - 80)];
      if (rand() < 0.5) addLot(rectPoly(c, 10 + rand() * 12, 6 + rand() * 8, rand()), 'generic', 'sand', false);
      else for (let k = 0; k < 6; k++) prop(rand() < 0.5 ? 'palm' : 'tree', add(c, [(rand() - 0.5) * 50, (rand() - 0.5) * 50]));
    }
    lots.push({ id: `l${lid++}`, kind: 'water', surface: 'water', poly: clockwise(round(rectPoly([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], 70, 40, 0.3))) });
  }

  function park(poly: Vec[], density: number): void {
    addLot(poly, 'park', 'grass');
    const b = bboxOf(poly);
    const n = Math.round((b.x1 - b.x0) * (b.y1 - b.y0) * density);
    for (let i = 0; i < n; i++) prop(rand() < 0.5 ? 'tree' : 'palm', [b.x0 + 8 + rand() * (b.x1 - b.x0 - 16), b.y0 + 8 + rand() * (b.y1 - b.y0 - 16)]);
    for (let i = 0; i < 8; i++) prop('bench', [b.x0 + 15 + rand() * (b.x1 - b.x0 - 30), b.y0 + 15 + rand() * (b.y1 - b.y0 - 30)], rand() * Math.PI);
  }

  function port(): void {
    const isl = island('port');
    const pb = lines.filter((L) => L.r.name === 'Port Boulevard' && L.line.pts.some((p) => pointInPoly(p, isl)));
    for (const L of pb)
      for (const side of [1, -1] as const)
        for (let s = 20; s < L.line.length - 60; s += 130) {
          const yard = frontRect(L, s, side, 110, 150, 8);
          if (blocked(yard.poly, 2)) continue;
          addLot(yard.poly, 'container_yard', 'concrete');
          const ang = Math.atan2(yard.t[1], yard.t[0]);
          // stacks of containers in rows, with lanes between
          for (let row = 0; row < 7; row++)
            for (let col = 0; col < 7; col++) {
              if (rand() < 0.25) continue;
              const c = add(add(yard.center, mul(yard.t, (col - 3) * 14.5)), mul(yard.n, (row - 3) * 18));
              for (let k = 0; k < 2; k++) prop('container', add(c, mul(yard.n, (k - 0.5) * 2.6)), ang);
            }
        }
  }

  function beach(): void {
    for (const l of data.lots.filter((x) => x.kind === 'beach')) {
      const b = bboxOf(l.poly);
      for (let y = b.y0 + 60; y < b.y1 - 60; y += 4 + rand() * 8) {
        // the beach strip at this height
        let xa = b.x1, xb = b.x0;
        for (let x = b.x0; x <= b.x1; x += 4) if (pointInPoly([x, y], l.poly)) (xa = Math.min(xa, x)), (xb = Math.max(xb, x));
        if (xb - xa < 30) continue;
        // a little group of umbrellas in the dry half of the sand
        const x = xa + 8 + rand() * (xb - xa) * 0.55;
        for (let k = 0; k < 1 + Math.floor(rand() * 3); k++) prop('umbrella', [x + (rand() - 0.5) * 8, y + (rand() - 0.5) * 6], rand() * 6);
      }
      for (let y = b.y0 + 200; y < b.y1 - 100; y += 380) {
        // tower near the water's edge
        let x = b.x1;
        while (x > b.x0 && !pointInPoly([x, y], l.poly)) x -= 3;
        if (x > b.x0) prop('lifeguard_tower', [x - 14, y], 0);
      }
    }
    // palms behind the beach
    for (const L of lines.filter((x) => x.r.name === 'Beach Avenue' || x.r.name === 'Shore Drive'))
      for (let s = 10; s < L.line.length - 10; s += 18) {
        const { p, t } = L.line.at(s);
        for (const side of [1, -1]) {
          const q = add(p, mul(right(t), side * (L.half + 2)));
          if (!wet(q) && rand() < 0.5) prop('palm', q);
        }
      }
  }
}

function bboxOf(p: Vec[]) {
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

function clockwise(p: Vec[]): Vec[] {
  return polyArea(p) >= 0 ? p : p.slice().reverse();
}

class Hash<T> {
  private cells = new Map<number, T[]>();
  constructor(private size: number) {}
  private key(x: number, y: number) {
    return (x + 1000) * 100000 + (y + 1000);
  }
  add(v: T, x0: number, y0: number, x1: number, y1: number): void {
    const S = this.size;
    for (let x = Math.floor(x0 / S); x <= Math.floor(x1 / S); x++)
      for (let y = Math.floor(y0 / S); y <= Math.floor(y1 / S); y++) {
        const k = this.key(x, y);
        let l = this.cells.get(k);
        if (!l) this.cells.set(k, (l = []));
        l.push(v);
      }
  }
  query(x0: number, y0: number, x1: number, y1: number): Set<T> {
    const S = this.size;
    const out = new Set<T>();
    for (let x = Math.floor(x0 / S); x <= Math.floor(x1 / S); x++)
      for (let y = Math.floor(y0 / S); y <= Math.floor(y1 / S); y++) for (const v of this.cells.get(this.key(x, y)) ?? []) out.add(v);
    return out;
  }
}

export type { Road };
