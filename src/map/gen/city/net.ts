import type { MapNode, Road, Vec } from '../../types';
import { Polyline, add, catmullRom, centroid, dist, dot, mul, norm, pointInPoly, right, rng, segDist, sub } from '../../geom';
import { PolySet } from '../../water';
import { mergeChains, planarize, simplify, type LineAttr, type SoupLine } from './planar';
import { DISTRICTS, W, fbm, type District } from './geo';

/**
 * The road network: arterials and causeways drawn by hand, a street grid per district (with
 * jogs, dead ends, curves and alleys), all planarised together; then the elevated highways
 * (one-way carriageways, roundabout interchanges, diamond ramps down to the arterials).
 */

export const ATTR = {
  street: { kind: 'street', lanesF: 1, lanesB: 1, laneWidth: 3.4, sidewalk: 3, speed: 40, rank: 1 },
  border: { kind: 'street', lanesF: 1, lanesB: 1, laneWidth: 3.4, sidewalk: 3, speed: 45, rank: 2 },
  wide: { kind: 'street', lanesF: 2, lanesB: 2, laneWidth: 3.4, sidewalk: 3.5, speed: 50, rank: 3 },
  oneway: { kind: 'street', lanesF: 2, lanesB: 0, laneWidth: 3.4, sidewalk: 3.5, speed: 50, rank: 1 },
  avenue: { kind: 'avenue', lanesF: 2, lanesB: 2, laneWidth: 3.5, sidewalk: 4, speed: 60, median: 4, rank: 4 },
  boulevard: { kind: 'avenue', lanesF: 3, lanesB: 3, laneWidth: 3.5, sidewalk: 4, speed: 70, median: 5, rank: 5 },
  coastal: { kind: 'coastal', lanesF: 1, lanesB: 1, laneWidth: 3.6, sidewalk: 5, speed: 40, rank: 3 },
  rural: { kind: 'street', lanesF: 1, lanesB: 1, laneWidth: 3.5, sidewalk: 0, speed: 80, rank: 2 },
  lane: { kind: 'street', lanesF: 1, lanesB: 1, laneWidth: 3.2, sidewalk: 2, speed: 30, rank: 1 },
  alley: { kind: 'alley', lanesF: 1, lanesB: 0, laneWidth: 4, sidewalk: 0, speed: 20, markings: false, rank: 0 },
} satisfies Record<string, LineAttr>;

const HW = { kind: 'highway', lanesF: 3, lanesB: 0, laneWidth: 3.6, sidewalk: 0, speed: 110 } as const;
const RAMP = { kind: 'highway', lanesF: 1, lanesB: 0, laneWidth: 4.2, sidewalk: 0, speed: 60 } as const;
/** Centre line to carriageway centre (half the median + half the carriageway). */
const CW = 1.5 + 1.5 * 3.6;
const RB_R = 58;
const CORRIDOR = 62;

export interface Net {
  nodes: MapNode[];
  roads: Road[];
  /** Highway centre lines (for keeping buildings away). */
  highways: Vec[][];
  /** Areas where nothing gets built (airport, port yard, golf, parks). */
  keepOut: Vec[][];
  /** Causeway fill strips (dry land along causeways). */
  fills: Vec[][];
  spawnHint: Vec;
  /** Where highways stop at the map edge (a road-closed barrier goes across). */
  closed: { p: Vec; t: Vec }[];
}

interface Ctx {
  land: (p: Vec) => boolean;
  keepOut: (p: Vec) => boolean;
}

// --- hand-drawn lines ----------------------------------------------------------------------------

interface Drawn {
  pts: Vec[];
  attr: LineAttr;
  name?: string;
  /** Longest water crossing allowed (m); longer stretches are cut. */
  bridge?: number;
}

