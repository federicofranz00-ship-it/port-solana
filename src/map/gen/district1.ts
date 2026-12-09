import type { Building, BuildingType, Entrance, Lot, MapData, MapNode, Prop, Road, RoadKind, Vec } from '../types';
import { Polyline, add, catmullRom, convexOverlap, dist, mul, norm, polyArea, rectPoly, right, rng, segDist, sub } from '../geom';
import { roadWidth } from '../build';
import { addHighway } from './highway';

/**
 * Seeded layout of the first district ("Solana Heights", ~1.5 x 1.5 km): an irregular
 * downtown grid, an avenue with a median and a roundabout, one-way pairs, alleys, suburbs to
 * the west, an industrial edge to the east and a coastal road with a beach to the south.
 * Run once by `npm run gen:map`; after that the JSON is edited by hand in /dev/editor.
 */

const SIZE = 1500;
const COLS = [70, 175, 285, 395, 500, 610, 720, 830, 940, 1050, 1165, 1285, 1410];
const ROWS = [70, 170, 275, 380, 480, 590, 690, 795, 900, 1010, 1120, 1210];
const AVENUE_ROW = 5;
const BOULEVARD_COL = 6;
const ONE_WAY_COLS: Record<number, 1 | -1> = { 4: 1, 8: -1 };
const ROUNDABOUT: [number, number] = [9, AVENUE_ROW];
const COAST_Y = 1305;

type Zone = 'downtown' | 'suburb' | 'industrial' | 'coast';

function zoneAt(x: number, y: number): Zone {
  if (y > 1150) return 'coast';
  if (x > 1220) return 'industrial';
  if (x < 330 || y > 930) return 'suburb';
  return 'downtown';
}