function arterials(coast: Vec[]): Drawn[] {
  const out: Drawn[] = [];
  const A = ATTR;
  // the coast road: follows the mainland shore 130 m inland, all the way down
  const sm = new Polyline(catmullRom(coast.filter((_, i) => i % 6 === 0), 25));
  const bay: Vec[] = [];
  for (let s = 0; s < sm.length; s += 40) {
    const { p, t } = sm.at(s);
    if (p[1] < 150 || p[1] > W - 120) continue;
    bay.push(add(p, mul(right(t), 135)));
  }
  out.push({ pts: bay, attr: A.boulevard, name: 'Bayshore Boulevard', bridge: 200 });
  const ns = (x: number, y0: number, y1: number, attr: LineAttr, name: string, wob = 1) => {
    const pts: Vec[] = [];
    for (let y = y0; y <= y1; y += 60) pts.push([x + fbm(x / 500, y / 900, 3) * 25 * wob, y]);
    out.push({ pts, attr, name, bridge: 200 });
  };
  const ew = (y: number, x0: number, x1: number, attr: LineAttr, name: string, wob = 1) => {
    const pts: Vec[] = [];
    for (let x = x0; x <= x1; x += 60) pts.push([x, y + fbm(x / 900, y / 500, 5) * 25 * wob]);
    out.push({ pts, attr, name, bridge: 200 });
  };
  ns(5950, 150, 5250, A.wide, 'Second Avenue');
  ns(5420, 150, 7350, A.avenue, 'Twelfth Avenue');
  ns(4700, 150, 10950, A.avenue, 'Twenty-Seventh Avenue');
  ns(4100, 150, 10950, A.wide, 'Thirty-Seventh Avenue');
  ns(3350, 150, 3640, A.wide, 'Forty-Seventh Avenue');
  ns(3350, 5080, 10950, A.wide, 'Forty-Seventh Avenue');
  ns(2550, 150, 3640, A.avenue, 'Fifty-Seventh Avenue');
  ns(2550, 5080, 10950, A.avenue, 'Fifty-Seventh Avenue');
  ns(1900, 150, 10950, A.wide, 'Sixty-Seventh Avenue');
  ns(800, 150, 10950, A.rural, 'Swamp Road', 3);
  ew(150, 300, 6700, A.wide, 'North Boundary Road', 0.3);
  ew(1250, 300, 6700, A.avenue, 'Seventy-Ninth Street');
  ew(2100, 300, 6700, A.wide, 'Fifty-Fourth Street');
  ew(3500, 300, 6700, A.avenue, 'Thirty-Sixth Street');
  ew(4600, 300, 1960, A.wide, 'Twentieth Street');
  ew(4600, 3760, 6700, A.wide, 'Twentieth Street');
  ew(5900, 300, 6700, A.wide, 'Flagler Street');
  ew(6700, 300, 6700, A.avenue, 'Eighth Street');
  ew(7600, 300, 6200, A.avenue, 'Coral Way');
  ew(8700, 300, 6200, A.wide, 'Bird Road');
  ew(9800, 300, 5500, A.wide, 'Sunset Drive');
  ew(10900, 300, 4600, A.wide, 'South Boundary Road', 0.3);
  // the old diagonal highway, now a boulevard
  out.push({ pts: catmullRom([[6250, 7200], [5650, 7880], [5000, 8500], [4300, 9100], [3500, 9700], [2600, 10400], [1700, 10960]], 40), attr: A.boulevard, name: 'Dixie Boulevard', bridge: 200 });
  // the barrier island
  ns(9370, 150, 7150, A.wide, 'Beach Avenue', 0.6);
  ns(8830, 300, 7000, A.border, 'West Avenue', 0.6);
  out.push({ pts: catmullRom([[9560, 5700], [9580, 6200], [9540, 6700], [9420, 7120]], 30), attr: A.coastal, name: 'Shore Drive' });
  // the key
  out.push({ pts: catmullRom([[7990, 8620], [8100, 9200], [8250, 9800], [8260, 10380]], 30), attr: A.avenue, name: 'Key Avenue' });
  return out;
}

/** Causeways over the bay (any length of water allowed). */
function causeways(): { line: Drawn; fill: [number, number][] }[] {
  const A = ATTR;
  const c = (pts: Vec[], attr: LineAttr, name: string, fill: [number, number][]) => ({ line: { pts: catmullRom(pts, 25), attr, name, bridge: 1e9 }, fill });
  return [
    c([[6500, 1262], [7000, 1265], [7300, 1262], [8010, 1268], [8400, 1270], [8830, 1272], [9370, 1275]], A.avenue, 'North Causeway', [[0.12, 0.27], [0.57, 0.68]]),
    c([[6420, 4705], [6815, 4705], [7045, 4705], [7165, 4706], [7395, 4708], [7515, 4708], [7745, 4709], [7865, 4709], [8095, 4710], [8215, 4710], [8445, 4711], [8830, 4712]], A.border, 'Venetian Causeway', []),
    c([[6470, 5932], [6800, 5960], [7200, 6000], [7600, 6040], [8000, 6085], [8400, 6170], [8700, 6330], [8830, 6400], [9370, 6420]], A.boulevard, 'Causeway Boulevard', [[0.0, 0.3], [0.36, 0.7]]),
    c([[6580, 6930], [6800, 6880], [7000, 6830], [7500, 6800], [8350, 6800]], A.wide, 'Port Boulevard', [[0.25, 0.62]]),
    c([[6420, 7660], [6800, 7740], [7050, 7840], [7300, 8080], [7600, 8220], [7850, 8360], [7990, 8620]], A.avenue, 'Key Causeway', [[0.05, 0.4], [0.72, 0.88]]),
    // short bridges to the private islands
    c([[7760, 6050], [7760, 5880], [7760, 5820]], A.lane, 'Star Island Drive', []),
    c([[7520, 6040], [7520, 6180], [7520, 6230]], A.lane, 'Palm Island Drive', []),
    c([[7470, 5818], [7650, 5822], [7850, 5815], [8070, 5822]], A.lane, 'Star Island Drive', []),
    c([[7250, 6228], [7450, 6232], [7650, 6226], [7825, 6234]], A.lane, 'Palm Island Drive', []),
  ];
}

// --- district grids --------------------------------------------------------------------------------

function districtLines(d: District, rand: () => number, ctx: Ctx): SoupLine[] {
  const out: SoupLine[] = [];
  const c = centroid(d.poly);
  const ca = Math.cos(d.angle), sa = Math.sin(d.angle);
  const toW = (u: number, v: number): Vec => [c[0] + u * ca - v * sa, c[1] + u * sa + v * ca];
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of d.poly) {
    const dx = p[0] - c[0], dy = p[1] - c[1];
    const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const seq = (a: number, b: number, step: number) => {
    const r: number[] = [];
    for (let x = a + step * (0.3 + rand() * 0.4); x < b; x += step * (0.85 + rand() * 0.3)) r.push(x);
    return r;
  };
  const us = seq(u0, u1, d.sx), vs = seq(v0, v1, d.sy);
  const warp = (p: Vec): Vec => (d.warp ? [p[0] + fbm(p[0] / 420, p[1] / 420, 71) * d.warp, p[1] + fbm(p[0] / 420, p[1] / 420, 93) * d.warp] : p);
  const inside = (p: Vec) => pointInPoly(p, d.poly) && ctx.land(p) && !ctx.keepOut(p);

  /** Emits the kept stretches of one grid line, sampled every 12 m and clipped. */
  const emit = (fixed: number, cuts: number[], alongU: boolean, attr: LineAttr, reverse: boolean) => {
    const jit = (rand() - 0.5) * 2 * d.jitter;
    const at = (t: number, off: number) => warp(alongU ? toW(t, fixed + jit + off) : toW(fixed + jit + off, t));
    const lo = alongU ? u0 : v0, hi = alongU ? u1 : v1;
    const bounds = [lo, ...cuts, hi];
    let run: Vec[] = [];
    const flush = () => {
      if (run.length >= 2) out.push({ pts: reverse ? run.reverse() : run, attr });
      run = [];
    };
    for (let k = 0; k + 1 < bounds.length; k++) {
      const a = bounds[k], b = bounds[k + 1];
      const r = rand();
      let from = a, to = b, off = 0;
      if (r < d.drop) {
        flush();
        continue;
      } else if (r < d.drop + d.culdesac) {
        // a dead end: only part of this block side is built
        flush();
        if (rand() < 0.5) from = a + (b - a) * 0.45;
        else to = b - (b - a) * 0.45;
      } else if (r < d.drop + d.culdesac + d.jog) {
        flush();
        off = (rand() < 0.5 ? -1 : 1) * (10 + rand() * 18);
      }
      for (let t = from; t <= to + 0.01; t += Math.min(12, (to - from) / 2)) {
        const p = at(Math.min(t, to), off);
        if (inside(p)) run.push(p);
        else flush();
      }
      if (from !== a || to !== b || off) flush();
    }
    flush();
  };
  const cross = d.oneway ? ATTR.oneway : ATTR.street;
  us.forEach((u) => emit(u, vs, false, ATTR.street, false));
  vs.forEach((v, j) => emit(v, us, true, cross, !!d.oneway && j % 2 === 1));
  // service alleys down the middle of some blocks
  if (d.alley > 0)
    for (let i = 0; i + 1 < us.length; i++)
      for (let j = 0; j + 1 < vs.length; j++) {
        if (rand() > d.alley) continue;
        const u = (us[i] + us[i + 1]) / 2 + (rand() - 0.5) * 8;
        const pts: Vec[] = [];
        for (let v = vs[j]; v <= vs[j + 1]; v += 10) {
          const p = warp(toW(u, v));
          if (!inside(p)) break;
          pts.push(p);
        }
        if (pts.length >= 3) out.push({ pts, attr: ATTR.alley });
      }
  // a few diagonal streets that ignore the grid
  for (let k = 0; k < (d.diagonals ?? 0); k++) {
    const a = rand() * Math.PI;
    const dir: Vec = [Math.cos(a), Math.sin(a)];
    const pts: Vec[] = [];
    const R = Math.max(u1 - u0, v1 - v0);
    for (let s = -R; s <= R; s += 15) {
      const p = add(c, mul(dir, s));
      if (inside(p)) pts.push(p);
      else if (pts.length > 2) break;
      else pts.length = 0;
    }
    if (pts.length > 4) out.push({ pts, attr: ATTR.wide });
  }
  return out;
}