export function generateDistrict1(seed = 7): MapData {
  const rand = rng(seed);
  const nodes: MapNode[] = [];
  const roads: Road[] = [];
  const lots: Lot[] = [];
  const buildings: Building[] = [];
  const props: Prop[] = [];
  let nid = 0, rid = 0, bid = 0, pid = 0, lid = 0;
  const node = (x: number, y: number, extra: Partial<MapNode> = {}): MapNode => {
    const n = { id: `n${nid++}`, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, ...extra };
    nodes.push(n);
    return n;
  };
  const road = (a: MapNode, b: MapNode, kind: RoadKind, o: Partial<Road> = {}): Road => {
    const base: Record<RoadKind, Partial<Road>> = {
      street: { lanesF: 1, lanesB: 1, laneWidth: 3.4, sidewalk: 3, speed: 40 },
      avenue: { lanesF: 2, lanesB: 2, laneWidth: 3.4, sidewalk: 4, speed: 60 },
      alley: { lanesF: 1, lanesB: 0, laneWidth: 4, sidewalk: 0, speed: 20, markings: false },
      coastal: { lanesF: 1, lanesB: 1, laneWidth: 3.6, sidewalk: 4, speed: 60 },
      highway: { lanesF: 3, lanesB: 3, laneWidth: 3.6, sidewalk: 0, speed: 100, median: 3 },
    };
    const r = { id: `r${rid++}`, kind, a: a.id, b: b.id, ...base[kind], ...o } as Road;
    roads.push(r);
    return r;
  };

  // --- grid nodes with jitter and a gentle wave, so no street is perfectly straight --------
  const N: MapNode[][] = [];
  for (let i = 0; i < COLS.length; i++) {
    N[i] = [];
    for (let j = 0; j < ROWS.length; j++) {
      let x = COLS[i] + (rand() - 0.5) * 16 + Math.sin(ROWS[j] / 260 + i) * 10;
      let y = ROWS[j] + (rand() - 0.5) * 16 + Math.sin(COLS[i] / 300 + j * 0.7) * 12;
      if (j === AVENUE_ROW) y = ROWS[j] + Math.sin(COLS[i] / 420) * 22; // the avenue sweeps smoothly
      if (zoneAt(x, y) === 'downtown') y += (x - 750) * 0.05; // downtown grid is slightly skewed
      const isRb = i === ROUNDABOUT[0] && j === ROUNDABOUT[1];
      N[i][j] = node(x, y, isRb ? { control: 'roundabout', radius: 20 } : {});
    }
  }

  const removed = new Set<string>();
  const keep = (k: string) => !removed.has(k);
  // drop some suburb/industrial links so the grid breaks up (never the avenue or boulevard)
  for (let i = 0; i < COLS.length; i++)
    for (let j = 0; j < ROWS.length; j++) {
      const z = zoneAt(COLS[i], ROWS[j]);
      if (z === 'downtown') continue;
      if (i < COLS.length - 1 && j !== AVENUE_ROW && rand() < 0.16) removed.add(`h${i},${j}`);
      if (j < ROWS.length - 1 && i !== BOULEVARD_COL && rand() < 0.16) removed.add(`v${i},${j}`);
    }

  // horizontal links (alleys split downtown blocks, so collect split points first)
  const splitH = new Map<string, MapNode>(); // `h${i},${j}` -> mid node
  for (let i = 1; i < COLS.length - 2; i++)
    for (let j = 1; j < ROWS.length - 2; j++) {
      if (zoneAt(COLS[i] + 50, ROWS[j] + 50) !== 'downtown') continue;
      if (j === AVENUE_ROW || j + 1 === AVENUE_ROW || i === BOULEVARD_COL) continue;
      if (rand() < 0.5 || removed.has(`h${i},${j}`) || removed.has(`h${i},${j + 1}`)) continue;
      if (splitH.has(`h${i},${j}`) || splitH.has(`h${i},${j + 1}`)) continue;
      const t = 0.42 + rand() * 0.16;
      const a = N[i][j], b = N[i + 1][j], c = N[i][j + 1], d = N[i + 1][j + 1];
      splitH.set(`h${i},${j}`, node(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
      splitH.set(`h${i},${j + 1}`, node(c.x + (d.x - c.x) * t, c.y + (d.y - c.y) * t));
    }

  for (let i = 0; i < COLS.length - 1; i++)
    for (let j = 0; j < ROWS.length; j++) {
      const k = `h${i},${j}`;
      if (!keep(k)) continue;
      const a = N[i][j], b = N[i + 1][j];
      const kind: RoadKind = j === AVENUE_ROW ? 'avenue' : 'street';
      const o: Partial<Road> = kind === 'avenue' ? { median: 4, name: 'Solana Avenue' } : {};
      const z = zoneAt((a.x + b.x) / 2, (a.y + b.y) / 2);
      if (kind === 'street' && z === 'suburb' && rand() < 0.35) o.points = [bend(a, b, (rand() - 0.5) * 22)];
      if (kind === 'street' && z === 'downtown' && (j === 2 || j === 7)) Object.assign(o, { lanesF: 2, lanesB: 2, sidewalk: 4, speed: 50 });
      const mid = splitH.get(k);
      if (mid) {
        road(a, mid, kind, o);
        road(mid, b, kind, o);
      } else road(a, b, kind, o);
    }
  // vertical links
  for (let i = 0; i < COLS.length; i++)
    for (let j = 0; j < ROWS.length - 1; j++) {
      const k = `v${i},${j}`;
      if (!keep(k)) continue;
      const a = N[i][j], b = N[i][j + 1];
      const z = zoneAt((a.x + b.x) / 2, (a.y + b.y) / 2);
      const o: Partial<Road> = {};
      let kind: RoadKind = 'street';
      if (i === BOULEVARD_COL) {
        kind = 'avenue';
        Object.assign(o, { name: 'Harbor Boulevard', median: 0, sidewalk: 4 });
      } else if (ONE_WAY_COLS[i] && z === 'downtown') {
        const dir = ONE_WAY_COLS[i];
        Object.assign(o, { lanesF: 2, lanesB: 0, sidewalk: 3.5, speed: 50 });
        if (dir < 0) {
          road(b, a, 'street', o);
          continue;
        }
      } else if (z === 'suburb' && rand() < 0.3) o.points = [bend(a, b, (rand() - 0.5) * 24)];
      road(a, b, kind, o);
    }
  // alleys through split blocks
  for (const [k, top] of splitH) {
    const [i, j] = k.slice(1).split(',').map(Number);
    const bottom = splitH.get(`h${i},${j + 1}`);
    if (bottom && top.y < bottom.y) road(top, bottom, 'alley');
  }

  // --- coastal road: a curving road joined to the bottom row by short streets --------------
  const coast: MapNode[] = [];
  for (let i = 0; i < COLS.length; i++) coast.push(node(COLS[i] + (rand() - 0.5) * 10, COAST_Y + Math.sin(COLS[i] / 170) * 26));
  const cw = node(-40 + 50, COAST_Y + 10), ce = node(SIZE - 10, COAST_Y + 20);
  const coastRoads = [cw, ...coast, ce];
  for (let i = 0; i < coastRoads.length - 1; i++) {
    const a = coastRoads[i], b = coastRoads[i + 1];
    road(a, b, 'coastal', { name: 'Ocean Drive', points: [bend(a, b, (rand() - 0.5) * 10)] });
  }
  for (let i = 0; i < COLS.length; i++) if (i % 2 === 0 || i === COLS.length - 1) road(N[i][ROWS.length - 1], coast[i], 'street');

  // prune nodes with no roads (a removed edge can strand a corner)
  const used = new Set(roads.flatMap((r) => [r.a, r.b]));
  const liveNodes = nodes.filter((n) => used.has(n.id));

  // --- geometry helpers for placement ----------------------------------------------------
  const byId = new Map(liveNodes.map((n) => [n.id, n]));
  const lines = roads.map((r) => {
    const a = byId.get(r.a)!, b = byId.get(r.b)!;
    return { r, line: new Polyline(catmullRom([[a.x, a.y], ...(r.points ?? []), [b.x, b.y]], 3)), half: roadWidth(r) / 2 + r.sidewalk };
  });
  const segHash = new SpatialHash<{ a: Vec; b: Vec; clear: number }>(40);
  for (const { line, half } of lines)
    for (let k = 1; k < line.pts.length; k++) {
      const a = line.pts[k - 1], b = line.pts[k];
      segHash.add({ a, b, clear: half }, Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
    }
  for (const n of liveNodes)
    if (n.control === 'roundabout') {
      const R = (n.radius ?? 20) + 4;
      segHash.add({ a: [n.x, n.y], b: [n.x, n.y], clear: R }, n.x - R, n.y - R, n.x + R, n.y + R);
    }
  const blockHash = new SpatialHash<Vec[]>(40);
  const blocked = (poly: Vec[], margin: number) => {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
    if (x0 < 8 || y0 < 8 || x1 > SIZE - 8 || y1 > SIZE - 8) return true;
    const probes: Vec[] = [...poly];
    for (let i = 0; i < poly.length; i++) probes.push(mul(add(poly[i], poly[(i + 1) % poly.length]), 0.5));
    probes.push(mul(poly.reduce((s, p) => add(s, p), [0, 0] as Vec), 1 / poly.length));
    for (const s of segHash.query(x0 - 30, y0 - 30, x1 + 30, y1 + 30))
      for (const p of probes) if (segDist(p, s.a, s.b) < s.clear + 0.4) return true;
    for (const other of blockHash.query(x0 - 2, y0 - 2, x1 + 2, y1 + 2)) if (convexOverlap(poly, other, margin)) return true;
    return false;
  };
  const reserve = (poly: Vec[]) => {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    blockHash.add(poly, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  };
  /** Rectangle fronting a road side: s along the road, `setback` from the sidewalk edge. */
  const frontRect = (L: (typeof lines)[number], s: number, side: 1 | -1, w: number, d: number, setback: number) => {
    const { p, t } = L.line.at(s + w / 2);
    const n = mul(right(t), side);
    const c = add(p, mul(n, L.half + setback + d / 2));
    const poly = rectPoly(c, w, d, Math.atan2(t[1], t[0]));
    return { poly: clockwise(poly), facing: mul(n, -1), center: c, t, n };
  };
  const frontEntrance = (poly: Vec[], facing: Vec, kind: Entrance['kind'] = 'front', t = 0.5): Entrance => {
    let best = 0, bi = 0;
    for (let i = 0; i < poly.length; i++) {
      const e = norm(sub(poly[(i + 1) % poly.length], poly[i]));
      const out: Vec = [e[1], -e[0]];
      const d = out[0] * facing[0] + out[1] * facing[1];
      if (d > best) {
        best = d;
        bi = i;
      }
    }
    return { edge: bi, t, kind };
  };
  const addBuilding = (poly: Vec[], type: BuildingType, floors: number, facing: Vec, extra: Partial<Building> = {}) => {
    const front = frontEntrance(poly, facing, type === 'garage' || type === 'workshop' ? 'garage' : 'front', 0.35 + rand() * 0.3);
    const entrances: Entrance[] = [front];
    if (type !== 'house' || rand() < 0.5) {
      entrances.push({ edge: (front.edge + 2) % 4, t: 0.3 + rand() * 0.4, kind: type === 'house' ? 'back' : 'service' });
    }
    const b: Building = { id: `b${bid++}`, type, poly, floors, entrances, ...extra };
    buildings.push(b);
    reserve(poly);
    return b;
  };
  const addLot = (poly: Vec[], kind: Lot['kind'], surface: Lot['surface']) => {
    lots.push({ id: `l${lid++}`, kind, surface, poly: clockwise(poly) });
    reserve(poly);
  };
  const prop = (type: Prop['type'], p: Vec, rot = 0, extra: Partial<Prop> = {}) =>
    props.push({ id: `p${pid++}`, type, x: Math.round(p[0] * 100) / 100, y: Math.round(p[1] * 100) / 100, rot, ...extra });

  // --- beach and sea -----------------------------------------------------------------------
  const shore: Vec[] = [];
  for (let x = 0; x <= SIZE; x += 25) shore.push([x, COAST_Y + 38 + Math.sin(x / 170) * 26 + Math.sin(x / 61) * 4]);
  const sea: Vec[] = [];
  for (let x = 0; x <= SIZE; x += 25) sea.push([x, COAST_Y + 105 + Math.sin(x / 170) * 26 + Math.sin(x / 47) * 7]);
  lots.push({ id: `l${lid++}`, kind: 'beach', surface: 'sand', poly: clockwise([...shore, [SIZE, SIZE], [0, SIZE]]) });
  lots.push({ id: `l${lid++}`, kind: 'sea', surface: 'water', poly: clockwise([...sea, [SIZE, SIZE], [0, SIZE]]) });
  for (let x = 20; x < SIZE; x += 22 + rand() * 18) {
    const y = COAST_Y + 44 + Math.sin(x / 170) * 26 + rand() * 30;
    prop('palm', [x, y]);
  }

  // --- key lots: gas station, mini-market, gun shop, a park ---------------------------------
  const pick = (pred: (r: Road, a: MapNode, b: MapNode) => boolean) =>
    lines.find(({ r }) => pred(r, byId.get(r.a)!, byId.get(r.b)!));
  const avenueWest = pick((r, a) => r.kind === 'avenue' && r.name === 'Solana Avenue' && a.x > 380 && a.x < 460)!;
  // gas station on the north side of the avenue
  {
    const L = avenueWest;
    const s = L.line.length * 0.42;
    const lot = frontRect(L, s, -1, 46, 36, 0.5);
    addLot(lot.poly, 'gas_station', 'concrete');
    const canopyC = add(add(lot.center, mul(lot.n, 6)), mul(lot.t, -6));
    const ang = Math.atan2(lot.t[1], lot.t[0]);
    prop('gas_canopy', canopyC, ang, { w: 20, h: 12 });
    for (const [u, v] of [[-6, -2.5], [0, -2.5], [6, -2.5], [-6, 2.5], [0, 2.5], [6, 2.5]] as Vec[])
      prop('gas_pump', add(canopyC, add(mul(lot.t, u), mul(lot.n, v))), ang);
    const storeC = add(add(lot.center, mul(lot.n, -10.5)), mul(lot.t, 14));
    const store = clockwise(rectPoly(storeC, 14, 10, ang));
    addBuilding(store, 'gas_store', 1, lot.facing, { key: true, name: 'Gas station store' });
  }
  // mini-market on a downtown street corner with a small car park
  const mmRoad =
    pick((r, a, b) => r.kind === 'street' && zoneAt(a.x, a.y) === 'downtown' && Math.abs(a.y - b.y) < 30 && a.x > 600 && a.x < 700 && a.y > 650 && a.y < 760) ??
    pick((r, a) => r.kind === 'street' && zoneAt(a.x, a.y) === 'downtown')!;
  let spawn: Vec = [750, 700];
  {
    const L = mmRoad;
    const s = 14;
    const bld = frontRect(L, s, 1, 18, 12, 1);
    const mm = addBuilding(bld.poly, 'minimarket', 1, bld.facing, { key: true, roofSprite: 'bld_minimarket_roof', name: 'Mini-market' });
    void mm;
    const park = frontRect(L, s + 19, 1, 16, 14, 0.5);
    addLot(park.poly, 'parking', 'parking');
    const at = L.line.at(s + 9);
    spawn = add(at.p, mul(right(at.t), L.half - 1.2));
  }
  // gun shop on the boulevard
  {
    const L = pick((r, a) => r.name === 'Harbor Boulevard' && a.y > 260 && a.y < 420)!;
    const bld = frontRect(L, 20, 1, 15, 12, 0.6);
    addBuilding(bld.poly, 'gunshop', 1, bld.facing, { key: true, name: 'Gun shop' });
    const park = frontRect(L, 37, 1, 13, 12, 0.5);
    addLot(park.poly, 'parking', 'parking');
  }
  // a park and a plaza downtown
  {
    const L = pick((r, a) => r.kind === 'street' && zoneAt(a.x, a.y) === 'downtown' && a.x > 800 && a.y > 250 && a.y < 360)!;
    const pk = frontRect(L, 12, 1, 60, 45, 0.5);
    if (!blocked(pk.poly, 0)) {
      addLot(pk.poly, 'park', 'grass');
      for (let k = 0; k < 14; k++) prop(rand() < 0.5 ? 'tree' : 'palm', add(pk.center, add(mul(pk.t, (rand() - 0.5) * 52), mul(pk.n, (rand() - 0.5) * 36))));
      for (let k = 0; k < 4; k++) prop('bench', add(pk.center, add(mul(pk.t, (k - 1.5) * 11), mul(pk.n, -16))), Math.atan2(pk.t[1], pk.t[0]));
    }
  }

  // --- everything else: buildings along every road frontage --------------------------------
  const TYPES: Record<Zone, [BuildingType, number][]> = {
    downtown: [['store', 5], ['office', 4], ['apartment', 5], ['restaurant', 2], ['bar', 1], ['hotel', 1], ['clinic', 0.3]],
    suburb: [['house', 12], ['motel', 0.4], ['store', 0.8], ['restaurant', 0.4]],
    industrial: [['warehouse', 6], ['workshop', 3], ['garage', 2], ['office', 0.6]],
    coast: [['house', 4], ['restaurant', 1.5], ['bar', 1.2], ['hotel', 1], ['motel', 1]],
  };
  const pickType = (z: Zone): BuildingType => {
    const list = TYPES[z];
    let k = rand() * list.reduce((s, [, w]) => s + w, 0);
    for (const [t, w] of list) if ((k -= w) <= 0) return t;
    return list[0][0];
  };
  const dims = (z: Zone, t: BuildingType): { w: number; d: number; set: number; gap: number; floors: number } => {
    switch (t) {
      case 'house':
        return { w: 10 + rand() * 5, d: 9 + rand() * 5, set: 5 + rand() * 4, gap: 5 + rand() * 6, floors: rand() < 0.3 ? 2 : 1 };
      case 'warehouse':
        return { w: 26 + rand() * 22, d: 22 + rand() * 16, set: 4 + rand() * 4, gap: 4 + rand() * 6, floors: 1 };
      case 'workshop':
      case 'garage':
        return { w: 14 + rand() * 8, d: 12 + rand() * 8, set: 3 + rand() * 3, gap: 3 + rand() * 4, floors: 1 };
      case 'motel':
        return { w: 28 + rand() * 10, d: 11, set: 6, gap: 6, floors: 2 };
      case 'hotel':
        return { w: 24 + rand() * 10, d: 18 + rand() * 8, set: 1.5, gap: 2, floors: 6 + Math.floor(rand() * 8) };
      default:
        return z === 'downtown'
          ? { w: 12 + rand() * 18, d: 14 + rand() * 14, set: 0.6, gap: 0.8 + rand() * 1.5, floors: 2 + Math.floor(rand() * rand() * 10) }
          : { w: 11 + rand() * 9, d: 10 + rand() * 6, set: 2 + rand() * 3, gap: 3 + rand() * 4, floors: 1 + Math.floor(rand() * 2) };
    }
  };
  for (const L of lines) {
    if (L.r.kind === 'alley' || L.r.kind === 'coastal') continue;
    for (const side of [1, -1] as const) {
      let s = 6;
      while (s < L.line.length - 8) {
        const mid = L.line.at(s);
        const z = zoneAt(mid.p[0], mid.p[1]);
        const t = pickType(z);
        const d = dims(z, t);
        let placed = false;
        for (const shrink of [1, 0.75, 0.55]) {
          const w = d.w * (shrink === 1 ? 1 : 0.85), dd = d.d * shrink;
          if (s + w > L.line.length - 4) break;
          const r = frontRect(L, s, side, w, dd, d.set);
          if (blocked(r.poly, 0.2)) continue;
          addBuilding(r.poly, t, d.floors, r.facing, t === 'house' && rand() < 0.6 ? { roof: 'terracotta' } : {});
          // yards: trees behind houses, palms in front of coastal homes
          if (t === 'house' && rand() < 0.7) {
            const yard = add(r.center, mul(r.n, dd / 2 + 4 + rand() * 4));
            prop(rand() < 0.6 ? 'tree' : 'palm', yard);
          }
          s += w + d.gap;
          placed = true;
          break;
        }
        if (!placed) s += 4;
      }
    }
  }
  // coast: beach houses and bars on the land side of Ocean Drive
  for (const L of lines.filter((l) => l.r.kind === 'coastal')) {
    let s = 8;
    while (s < L.line.length - 10) {
      const t = pickType('coast');
      const d = dims('coast', t);
      const r = frontRect(L, s, -1, d.w, Math.min(d.d, 16), Math.max(2, d.set));
      if (!blocked(r.poly, 0.3)) {
        addBuilding(r.poly, t, Math.min(d.floors, 4), r.facing);
        s += d.w + d.gap;
      } else s += 5;
    }
  }

  // --- avenue median palms and sidewalk benches/bins downtown ------------------------------
  for (const L of lines) {
    if (L.r.median) {
      const dv = -roadWidth(L.r) / 2 + L.r.lanesB * L.r.laneWidth + L.r.median / 2;
      for (let s = 30; s < L.line.length - 30; s += 14) {
        const { p, t } = L.line.at(s);
        prop('palm', add(p, mul(right(t), dv)));
      }
    }
    const a = byId.get(L.r.a)!;
    if (L.r.sidewalk >= 3 && zoneAt(a.x, a.y) === 'downtown')
      for (let s = 20; s < L.line.length - 20; s += 45 + rand() * 30) {
        const { p, t } = L.line.at(s);
        const side = rand() < 0.5 ? 1 : -1;
        const q = add(p, mul(right(t), side * (L.half - 0.9)));
        prop(rand() < 0.5 ? 'bench' : 'bin', q, Math.atan2(t[1], t[0]));
      }
  }
  // cars in parking lots
  for (const lot of lots.filter((l) => l.kind === 'parking' || l.kind === 'gas_station')) {
    if (lot.kind === 'gas_station') continue;
    const [p0, p1, , p3] = lot.poly;
    const along = norm(sub(p1, p0)), across = norm(sub(p3, p0));
    const Lr = dist(p0, p1), D = dist(p0, p3);
    for (const [base, inward] of [[p0, across], [p3, mul(across, -1)]] as [Vec, Vec][])
      for (let s = 2.8; s <= Lr - 1.5; s += 2.6)
        if (D >= 11 && rand() < 0.45) prop('parked_car', add(add(base, mul(along, s)), mul(inward, 2.5)), Math.atan2(inward[1], inward[0]));
  }

  const data: MapData = {
    version: 1,
    name: 'district1',
    bounds: { x0: 0, y0: 0, x1: SIZE, y1: SIZE },
    ground: 'grass',
    spawn: { x: Math.round(spawn[0] * 10) / 10, y: Math.round(spawn[1] * 10) / 10 },
    nodes: liveNodes,
    roads,
    lots,
    buildings: buildings.map((b) => ({ ...b, poly: b.poly.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100] as Vec) })),
    props,
  };
  addHighway(data);
  return data;
}

function bend(a: MapNode, b: MapNode, amount: number): Vec {
  const m: Vec = [(a.x + b.x) / 2, (a.y + b.y) / 2];
  const d = norm([b.x - a.x, b.y - a.y]);
  return add(m, mul(right(d), amount));
}

/** Footprints are stored clockwise on screen (positive shoelace area with y down). */
export function clockwise(p: Vec[]): Vec[] {
  return polyArea(p) >= 0 ? p : p.slice().reverse();
}

class SpatialHash<T> {
  private cells = new Map<string, T[]>();
  constructor(private size: number) {}
  add(v: T, x0: number, y0: number, x1: number, y1: number): void {
    const S = this.size;
    for (let x = Math.floor(x0 / S); x <= Math.floor(x1 / S); x++)
      for (let y = Math.floor(y0 / S); y <= Math.floor(y1 / S); y++) {
        const k = `${x},${y}`;
        let l = this.cells.get(k);
        if (!l) this.cells.set(k, (l = []));
        l.push(v);
      }
  }
  query(x0: number, y0: number, x1: number, y1: number): Set<T> {
    const S = this.size;
    const out = new Set<T>();
    for (let x = Math.floor(x0 / S); x <= Math.floor(x1 / S); x++)
      for (let y = Math.floor(y0 / S); y <= Math.floor(y1 / S); y++) for (const v of this.cells.get(`${x},${y}`) ?? []) out.add(v);
    return out;
  }
}