/** District edges become streets, so neighbouring grids meet at a street. */
function borderLines(ctx: Ctx): SoupLine[] {
  const seen = new Set<string>();
  const out: SoupLine[] = [];
  const key = (a: Vec, b: Vec) => {
    const k1 = `${Math.round(a[0] / 20)},${Math.round(a[1] / 20)}`, k2 = `${Math.round(b[0] / 20)},${Math.round(b[1] / 20)}`;
    return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
  };
  for (const d of DISTRICTS) {
    if (d.zone === 'rural' || d.zone === 'island' || d.zone === 'villas') continue;
    for (let i = 0; i < d.poly.length; i++) {
      const a = d.poly[i], b = d.poly[(i + 1) % d.poly.length];
      const k = key(a, b);
      if (seen.has(k)) continue;
      seen.add(k);
      let run: Vec[] = [];
      const n = Math.ceil(dist(a, b) / 12);
      for (let j = 0; j <= n; j++) {
        const p: Vec = [a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n];
        const q: Vec = [p[0] + fbm(p[0] / 300, p[1] / 300, 9) * 10, p[1] + fbm(p[0] / 300, p[1] / 300, 19) * 10];
        if (q[0] < 120 || q[1] < 120 || q[0] > W - 120 || q[1] > W - 120 || !ctx.land(q) || ctx.keepOut(q)) {
          if (run.length >= 2) out.push({ pts: run, attr: ATTR.border });
          run = [];
        } else run.push(q);
      }
      if (run.length >= 2) out.push({ pts: run, attr: ATTR.border });
    }
  }
  return out;
}

/** Cuts a drawn line where it leaves the land for longer than its bridge allowance. */
function clipDrawn(l: Drawn, land: (p: Vec) => boolean): SoupLine[] {
  const pts = catmullRom(l.pts, 12);
  const wet = pts.map((p) => !land(p));
  const out: SoupLine[] = [];
  let run: Vec[] = [];
  let i = 0;
  const attr = { ...l.attr, name: l.name };
  while (i < pts.length) {
    if (!wet[i]) {
      run.push(pts[i++]);
      continue;
    }
    let j = i;
    let len = 0;
    while (j < pts.length && wet[j]) {
      if (j > i) len += dist(pts[j - 1], pts[j]);
      j++;
    }
    const bridged = len <= (l.bridge ?? 0) && i > 0 && j < pts.length;
    if (bridged) for (let k = i; k < j; k++) run.push(pts[k]);
    else {
      if (run.length >= 2) out.push({ pts: run, attr });
      run = [];
    }
    i = j;
  }
  if (run.length >= 2) out.push({ pts: run, attr });
  return out;
}

// --- highways ----------------------------------------------------------------------------------------

/** A piece ends at a roundabout interchange, on a ground road, or at a closed road (map edge). */
type End = 'rb' | 'ground' | 'closed';

interface Piece {
  pts: Vec[];
  /** What each end attaches to: a roundabout interchange or the ground. */
  ends: [End, End];
  name: string;
}

const RBS: Vec[] = [[5120, 2950], [5150, 5450], [1480, 2900], [1500, 5450]];

function highwayPieces(): Piece[] {
  const sm = (ctrl: Vec[]) => catmullRom(ctrl, 20);
  return [
    { name: 'Interstate 1', pts: sm([[5150, 75], [5180, 1500], [5120, 2950]]), ends: ['closed', 'rb'] },
    { name: 'Interstate 1', pts: sm([[5120, 2950], [5160, 4300], [5150, 5450]]), ends: ['rb', 'rb'] },
    { name: 'Interstate 1', pts: sm([[5150, 5450], [5330, 6250], [5620, 6900], [5840, 7360], [5900, 7600]]), ends: ['rb', 'ground'] },
    { name: 'Airport Expressway', pts: sm([[1500, 5450], [2500, 5410], [3800, 5420], [5150, 5450]]), ends: ['rb', 'rb'] },
    { name: 'Airport Expressway', pts: sm([[5150, 5450], [5900, 5520], [6250, 5760], [6470, 5932]]), ends: ['rb', 'ground'] },
    { name: 'Western Expressway', pts: sm([[1500, 75], [1490, 1500], [1480, 2900]]), ends: ['closed', 'rb'] },
    { name: 'Western Expressway', pts: sm([[1480, 2900], [1490, 4200], [1500, 5450]]), ends: ['rb', 'rb'] },
    { name: 'Western Expressway', pts: sm([[1500, 5450], [1530, 8000], [1500, 10900]]), ends: ['rb', 'ground'] },
    { name: 'Bay Expressway', pts: sm([[1480, 2900], [3300, 2920], [5120, 2950]]), ends: ['rb', 'rb'] },
    { name: 'Bay Expressway', pts: sm([[5120, 2950], [6000, 2975], [7500, 3010], [8400, 3040], [8830, 3050]]), ends: ['rb', 'ground'] },
  ];
}

// --- road table helpers -------------------------------------------------------------------------------

class Roads {
  nodes: MapNode[] = [];
  roads: Road[] = [];
  private nid = 0;
  private rid = 0;
  node(p: Vec, extra: Partial<MapNode> = {}): MapNode {
    const n: MapNode = { id: `n${this.nid++}`, x: Math.round(p[0] * 10) / 10, y: Math.round(p[1] * 10) / 10, ...extra };
    this.nodes.push(n);
    return n;
  }
  road(a: MapNode, b: MapNode, attr: Omit<Road, 'id' | 'a' | 'b'>, pts: Vec[] = []): Road {
    const r: Road = { id: `r${this.rid++}`, a: a.id, b: b.id, ...attr };
    const inner = pts.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10] as Vec);
    if (inner.length) r.points = inner;
    this.roads.push(r);
    return r;
  }
  byId(id: string): MapNode {
    return this.nodes.find((n) => n.id === id)!;
  }
}

function roadOf(attr: LineAttr): Omit<Road, 'id' | 'a' | 'b'> {
  const r: Omit<Road, 'id' | 'a' | 'b'> = { kind: attr.kind, lanesF: attr.lanesF, lanesB: attr.lanesB, laneWidth: attr.laneWidth, sidewalk: attr.sidewalk, speed: attr.speed };
  if (attr.median) r.median = attr.median;
  if (attr.markings === false) r.markings = false;
  if (attr.name) r.name = attr.name;
  return r;
}

// --- the whole network ----------------------------------------------------------------------------

export function buildNet(seed: number, landPolys: Vec[][], waterPolys: Vec[][], coast: Vec[], keepOutPolys: Vec[][]): Net {
  const rand = rng(seed * 13 + 5);
  const landSet = new PolySet(landPolys);
  const waterSet = new PolySet(waterPolys);
  const cw = causeways();
  // causeway fill: dry strips along the causeways, except the bridge gaps
  const fills: Vec[][] = [];
  for (const { line, fill } of cw) {
    const L = new Polyline(line.pts);
    for (const [f0, f1] of fill) {
      const pts: Vec[] = [];
      for (let s = f0 * L.length; s <= f1 * L.length; s += 12) pts.push(L.at(s).p);
      if (pts.length < 2) continue;
      const left = pts.map((p, i) => add(p, mul(right(norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(0, i - 1)]))), 22 + fbm(p[0] / 90, 0, 4) * 5)));
      const rightSide = pts.map((p, i) => add(p, mul(right(norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(0, i - 1)]))), -22 - fbm(p[0] / 90, 1, 4) * 5)));
      fills.push([...left, ...rightSide.reverse()]);
    }
  }
  const fillSet = new PolySet(fills);
  const land = (p: Vec) => (landSet.contains(p) || fillSet.contains(p)) && !waterSet.contains(p);
  const hwPieces = highwayPieces();
  const hwLines = hwPieces.map((h) => h.pts);
  const keepSet = new PolySet(keepOutPolys);
  // interchanges are found later; streets keep out of the highway corridor near them
  const nearHighway = (p: Vec, r: number) => {
    for (const l of hwLines) for (let k = 1; k < l.length; k++) if (segDist(p, l[k - 1], l[k]) < r) return true;
    return false;
  };
  const hwGrid = new Map<string, Vec[]>();
  for (const l of hwLines)
    for (const p of l) {
      const k = `${Math.floor(p[0] / 200)},${Math.floor(p[1] / 200)}`;
      const g = hwGrid.get(k);
      if (g) g.push(p);
      else hwGrid.set(k, [p]);
    }
  const corridor = (p: Vec) => {
    const cx = Math.floor(p[0] / 200), cy = Math.floor(p[1] / 200);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const q of hwGrid.get(`${cx + i},${cy + j}`) ?? []) if (dist(p, q) < CORRIDOR + 25) return nearHighway(p, CORRIDOR);
    return false;
  };
  const ctx: Ctx = { land, keepOut: (p) => keepSet.contains(p) || corridor(p) };

  // --- ground streets ---------------------------------------------------------------------------
  const soup: SoupLine[] = [];
  for (const l of arterials(coast)) soup.push(...clipDrawn(l, land));
  for (const { line } of cw) soup.push(...clipDrawn(line, () => true));
  soup.push(...borderLines(ctx));
  for (const d of DISTRICTS) soup.push(...districtLines(d, rng(seed + Math.round(d.poly[0][0] + d.poly[0][1])), ctx));
  // private island ring roads
  const g0 = planarize(soup);
  const g = mergeChains(g0, new Set());

  const R = new Roads();
  const idMap = new Map<number, MapNode>();
  for (const [k, p] of g.nodes) idMap.set(k, R.node(p));
  for (const e of g.edges) {
    const inner = simplify(e.pts, 1.2).slice(1, -1);
    // long straight edges get a point every ~120 m so the spline keeps their shape
    R.road(idMap.get(e.a)!, idMap.get(e.b)!, roadOf(e.attr), inner);
  }

  // --- highways ---------------------------------------------------------------------------------
  const rb = new Map<string, MapNode>();
  for (const c of RBS) rb.set(`${c[0]},${c[1]}`, R.node(c, { level: 1, control: 'roundabout', radius: RB_R }));
  const groundCache = () => R.roads.filter((r) => r.kind !== 'highway').map((r) => {
    const a = R.byId(r.a), b = R.byId(r.b);
    return { r, line: new Polyline(catmullRom([[a.x, a.y], ...(r.points ?? []), [b.x, b.y]], 4)) };
  });
  let ground = groundCache();
  /** A ground node at (or near) p on the nearest bigger road, splitting it if needed. */
  const groundNode = (p: Vec, maxD = 160, minRank = 2): MapNode | null => {
    let best: { r: Road; line: Polyline; s: number; d: number } | null = null;
    for (const gr of ground) {
      const rank = gr.r.kind === 'avenue' ? 4 : gr.r.lanesF + gr.r.lanesB >= 4 ? 3 : gr.r.kind === 'alley' ? 0 : gr.r.sidewalk === 0 ? 2 : 2;
      if (rank < minRank) continue;
      const pr = gr.line.project(p);
      if (pr.d < maxD && (!best || pr.d < best.d)) best = { r: gr.r, line: gr.line, s: pr.s, d: pr.d };
    }
    if (!best) return null;
    const { r, line, s } = best;
    const a = R.byId(r.a), b = R.byId(r.b);
    if (s < 25) return a;
    if (s > line.length - 25) return b;
    const q = line.at(s).p;
    const n = R.node(q);
    const before: Vec[] = [], after: Vec[] = [];
    for (const cp of r.points ?? []) {
      const ps = line.project(cp).s;
      if (ps < s - 8) before.push(cp);
      else if (ps > s + 8) after.push(cp);
    }
    const { id: _id, a: _a, b: _b, points: _p, ...attr } = r;
    void _id; void _a; void _b; void _p;
    r.b = n.id;
    if (before.length) r.points = before;
    else delete r.points;
    R.road(n, b, attr, after);
    ground = groundCache();
    return n;
  };

  const interchanges: Vec[] = [];
  const closed: { p: Vec; t: Vec }[] = [];
  for (const piece of hwPieces) {
    const line = new Polyline(piece.pts);
    const L = line.length;
    // diamond interchanges where an avenue crosses (not too close to the ends or each other)
    const stations: number[] = [];
    const crossings: { s: number; at: Vec }[] = [];
    for (const gr of ground) {
      if (gr.r.kind !== 'avenue' && gr.r.lanesF + gr.r.lanesB < 4) continue;
      const pts = gr.line.pts;
      for (let k = 1; k < pts.length; k++)
        for (let m = 1; m < line.pts.length; m++) {
          const a = line.pts[m - 1], b = line.pts[m];
          const r = sub(b, a), q = sub(pts[k], pts[k - 1]);
          const den = r[0] * q[1] - r[1] * q[0];
          if (Math.abs(den) < 1e-9) continue;
          const w = sub(pts[k - 1], a);
          const t = (w[0] * q[1] - w[1] * q[0]) / den, u = (w[0] * r[1] - w[1] * r[0]) / den;
          if (t < 0 || t > 1 || u < 0 || u > 1) continue;
          crossings.push({ s: line.cum[m - 1] + t * dist(a, b), at: add(a, mul(r, t)) });
        }
    }
    crossings.sort((x, y) => x.s - y.s);
    for (const c of crossings) {
      if (c.s < 650 || c.s > L - 650) continue;
      if (stations.some((s) => Math.abs(s - c.s) < 1100)) continue;
      if (!land(c.at)) continue;
      stations.push(c.s);
    }

    // one-way carriageways: F runs along the piece, B back; both converge on the end nodes
    /** A closed end: the carriageways meet, then a short two-way stub runs on to the barrier (cars turn round there). */
    const closedEnd = (p: Vec, out: Vec) => {
      const n = R.node(p);
      const tip = add(p, mul(out, 45));
      R.road(n, R.node(tip), roadOf({ ...ATTR.wide, sidewalk: 0, name: piece.name }));
      closed.push({ p: add(p, mul(out, 40)), t: out });
      return n;
    };
    const endOf = (p: Vec, e: End, out: Vec) => (e === 'rb' ? rb.get(`${p[0]},${p[1]}`)! : e === 'closed' ? closedEnd(p, out) : (groundNode(p, 200) ?? R.node(p)));
    const startNode = endOf(piece.pts[0], piece.ends[0], mul(line.at(0).t, -1));
    const endP = piece.pts[piece.pts.length - 1];
    const endNode = endOf(endP, piece.ends[1], line.at(L).t);
    const off = (s: number, side: 1 | -1): Vec => {
      const { p, t } = line.at(s);
      return add(p, mul(right(t), side * CW));
    };
    type Stop = { s: number; f?: MapNode; b?: MapNode };
    const stops: Stop[] = [];
    const rampLen = 380;
    if (piece.ends[0] !== 'rb') stops.push({ s: rampLen });
    for (const s of stations) stops.push({ s: s - 300 }, { s: s + 300 });
    if (piece.ends[1] !== 'rb') stops.push({ s: L - rampLen });
    stops.sort((a, b) => a.s - b.s);
    for (const st of stops) {
      st.f = R.node(off(st.s, 1), { level: 1, control: 'yield' });
      st.b = R.node(off(st.s, -1), { level: 1, control: 'yield' });
    }
    // node chain per carriageway (ends shared)
    const chain = (side: 1 | -1): { n: MapNode; s: number }[] => [
      { n: startNode, s: 0 },
      ...stops.map((st) => ({ n: side === 1 ? st.f! : st.b!, s: st.s })),
      { n: endNode, s: L },
    ];
    for (const side of [1, -1] as const) {
      const ch = chain(side);
      for (let i = 1; i < ch.length; i++) {
        const p0 = ch[i - 1], p1 = ch[i];
        const inner: Vec[] = [];
        // pull in to the shared end nodes over the first/last 120 m
        for (let s = p0.s + 60; s < p1.s - 40; s += 60) {
          const fromEnd = Math.min(s, L - s);
          const k = Math.min(1, fromEnd / 160);
          const { p, t } = line.at(s);
          inner.push(add(p, mul(right(t), side * CW * k)));
        }
        const ramp = (p0.n.level ?? 0) !== (p1.n.level ?? 0);
        const attr = { ...(ramp ? { ...HW, lanesF: 2 } : HW), name: piece.name };
        if (side === 1) R.road(p0.n, p1.n, attr, inner);
        else R.road(p1.n, p0.n, attr, inner.slice().reverse());
      }
    }
    // diamond ramps down to the avenue at each station
    for (const s of stations) {
      const X = line.at(s);
      const c = crossings.find((q) => q.s === s)!;
      interchanges.push(c.at);
      const fOff = stops.find((st) => st.s === s - 300)!, fOn = stops.find((st) => st.s === s + 300)!;
      const n = right(X.t);
      for (const side of [1, -1] as const) {
        const target = add(c.at, mul(n, side * 75));
        const G = groundNode(target, 60, 3);
        if (!G) continue;
        const gp: Vec = [G.x, G.y];
        const d = X.t;
        if (side === 1) {
          // F leaves before the crossing and comes back on after it
          R.road(fOff.f!, G, RAMP, [add(line.at(s - 190).p, mul(n, CW + 18)), sub(gp, mul(d, 55))]);
          R.road(G, fOn.f!, RAMP, [add(gp, mul(d, 55)), add(line.at(s + 190).p, mul(n, CW + 18))]);
        } else {
          R.road(fOn.b!, G, RAMP, [add(line.at(s + 190).p, mul(n, -(CW + 18))), add(gp, mul(d, 55))]);
          R.road(G, fOff.b!, RAMP, [sub(gp, mul(d, 55)), add(line.at(s - 190).p, mul(n, -(CW + 18)))]);
        }
      }
    }
  }
  // stations without ramps (the avenue was missing) still need their ramp nodes to be plain
  // through nodes: they are, with two ends each.

  // keep only the largest connected network (drops islands of streets cut off by water)
  const adj = new Map<string, string[]>();
  for (const r of R.roads) {
    (adj.get(r.a) ?? adj.set(r.a, []).get(r.a)!).push(r.b);
    (adj.get(r.b) ?? adj.set(r.b, []).get(r.b)!).push(r.a);
  }
  const comp = new Map<string, number>();
  let best = -1, bestSize = 0, ci = 0;
  for (const n of R.nodes) {
    if (comp.has(n.id) || !adj.has(n.id)) continue;
    const stack = [n.id];
    comp.set(n.id, ci);
    let size = 0;
    while (stack.length) {
      const x = stack.pop()!;
      size++;
      for (const y of adj.get(x) ?? []) if (!comp.has(y)) comp.set(y, ci), stack.push(y);
    }
    if (size > bestSize) (bestSize = size), (best = ci);
    ci++;
  }
  const roads = R.roads.filter((r) => comp.get(r.a) === best);
  const used = new Set(roads.flatMap((r) => [r.a, r.b]));
  const nodes = R.nodes.filter((n) => used.has(n.id));
  void rand;
  void dot;
  return { nodes, roads, highways: hwLines, keepOut: keepOutPolys, fills, spawnHint: [5600, 4900], closed };
}
