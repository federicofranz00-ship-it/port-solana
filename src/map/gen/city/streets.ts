import type { MapNode, Road, Vec } from '../../types';
import { Polyline, add, bbox, catmullRom, centroid, cross, cubicBezier, dist, dot, mul, norm, quadBezier, right, rng, segDist, sub } from '../../geom';
import { PolySet } from '../../water';
import { GRIDS, OCEAN_DRIVE, bend, WORLD, angleDrift, gridAxes, hash2, unbend, latticeLine, latticePos, districtAt, fbm, inWorld, oceanOffset, wobbly, type District, type Geography, type Zone } from './geo';
import { type Block, type EdgeTag, type RingPoint, blockArea, cut, edgeDir, extent, inside, lineCrossings, obbAngle, rayCrossings, ringDist, sameTag, segCrossesRing } from './split';
import { ATTR, type LineAttr, Roads, roadOf, simplify } from './roads';
import { DIAMOND, END_RAMP, addHighways, type Piece } from './highway';

/**
 * The street network, built so that every junction is a clean one:
 *
 *  1. Main avenues are drawn by hand (gently wobbling, meeting each other close to square) and cut
 *     the land into big blocks. Highways cut a corridor of their own (nothing is built under them).
 *  2. Each block is cut again and again by a street running from one road to another, across the
 *     block's long side, until it reaches its district's block size. A cut may only end on a road,
 *     meets it at 60 degrees or more, keeps 32 m from every other junction, and lines up with a
 *     street coming from across the road when there is one (making a clean crossroads).
 *  3. The lines become the road graph: crossings and T-junctions are found exactly, short stubs are
 *     dropped, and the highways are added on top (elevated, with ramps down to the avenues).
 */

export interface CityBlock {
  pts: Vec[];
  tags: EdgeTag[];
  zone: Zone | null;
  reserved?: string;
}

export interface Net {
  nodes: MapNode[];
  roads: Road[];
  /** Highway centre lines (for keeping buildings away). */
  highways: Vec[][];
  /** Areas where nothing gets built (airport, golf, parks, beach, port, highway corridors). */
  keepOut: Vec[][];
  /** Causeway fill strips (dry land along causeways). */
  fills: Vec[][];
  spawnHint: Vec;
  /** Where highways stop at the map edge (a road-closed barrier goes across). */
  closed: { p: Vec; t: Vec }[];
  /** The final blocks, for lots and buildings. */
  blocks: CityBlock[];
}

export interface Areas {
  airport: Vec[];
  stadium: Vec[];
  golf: Vec[][];
  parks: Vec[][];
}

/** Minimum distance between junctions along a road (m). */
const GAP = 32;
const ALLEY_GAP = 30;
/** Cuts meet the road at this angle or more (sine). */
const MIN_SIN = Math.sin((55 * Math.PI) / 180);
/** Half width of a highway corridor. */
const CORR = 45;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DEBUG = !!(globalThis as any).process?.env?.CITY_DEBUG;
const t0 = Date.now();
const log = (...a: unknown[]) => DEBUG && console.log(`[city ${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

// --- small helpers ---------------------------------------------------------------------------------

interface Line {
  id: number;
  pts: Vec[];
  attr: LineAttr;
  name?: string;
}

interface Drawn {
  pts: Vec[];
  attr: LineAttr;
  name: string;
  /** Longest water crossing allowed (m); longer stretches are cut. */
  bridge: number;
  /** Gets a highway interchange wherever a highway crosses it (before any other road). */
  hub?: boolean;
}

/** Junction points with the directions of the roads leaving them. */
class Junctions {
  pts: Vec[] = [];
  arms: Vec[][] = [];
  private grid = new Map<string, number[]>();
  private static C = 40;
  private cell(x: number, y: number) {
    return `${Math.floor(x / Junctions.C)},${Math.floor(y / Junctions.C)}`;
  }
  near(p: Vec, r: number): number[] {
    const C = Junctions.C;
    const out: number[] = [];
    for (let x = Math.floor((p[0] - r) / C); x <= Math.floor((p[0] + r) / C); x++)
      for (let y = Math.floor((p[1] - r) / C); y <= Math.floor((p[1] + r) / C); y++)
        for (const i of this.grid.get(`${x},${y}`) ?? []) if (dist(this.pts[i], p) <= r) out.push(i);
    return out;
  }
  add(p: Vec, arms: Vec[] = []): number {
    const hit = this.near(p, 0.05)[0];
    if (hit !== undefined) {
      for (const a of arms) this.arm(hit, a);
      return hit;
    }
    const i = this.pts.length;
    this.pts.push(p);
    this.arms.push([]);
    for (const a of arms) this.arm(i, a);
    const k = this.cell(p[0], p[1]);
    (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(i);
    return i;
  }
  arm(i: number, a: Vec): void {
    if (!this.arms[i].some((b) => dot(a, b) > 0.985)) this.arms[i].push(a);
  }
  /** The stem of a T junction (the arm that is not part of the through road), if it is one. */
  stem(i: number): Vec | null {
    const A = this.arms[i];
    if (A.length !== 3) return null;
    for (let k = 0; k < 3; k++) {
      const a = A[(k + 1) % 3], b = A[(k + 2) % 3];
      if (dot(a, b) < -0.94) return A[k];
    }
    return null;
  }
}

const inBox = inWorld;

/** Crossings of polyline P with polyline Q: arc length along P and Q's direction there. */
function crossings(P: Vec[], Q: Vec[]): { s: number; p: Vec; q: Vec }[] {
  const out: { s: number; p: Vec; q: Vec }[] = [];
  let s0 = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i];
    const d = sub(b, a);
    const L = Math.hypot(d[0], d[1]);
    for (let j = 1; j < Q.length; j++) {
      const c = Q[j - 1], e = sub(Q[j], c);
      const den = cross(d, e);
      if (Math.abs(den) < 1e-12) continue;
      const w = sub(c, a);
      const t = cross(w, e) / den, u = cross(w, d) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      out.push({ s: s0 + t * L, p: add(a, mul(d, t)), q: norm(e) });
    }
    s0 += L;
  }
  return out.sort((x, y) => x.s - y.s);
}

/**
 * Ends a line on a target road, meeting it square: the last ~90 m bend round so the line arrives
 * at right angles, and it runs 3 m past (the stub is dropped later, the crossing makes the cut).
 */
function tee(pts: Vec[], target: Vec[], at: 'start' | 'end'): Vec[] {
  const P = at === 'end' ? pts.slice() : pts.slice().reverse();
  const n = P.length;
  const t0 = norm(sub(P[n - 1], P[n - 2]));
  const ext = [...P, add(P[n - 1], mul(t0, 900))];
  const L0 = new Polyline(P).length;
  const xs = crossings(ext, target);
  if (!xs.length) throw new Error(`tee: no crossing near ${P[n - 1]}`);
  const X = xs.reduce((a, b) => (Math.abs(b.s - L0) < Math.abs(a.s - L0) ? b : a));
  const line = new Polyline(ext);
  let nrm = right(X.q);
  const back = line.at(Math.max(0, X.s - 80)).p;
  if (dot(sub(back, X.p), nrm) < 0) nrm = mul(nrm, -1);
  const S = Math.max(0, X.s - 90);
  const P0 = line.at(S);
  const head = ext.filter((_, i) => line.cum[i] < S - 1);
  const k = Math.min(30, (X.s - S) / 3);
  const tail = cubicBezier(P0.p, add(P0.p, mul(P0.t, k)), add(X.p, mul(nrm, k)), X.p, 8);
  const out = [...head, ...tail, add(X.p, mul(nrm, -3))];
  return at === 'end' ? out : out.reverse();
}

/** Ends a line exactly where it first reaches a target road (extending it if it stops short). */
function endOn(pts: Vec[], target: Vec[]): Vec[] {
  const n = pts.length;
  const ext = [...pts, add(pts[n - 1], mul(norm(sub(pts[n - 1], pts[n - 2])), 400))];
  const L0 = new Polyline(pts).length;
  const xs = crossings(ext, target);
  if (!xs.length) throw new Error(`endOn: no crossing near ${pts[n - 1]}`);
  const X = xs.reduce((a, b) => (Math.abs(b.s - L0) < Math.abs(a.s - L0) ? b : a));
  const P = new Polyline(ext);
  return [...ext.filter((_, i) => P.cum[i] < X.s - 1), X.p];
}

/** A road round a site, open on the side facing `target`; its two ends run out to meet it square. */
function siteLoop(poly: Vec[], target: Vec[], off: number): Vec[] {
  const c = centroid(poly);
  const n = poly.length;
  // the outline pushed out by `off` (the sites are convex): each corner moves out along its bisector
  const out: Vec[] = poly.map((p, i) => {
    const a = poly[(i - 1 + n) % n], b = poly[(i + 1) % n];
    let n1 = right(norm(sub(p, a))), n2 = right(norm(sub(b, p)));
    if (dot(n1, sub(p, c)) < 0) n1 = mul(n1, -1);
    if (dot(n2, sub(p, c)) < 0) n2 = mul(n2, -1);
    const bis = norm(add(n1, n2));
    return add(p, mul(bis, off / Math.max(0.5, dot(bis, n1))));
  });
  // rounded corners, straight runs sampled every 15 m
  const p0: Vec[] = [], p1: Vec[] = [];
  for (let i = 0; i < n; i++) {
    const a = out[(i - 1 + n) % n], p = out[i], b = out[(i + 1) % n];
    const r = Math.min(40, dist(a, p) / 2.2, dist(p, b) / 2.2);
    p0.push(add(p, mul(norm(sub(a, p)), r)));
    p1.push(add(p, mul(norm(sub(b, p)), r)));
  }
  const ring: Vec[] = [];
  for (let i = 0; i < n; i++) {
    ring.push(...quadBezier(p0[i], out[i], p1[i], 6).slice(0, -1));
    const a = p1[i], b = p0[(i + 1) % n];
    const k = Math.max(1, Math.round(dist(a, b) / 15));
    for (let j = 0; j < k; j++) ring.push(add(a, mul(sub(b, a), j / k)));
  }
  // open it on the side that faces the target road
  const nearest = (p: Vec): Vec => {
    let best = target[0], bd = Infinity;
    for (let i = 1; i < target.length; i++) {
      const a = target[i - 1], ab = sub(target[i], a);
      const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1e-9)));
      const q = add(a, mul(ab, t));
      const d = dist(p, q);
      if (d < bd) (bd = d), (best = q);
    }
    return best;
  };
  const m = ring.length;
  const facing = ring.map((p, i) => {
    let nrm = right(norm(sub(ring[(i + 1) % m], ring[(i - 1 + m) % m])));
    if (dot(nrm, sub(p, c)) < 0) nrm = mul(nrm, -1);
    return dot(nrm, norm(sub(nearest(p), p))) > 0.5;
  });
  const start = facing.findIndex((f, i) => !f && facing[(i - 1 + m) % m]);
  if (start < 0) throw new Error('siteLoop: no side faces the target');
  const open: Vec[] = [];
  for (let k = 0; k < m && !facing[(start + k) % m]; k++) open.push(ring[(start + k) % m]);
  // both ends head straight for the road, so they meet it apart, not converging on one spot
  const toward = (p: Vec) => add(p, mul(norm(sub(nearest(p), p)), 12));
  open.unshift(toward(open[0]));
  open.push(toward(open[open.length - 1]));
  return tee(tee(open, target, 'start'), target, 'end');
}


/** Cuts a drawn line where it crosses more water than its bridge allowance. */
function clipDrawn(l: Drawn, land: (p: Vec) => boolean): Vec[][] {
  const pts = l.pts;
  if (l.bridge === Infinity) return [pts];
  const wet = pts.map((p) => !land(p));
  const out: Vec[][] = [];
  let run: Vec[] = [];
  let i = 0;
  while (i < pts.length) {
    if (!wet[i]) {
      run.push(pts[i++]);
      continue;
    }
    let j = i, len = 0;
    while (j < pts.length && wet[j]) {
      if (j > i) len += dist(pts[j - 1], pts[j]);
      j++;
    }
    if (len <= l.bridge && i > 0 && j < pts.length) for (let k = i; k < j; k++) run.push(pts[k]);
    else {
      // run on one point into the water so the line crosses the shore
      if (run.length >= 1) run.push(pts[i]);
      if (run.length >= 2) out.push(run);
      run = j < pts.length ? [pts[j - 1]] : [];
    }
    i = j;
  }
  if (run.length >= 2) out.push(run);
  return out;
}

/** Cuts every block a line runs right across. `onCut` sees each boundary point it cuts at. */
function cutAll(blocks: Block[], line: Vec[], tag: EdgeTag, onCut?: (b: Block, at: RingPoint, dir: Vec) => void): Block[] {
  const lb = bbox(line);
  const out: Block[] = [];
  const stack = blocks.slice();
  let guard = 0;
  while (stack.length) {
    const b = stack.pop()!;
    if (++guard > 5000) {
      const xs = lineCrossings(b, line, tag);
      throw new Error(`cutAll loops: block of ${b.pts.length} pts, area ${blockArea(b).toFixed(0)}, crossings ${JSON.stringify(xs.map((x) => [x.edge, +x.t.toFixed(4), x.p.map((v) => +v.toFixed(2)), +x.s.toFixed(2), b.tags[x.edge].k]))}`);
    }
    const bb = bbox(b.pts);
    if (bb.x1 < lb.x0 || bb.x0 > lb.x1 || bb.y1 < lb.y0 || bb.y0 > lb.y1) {
      out.push(b);
      continue;
    }
    const xs = lineCrossings(b, line, tag);
    let done = false;
    for (let k = 0; k + 1 < xs.length; k++) {
      const A = xs[k], B = xs[k + 1];
      if (B.s - A.s < 0.5) continue;
      const inner = line.slice(A.seg + 1, B.seg + 1);
      const path = new Polyline([A.p, ...inner, B.p]);
      if (!inside(b, path.at(path.length / 2).p)) continue;
      if (onCut) {
        onCut(b, A, norm(sub(line[A.seg + 1], line[A.seg])));
        onCut(b, B, norm(sub(line[B.seg + 1], line[B.seg])));
      }
      stack.push(...cut(b, A, B, inner, tag));
      done = true;
      break;
    }
    if (!done) out.push(b);
  }
  return out;
}

// --- the city ------------------------------------------------------------------------------------------

export function buildNet(seed: number, g: Geography, areas: Areas): Net {
  const rand = rng(seed * 13 + 5);
  const landSet = new PolySet([g.mainland, ...g.islands.map((i) => i.poly)]);
  /** Outside the map counts as land, so lines run off the edge instead of stopping short. */
  const land = (p: Vec) => !inBox(p) || landSet.contains(p);
  const A = ATTR;

  // --- 1. the main roads (order matters: a line may only end on one drawn before it) ----------------
  const drawn: Drawn[] = [];
  const draw = (pts: Vec[], attr: LineAttr, name: string, bridge = 200) => {
    drawn.push({ pts, attr, name, bridge });
    return pts;
  };
  const smooth01 = (x: number) => {
    const k = Math.max(0, Math.min(1, x));
    return k * k * (3 - 2 * k);
  };
  let pk = 0;
  /** A hand-placed road: a smooth curve through the control points with a little hand-drawn wobble. */
  const path = (ctrl: Vec[], wob = 1) => wobbly(ctrl, 12 * wob, 420, seed + 500 + pk++, 12);
  const both = (l: Vec[], a: Vec[], b: Vec[]) => tee(tee(l, a, 'start'), b, 'end');
  const sm = (ctrl: Vec[]) => catmullRom(ctrl, 20);

  // Bayshore Drive follows the coast; in the south-east it swings inland behind the canal homes
  const coastL = new Polyline(catmullRom(g.coast.filter((_, i) => i % 5 === 0 || i === g.coast.length - 1), 20));
  const bayPts: Vec[] = [];
  for (let s = 0; s <= coastL.length; s += 20) {
    const { p, t } = coastL.at(s);
    // (it steps inland in two places along the straight north shore, leaving deeper waterfront lots)
    const off = 110 + 270 * smooth01((p[1] - 4750) / 320) * smooth01((5820 - p[1]) / 220) + 170 * smooth01((p[1] + 1400) / 380) * smooth01((-200 - p[1]) / 380) + 160 * smooth01((p[1] - 900) / 380) * smooth01((1800 - p[1]) / 380);
    bayPts.push(add(p, mul(right(t), off)));
  }
  bayPts.unshift(add(bayPts[0], mul(norm(sub(bayPts[0], bayPts[1])), 40)));
  bayPts.push(add(bayPts[bayPts.length - 1], mul(norm(sub(bayPts[bayPts.length - 1], bayPts[bayPts.length - 2])), 150)));
  const bay = draw(bayPts, A.avenue, 'Bayshore Drive');
  const swamp = draw(path([[460, WORLD.y0 - 5], [330, -2300], [560, -1600], [330, -800], [560, 0], [330, 800], [560, 1600], [330, 2400], [560, 3200], [330, 4000], [560, 4800], [330, 5600], [560, 6400], [330, 7200], [560, 8000], [420, 8600], [460, WORLD.y1 + 5]], 1.5), A.rural, 'Swamp Road');
  /** A country road east-west at about y: it swings from side to side every `step` m. */
  const meander = (y: number, x0: number, x1: number, amp: number, step: number, s0: number): Vec[] => {
    const out: Vec[] = [];
    for (let x = x0, k = 0; x < x1 + step; x += step, k++) out.push([Math.min(x, x1), y + (k % 2 ? amp : -amp) * (0.6 + 0.4 * hash2(k, s0, 7))]);
    return out;
  };
  // the outskirts: country roads north and south of the city, out into the farmland
  const countyN = draw(both(path(meander(-1760, 250, 3600, 110, 650, 1)), swamp, bay), A.rural, 'County Line Road');
  draw(both(path(meander(-2450, 250, 3600, 150, 750, 2)), swamp, bay), A.rural, 'North Farm Road');
  const countyS = draw(both(path(meander(7340, 250, 2500, 110, 650, 3)), swamp, bay), A.rural, 'South County Road');
  draw(both(path(meander(8200, 250, 2100, 150, 750, 4)), swamp, bay), A.rural, 'South Farm Road');
  // a levee road far out in the wetland, dog-legging between the pools
  draw(path([[-1500, WORLD.y0 - 5], [-1150, -2000], [-1700, -1000], [-1150, 0], [-1750, 1000], [-1200, 2000], [-1750, 3000], [-1150, 4000], [-1700, 5000], [-1150, 6000], [-1700, 7000], [-1200, 8000], [-1500, WORLD.y1 + 5]], 0.5), A.rural, 'Levee Road');

  // the barrier islands: Collins Avenue up the bay side, Ocean Drive behind the beach, joined at the
  // south tip and bridging the inlet
  const bi = g.barrier;
  // (Ocean Drive runs right behind the promenade; further north the hotels stand on the beach)
  const inset = (pts: Vec[], dx: (y: number) => number, y0: number, y1: number) => pts.filter((p) => p[1] >= y0 && p[1] <= y1).map(([x, y]) => [x + dx(y), y] as Vec);
  // (both weave gently from side to side, so neither is one long straight)
  const weave = (y: number, a: number, k: number) => a * Math.sin(y / 250 + k) * (0.7 + 0.3 * Math.sin(y / 1170 + 2 * k));
  const collins = [...inset(bi.westN, (y) => 135 + weave(y, 85, 0), WORLD.y0 - 100, -1800), ...inset(bi.westN, (y) => 135 + weave(y, 85, 0), -1430, 1250), ...inset(bi.westS, (y) => 135 + weave(y, 80, 0) * smooth01((3700 - y) / 300), 1580, 4050)];
  const ocean = [...inset(bi.eastN, (y) => -245 + weave(y, 85, 0), WORLD.y0 - 100, -1790), ...inset(bi.eastN, (y) => -245 + weave(y, 85, 0), -1440, 1290), ...inset(bi.eastS, (y) => -oceanOffset(y), 1580, 4000)];
  const loopCtrl = [...collins.filter((_, i) => i % 4 === 0), [5045, 4250] as Vec, [5125, 4365] as Vec, [5215, 4265] as Vec, ...ocean.filter((_, i) => i % 4 === 0).reverse()];
  const loop = draw(catmullRom(loopCtrl, 12), A.wide, 'Ocean Drive', 420);

  // the causeways out to the islands land on Bayshore Drive
  draw(both(path([[3300, 700], [3480, 690], [4250, 720], [5150, 700]], 0.6), bay, loop), A.avenue, 'North Causeway', Infinity);
  draw(both(path([[3300, 1975], [3560, 1905], [3850, 1885], [4110, 1850], [4380, 1822], [4640, 1800], [5150, 1790]], 0.3), bay, loop), A.border, 'Venetian Causeway', Infinity);
  // the old highway: a long diagonal south-west out of downtown, then due south
  const dixie = draw(both(path([[3750, 3330], [3350, 3480], [3060, 3860], [2760, 4130], [2560, 4640], [2330, 5050], [2440, 5600], [2290, 6150], [2360, 6650], [2030, 7360]]), bay, countyS), A.avenue, 'Dixie Highway');
  // a drive along each bank of the river, from the bay out past its head (ended on the frame below)
  const riverDrives: Vec[][] = [];
  {
    const rl = new Polyline(g.river);
    const [w0, w1] = g.riverWidth;
    for (const side of [1, -1]) {
      const pts: Vec[] = [];
      for (let s = 0; s <= rl.length; s += 12) {
        const { p, t } = rl.at(s);
        if (p[0] < 1300) break;
        const w = (w0 + (w1 - w0) * (s / rl.length)) / 2 + 34;
        pts.push(add(p, mul(right(t), side * w)));
      }
      pts.unshift(add(pts[0], mul(norm(sub(pts[0], pts[1])), 150)));
      riverDrives.push(tee(catmullRom(pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1), 12), bay, 'start'));
    }
  }

  draw(both(path([[3450, 3200], [3700, 3190], [4200, 3060], [4600, 2965], [5150, 2950]], 0.3), bay, loop), A.avenue, 'Causeway Boulevard', Infinity);
  draw(tee(path([[3550, 3560], [3900, 3540], [4400, 3500]], 0.2), bay, 'start'), A.wide, 'Port Boulevard', Infinity);
  draw(tee(path([[3300, 4220], [3700, 4210], [4100, 4240], [4350, 4450], [4420, 4800], [4380, 5400], [4430, 5995]], 0.3), bay, 'start'), A.avenue, 'Key Avenue', Infinity);
  const star = draw(catmullRom([[4370, 2867], [4560, 2859], [4750, 2851]], 12), A.lane, 'Star Island Drive', 0);
  const palm = draw(catmullRom([[4440, 3109], [4600, 3105], [4760, 3101]], 12), A.lane, 'Palm Island Drive', 0);
  draw(both([[4540, 3140], [4540, 2830]], palm, star), A.lane, 'Island Bridge', Infinity);

  // --- the frame of main roads --------------------------------------------------------------------
  // Rows and columns on every 14th / 12th line of the city's street grid (so the streets inside run
  // with them), about 630 x 660 m apart. They are staggered: at most crossings one of the four arms
  // is left out, so a main road runs a block or two and then ends on the road across it. Nothing
  // runs straight across town: to keep going you turn, and turn back.
  const I1: Vec[] = sm([[2720, WORLD.y0 + 60], [2780, -2000], [2650, -1000], [2700, 0], [2650, 800], [2760, 1500], [2650, 2120], [2720, 2600], [2760, 3000], [2600, 3500], [2350, 3950], [2250, 4100], [2180, 4700], [2120, 5300], [2060, 6100], [1950, 6650], [1650, 6800], [1200, 7000], [900, 7300], [650, 7750], [150, 8350], [-600, WORLD.y1 - 60]]);
  const DOLPHIN_W: Vec[] = sm([[-500, 2230], [700, 2200], [1300, 2150], [1750, 2215], [2350, 2210]]);
  const DOLPHIN_BLVD: Vec[] = [[2380, 2215], [2650, 2120], [3050, 2180], [3300, 2200]];
  const AIRPORT_BLVD: Vec[] = [[2750, 4200], [2250, 4110], [1950, 3950], [1780, 3650]];
  const hubAt = [...crossings(I1, catmullRom(DOLPHIN_BLVD, 20)), ...crossings(I1, catmullRom(AIRPORT_BLVD, 20))].map((x) => x.p);
  const siteSet = new PolySet([areas.airport, areas.stadium, ...areas.golf, ...areas.parks]);
  const nearSite = (p: Vec) => [[0, 0], [45, 0], [-45, 0], [0, 45], [0, -45]].some(([dx, dy]) => siteSet.contains([p[0] + dx, p[1] + dy]));
  const westOfBay = (p: Vec) => {
    let n = 0;
    for (let i = 1; i < bayPts.length; i++) {
      const a = bayPts[i - 1], b = bayPts[i];
      if (a[1] > p[1] !== b[1] > p[1] && a[0] + ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) > p[0]) n++;
    }
    return n % 2 === 1;
  };
  /** Within d of L and running along it (not just crossing it). */
  const nearLine = (L: Vec[], p: Vec, d: number, dir: Vec) =>
    L.some((q, i) => i > 0 && Math.abs(q[0] - p[0]) < d + 60 && Math.abs(q[1] - p[1]) < d + 60 && segDist(p, L[i - 1], q) < d && Math.abs(cross(dir, norm(sub(q, L[i - 1])))) < 0.5);
  /** Hand-placed roads the frame must not run alongside or cross at a slant. */
  const handLines = [dixie, ...riverDrives, bay, catmullRom(DOLPHIN_BLVD, 20), catmullRom(AIRPORT_BLVD, 20)];
  const frame: Vec[][] = [];
  {
    const G0 = GRIDS.core;
    const [gx, gy] = gridAxes(G0);
    const P0 = (u: number, v: number): Vec => bend(G0, add(G0.origin, add(mul(gx, u), mul(gy, v))));
    const FU = (i: number) => latticePos(G0, 0, i * 12), FV = (j: number) => latticePos(G0, 1, j * 14);
    const cols = [-3, -2, -1, 0, 1], rows = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6];
    const sample = (f: (t: number) => Vec, t0: number, t1: number): Vec[] => {
      const out: Vec[] = [];
      for (let t = t0; t <= t1; t += 20) out.push(f(t));
      return out;
    };
    /** The piece of P between its crossing with A (the first) and the next with any of B, 3 m past each. */
    const between = (P: Vec[], A: Vec[], B: Vec[][]): Vec[] | null => {
      const xa = crossings(P, A)[0];
      if (!xa) return null;
      const xb = B.flatMap((Bk) => crossings(P, Bk)).filter((x) => x.s > xa.s + 50).sort((p, q) => p.s - q.s)[0];
      if (!xb) return null;
      const L = new Polyline(P);
      const a = Math.max(0, xa.s - 3), b = Math.min(L.length, xb.s + 3);
      return [L.at(a).p, ...P.filter((_, i) => L.cum[i] > a + 0.5 && L.cum[i] < b - 0.5), L.at(b).p];
    };
    type Stop = { s: number; id: string };
    type Seg = { a: string; b: string; pts: Vec[]; o: 'h' | 'v'; ok: boolean };
    const rowPts = new Map<number, Vec[]>(), colPts = new Map<number, Vec[]>();
    for (const j of rows) {
      const P = between(sample((u) => P0(u, FV(j)), -5000, 2600), swamp, [bay, countyS]);
      if (P) rowPts.set(j, P);
    }
    for (const i of cols) {
      const P = between(sample((v) => P0(FU(i), v), -6800, 7200), countyN, [countyS, bay, swamp]);
      if (P) colPts.set(i, P);
    }
    const stops = new Map<string, Stop[]>();
    const addStop = (key: string, s: number, id: string) => (stops.get(key) ?? stops.set(key, []).get(key)!).push({ s, id });
    for (const [j, R] of rowPts) {
      addStop(`r${j}`, 0, `W${j}`);
      addStop(`r${j}`, new Polyline(R).length, `E${j}`);
      for (const [i, C] of colPts) {
        const x = crossings(R, C)[0];
        if (!x) continue;
        const y = crossings(C, R)[0];
        addStop(`r${j}`, x.s, `n${i},${j}`);
        addStop(`c${i}`, y.s, `n${i},${j}`);
      }
    }
    for (const [i, C] of colPts) {
      addStop(`c${i}`, 0, `N${i}`);
      addStop(`c${i}`, new Polyline(C).length, `S${i}`);
    }
    const segs: Seg[] = [];
    for (const [key, st] of stops) {
      const P = key[0] === 'r' ? rowPts.get(+key.slice(1))! : colPts.get(+key.slice(1))!;
      const L = new Polyline(P);
      st.sort((a, b) => a.s - b.s);
      for (let k = 0; k + 1 < st.length; k++) {
        const a = st[k].s, b = st[k + 1].s;
        const pts = [L.at(a).p, ...P.filter((_, i) => L.cum[i] > a + 0.5 && L.cum[i] < b - 0.5), L.at(b).p];
        segs.push({ a: st[k].id, b: st[k + 1].id, pts, o: key[0] === 'r' ? 'h' : 'v', ok: true });
      }
    }
    // which pieces can be roads: on dry land west of the bay (short bridges allowed), clear of the
    // big sites, not alongside a highway or a hand-placed road, not meeting one at a slant
    for (const sg of segs) {
      const L = new Polyline(sg.pts);
      const why2 = (w: string) => DEBUG && log('seg', sg.o, sg.a, sg.b, w);
      if (L.length < 50) {
        why2('short');
        sg.ok = false;
        continue;
      }
      let wet = 0, near = 0, n = 0;
      for (let s = 4; s < L.length - 4; s += 10, n++) {
        const { p, t: dir } = L.at(s);
        if (!westOfBay(p) || nearSite(p)) {
          why2(!westOfBay(p) ? 'bay' : 'site');
          sg.ok = false;
          break;
        }
        wet = landSet.contains(p) ? 0 : wet + 10;
        if (wet > 170) {
          why2('wet');
          sg.ok = false;
          break;
        }
        if (nearLine(I1, p, 150, dir) || nearLine(DOLPHIN_W, p, 70, dir) || handLines.some((h) => nearLine(h, p, 70, dir))) near++;
      }
      if (!sg.ok) continue;
      if (near > 0.12 * n) (sg.ok = false), why2('near');
      for (const h of [...handLines, I1, swamp, countyN, countyS]) for (const x of crossings(sg.pts, h)) {
        const d = norm(sub(L.at(Math.min(L.length, x.s + 5)).p, L.at(Math.max(0, x.s - 5)).p));
        if (Math.abs(cross(d, x.q)) < Math.sin((50 * Math.PI) / 180)) (sg.ok = false), why2('slant');
      }
      for (const x of crossings(sg.pts, I1)) if (hubAt.some((q) => dist(q, x.p) < 430)) (sg.ok = false), why2('hub');
    }
    let live = segs.filter((s) => s.ok);
    log('frame rows', [...rowPts.keys()].join(' '), 'cols', [...colPts.keys()].join(' '), 'segs', segs.length, 'ok', live.length);
    const inner = (id: string) => id[0] === 'n';
    const degreeMap = () => {
      const d = new Map<string, Seg[]>();
      for (const s of live) for (const k of [s.a, s.b]) (d.get(k) ?? d.set(k, []).get(k)!).push(s);
      return d;
    };
    // stagger: at some four-way crossings one arm is left out (alternating which way), so the road
    // it was on ends there in a T. Only where the crossing at the arm's other end is a four-way one too
    // (it becomes a T as well, never an L), and each crossing at most once.
    let dg = degreeMap();
    const touched = new Set<string>();
    for (const [id, ss] of dg) {
      if (!inner(id) || ss.length !== 4 || touched.has(id)) continue;
      const [i, j] = id.slice(1).split(',').map(Number);
      if (hash2(i, j, 77) > 0.55) continue;
      const o = (i + j) % 2 === 0 ? 'v' : 'h';
      const arms = ss.filter((s) => s.o === o);
      if (hash2(i, j, 78) < 0.5) arms.reverse();
      for (const s of arms) {
        const other = s.a === id ? s.b : s.a;
        if (!inner(other) || touched.has(other) || dg.get(other)?.length !== 4) continue;
        live = live.filter((x) => x !== s);
        touched.add(id);
        touched.add(other);
        dg = degreeMap();
        break;
      }
    }
    // break the longest runs: a road that would carry straight on through crossing after crossing for
    // more than ~1.8 km loses the piece nearest its middle (its halves end in T junctions there)
    const keep = new Set<Seg>();
    for (let pass = 0; pass < 40; pass++) {
      dg = degreeMap();
      const seen = new Set<Seg>();
      let worst: { run: Seg[]; L: number } | null = null;
      for (const s0 of live) {
        if (seen.has(s0)) continue;
        seen.add(s0);
        const run = [s0];
        for (const start of [s0.a, s0.b]) {
          let s = s0, at = start;
          for (;;) {
            if (!inner(at)) break;
            const n = dg.get(at)!.find((x) => x !== s && x.o === s.o && !seen.has(x));
            if (!n) break;
            seen.add(n);
            run.push(n);
            at = n.a === at ? n.b : n.a;
            s = n;
          }
        }
        const L = run.reduce((a, s) => a + new Polyline(s.pts).length, 0);
        if (L > 1800 && !run.every((s) => keep.has(s)) && (!worst || L > worst.L)) worst = { run, L };
      }
      if (!worst) break;
      const mids = worst.run.map((s) => new Polyline(s.pts).at(new Polyline(s.pts).length / 2).p);
      const c: Vec = [mids.reduce((a, p) => a + p[0], 0) / mids.length, mids.reduce((a, p) => a + p[1], 0) / mids.length];
      const cand = worst.run
        .map((s, k) => ({ s, d: dist(mids[k], c) }))
        .filter(({ s }) => [s.a, s.b].every((k) => {
          // what is left there is a T, a four-way or a straight road on: never an L or a dead end
          const rest = dg.get(k)!.filter((x) => x !== s);
          return inner(k) && (rest.length >= 3 || (rest.length === 2 && rest[0].o === rest[1].o) || (rest.length === 3));
        }))
        .sort((p, q) => p.d - q.d)[0];
      if (!cand) {
        // no piece can go: bow it instead. The crossing nearest its middle moves to one side and
        // every road into it bends smoothly over to meet it there (~170 m).
        const ends = [...new Set(worst.run.flatMap((s) => [s.a, s.b]))].filter((k) => inner(k) && worst!.run.filter((s) => s.a === k || s.b === k).length === 2);
        const at = (k: string) => {
          const s = dg.get(k)![0];
          return s.a === k ? s.pts[0] : s.pts[s.pts.length - 1];
        };
        const X = ends.sort((p, q) => dist(at(p), c) - dist(at(q), c))[0];
        for (const s of worst.run) keep.add(s);
        if (!X) continue;
        const [i, j] = X.slice(1).split(',').map(Number);
        const mine = worst.run.filter((s) => s.a === X || s.b === X);
        const far = (s: Seg) => (s.a === X ? s.pts[s.pts.length - 1] : s.pts[0]);
        const along = norm(sub(far(mine[1]), far(mine[0])));
        const delta = mul(right(along), (hash2(i, j, 95) < 0.5 ? -1 : 1) * 170);
        for (const s of dg.get(X)!) {
          const fromX = s.a === X;
          const P = new Polyline(fromX ? s.pts : s.pts.slice().reverse());
          const F = Math.min(380, 0.75 * P.length);
          const moved = P.pts.map((p, q) => add(p, mul(delta, 1 - smooth01(P.cum[q] / F))));
          s.pts = fromX ? moved : moved.reverse();
        }
        log('frame bow', X, Math.round(worst.L));
        continue;
      }
      log('frame break', cand.s.a, cand.s.b, Math.round(worst.L));
      live = live.filter((x) => x !== cand.s);
    }
    // no loose ends inside the town
    for (let changed = true; changed; ) {
      changed = false;
      dg = degreeMap();
      for (const s of live)
        if ([s.a, s.b].some((k) => inner(k) && dg.get(k)!.length < 2)) {
          live = live.filter((x) => x !== s);
          changed = true;
          break;
        }
    }
    log('frame after stagger+prune', live.length);
    // join the pieces into roads: straight on through crossings, round the corner at bends
    dg = degreeMap();
    const used = new Set<Seg>();
    const along = (s: Seg, from: string) => (s.a === from ? s.pts : s.pts.slice().reverse());
    const next = (s: Seg, at: string): Seg | null => {
      if (!inner(at)) return null;
      const ss = dg.get(at)!.filter((x) => x !== s && !used.has(x));
      const all = dg.get(at)!;
      if (all.length === 2) return ss[0] ?? null;
      return ss.find((x) => x.o === s.o) ?? null;
    };
    const names = { v: ['Western Avenue', 'Palm Avenue', 'Twelfth Avenue', 'Harbor Avenue', 'Cedar Avenue', 'Grove Avenue', 'Banyan Avenue', 'Mango Avenue', 'Orange Avenue', 'Pine Avenue'], h: ['Ives Road', 'Heron Road', 'Thirty-Sixth Street', 'Flamingo Road', 'Coral Way', 'Bird Road', 'Sunset Drive', 'Quail Road', 'Pelican Street', 'Orchid Road', 'Hibiscus Street', 'Lime Street', 'Ibis Road', 'Egret Street'] };
    let nv = 0, nh = 0;
    for (const s0 of live) {
      if (used.has(s0)) continue;
      used.add(s0);
      let pts = s0.pts.slice();
      // forwards from b, backwards from a
      for (let s = s0, at = s0.b; ; ) {
        const n = next(s, at);
        if (!n || (n.a === at ? n.b : n.a) === s0.a) break;
        used.add(n);
        pts = [...pts, ...along(n, at).slice(1)];
        at = n.a === at ? n.b : n.a;
        s = n;
      }
      for (let s = s0, at = s0.a; ; ) {
        const n = next(s, at);
        if (!n || (n.a === at ? n.b : n.a) === s0.b) break;
        used.add(n);
        const far = n.a === at ? n.b : n.a;
        pts = [...along(n, far).slice(0, -1), ...pts];
        at = far;
        s = n;
      }
      // run 3 m on past both ends, so each end crosses the road it meets
      const e0 = norm(sub(pts[0], pts[1])), e1 = norm(sub(pts[pts.length - 1], pts[pts.length - 2]));
      pts = [add(pts[0], mul(e0, 3)), ...pts, add(pts[pts.length - 1], mul(e1, 3))];
      const L = new Polyline(pts).length;
      const o = s0.o;
      const name = o === 'v' ? names.v[nv++ % names.v.length] : names.h[nh++ % names.h.length];
      frame.push(draw(pts, o === 'v' && L > 1000 ? A.avenue : L > 1200 ? A.wide : A.border, name));
    }
  }
  if (DEBUG) for (const f of frame) log("frame", f[0].map(Math.round), f[f.length - 1].map(Math.round), Math.round(new Polyline(f).length));
  const lineDist = (L: Vec[], p: Vec) => Math.min(...L.slice(1).map((q, i) => segDist(p, L[i], q)));
  /** Ends a line on whichever of the given roads it meets nearest its end. */
  const teeAny = (pts: Vec[], targets: Vec[][], at: 'start' | 'end'): { pts: Vec[]; target: Vec[] } => {
    let best: { pts: Vec[]; target: Vec[]; d: number } | null = null;
    const o = at === 'end' ? pts[pts.length - 1] : pts[0];
    for (const T of targets) {
      try {
        const r = tee(pts, T, at);
        const d = dist(at === 'end' ? r[r.length - 1] : r[0], o);
        if (!best || d < best.d) best = { pts: r, target: T, d };
      } catch {
        // (this one is not in the way)
      }
    }
    if (!best) throw new Error(`teeAny: no road near ${o}`);
    return best;
  };
  riverDrives.forEach((pts, k) => draw(teeAny(pts, frame, 'end').pts, A.border, k === 0 ? 'North River Drive' : 'South River Drive', 0));
  // the old trail in from the west, winding across the wetland to the edge of town
  // (it ends on the first main road it meets east of the stadium, however far that is)
  const trailEnd = (() => {
    const base: Vec[] = [[WORLD.x0 - 5, 3200], [-2600, 3050], [-1700, 3330], [-800, 3080], [0, 3320], [600, 3200], [1200, 3290]];
    for (const more of [[], [[1750, 3250]], [[1750, 3250], [2250, 3230]]] as Vec[][]) {
      try {
        return teeAny(path([...base, ...more]), frame, 'end').pts;
      } catch {
        // (on to the next)
      }
    }
    throw new Error('Tamiami Trail meets no main road');
  })();
  const trail = draw(trailEnd, A.wide, 'Tamiami Trail');
  // where the expressways meet the interstate they come down to the ground: a boulevard under the
  // interstate with a diamond interchange (no roundabouts, no flyovers)
  const dB = teeAny(path(DOLPHIN_BLVD), frame, 'start');
  const dolphinBlvd = draw(tee(dB.pts, bay, 'end'), A.avenue, 'Dolphin Boulevard');
  draw(teeAny(tee(path(AIRPORT_BLVD), dixie, 'start'), [...frame, trail], 'end').pts, A.avenue, 'Airport Boulevard');
  drawn[drawn.length - 1].hub = true;
  drawn[drawn.length - 2].hub = true;
  // roads round the big sites, opening onto the trail
  draw(siteLoop(areas.airport, trail, 30), A.border, 'Airport Road', 0);
  draw(siteLoop(areas.stadium, frame.filter((f) => f !== trail).sort((p, q) => lineDist(p, [1640, 2950]) - lineDist(q, [1640, 2950]))[0], 25), A.border, 'Stadium Drive', 0);

  // --- highways and their corridors ------------------------------------------------------------------
  const RBS: Vec[] = [];
  const dJ = crossings(dolphinBlvd, dB.target)[0].p, dK = crossings(dolphinBlvd, bay)[0].p;
  const hwDefs: Omit<Piece, 'stations'>[] = [
    { name: 'Interstate 1', pts: I1, ends: ['closed', 'closed'] },
    { name: 'Dolphin Expressway', pts: sm([[WORLD.x0 + 60, 2250], [-2000, 2200], [-500, 2230], [700, 2200], [1300, 2150], [1750, 2215], dJ]), ends: ['closed', 'ground'] },
    { name: 'Dolphin Expressway', pts: endOn(sm([dK, [3500, 2230], [4200, 2280], [4900, 2300]]), loop), ends: ['ground', 'ground'] },
  ];
  // diamond interchanges where a big road crosses on land, away from the ends and each other
  const pieces: Piece[] = hwDefs.map((h) => {
    const HL = new Polyline(h.pts);
    const L = HL.length;
    const xs: { s: number; at: Vec }[] = [];
    for (const d of drawn) {
      if (d.attr.rank < 3) continue;
      for (const x of crossings(h.pts, d.pts)) if (landSet.contains(x.p)) xs.push({ s: x.s, at: x.p });
    }
    xs.sort((a, b) => a.s - b.s);
    const hubs = drawn.filter((d) => d.hub).flatMap((d) => crossings(h.pts, d.pts).map((x) => x.s));
    xs.sort((a, b) => +!hubs.some((s) => Math.abs(s - a.s) < 1) - +!hubs.some((s) => Math.abs(s - b.s) < 1) || a.s - b.s);
    const stations: { s: number; at: Vec }[] = [];
    for (const x of xs) {
      if (x.s < 450 || x.s > L - 450) continue;
      if (!landSet.contains(HL.at(x.s - DIAMOND).p) || !landSet.contains(HL.at(x.s + DIAMOND).p)) continue;
      if (stations.some((st) => Math.abs(st.s - x.s) < 800)) continue;
      stations.push(x);
    }
    stations.sort((a, b) => a.s - b.s);
    return { ...h, stations };
  });
  const hwLines = pieces.map((p) => p.pts);
  // Service roads run either side of each highway (one continuous strip per highway, through its
  // interchanges), swinging wide round the ramps at the diamonds. They stop at the last road before
  // the water; from there to the shore the corridor edge is plain.
  const frontage: Vec[][] = [];
  const corridorLines: Vec[][] = [];
  const slice = (P: Polyline, a: number, b: number): Vec[] => [P.at(a).p, ...P.pts.filter((_, i) => P.cum[i] > a + 0.01 && P.cum[i] < b - 0.01), P.at(b).p];
  const groups: Piece[][] = [];
  for (const p of pieces) {
    const last = groups[groups.length - 1];
    if (last && last[0].name === p.name && dist(last[last.length - 1].pts[last[last.length - 1].pts.length - 1], p.pts[0]) < 1) last.push(p);
    else groups.push([p]);
  }
  for (const ps of groups) {
    const name = ps[0].name;
    const pts = ps.flatMap((p, i) => (i ? p.pts.slice(1) : p.pts));
    const L = new Polyline(pts);
    const sts: number[] = [];
    let off = 0;
    for (const p of ps) {
      for (const st of p.stations) sts.push(off + st.s);
      off += new Polyline(p.pts).length;
    }
    // (a highway that comes down onto a road ends there: its strip does not run on past it)
    const g0 = ps[0].ends[0] === 'ground', g1 = ps[ps.length - 1].ends[1] === 'ground';
    const ext = new Polyline([...(g0 ? [] : [add(pts[0], mul(L.at(0).t, -70))]), ...pts, ...(g1 ? [] : [add(pts[pts.length - 1], mul(L.at(L.length).t, 70))])]);
    const e0 = g0 ? 0 : 70;
    for (const side of [1, -1]) {
      const line: Vec[] = [];
      for (let s = 0; ; s = Math.min(s + 15, ext.length)) {
        const wide = Math.max(0, ...sts.map((st) => smooth01((DIAMOND - Math.abs(s - e0 - st)) / 150)));
        const { p, t } = ext.at(s);
        line.push(add(p, mul(right(t), side * (CORR + wide * 75))));
        if (s >= ext.length) break;
      }
      for (const piece of clipDrawn({ pts: line, attr: A.border, name, bridge: 70 }, land)) {
        const P = new Polyline(piece);
        // (not out in the wetland: there the highway has no service roads)
        const town = (p: Vec) => (districtAt(p)?.zone ?? 'rural') !== 'rural';
        const xs = drawn.flatMap((d) => crossings(piece, d.pts)).filter((x) => town(x.p)).map((x) => x.s).sort((a, b) => a - b);
        const s0 = xs.length ? xs[0] - 3 : NaN;
        const s1 = xs.length ? xs[xs.length - 1] + 3 : NaN;
        if (!(s1 - s0 > 60)) {
          corridorLines.push(piece);
          continue;
        }
        frontage.push(slice(P, s0, s1));
        if (s0 > 0) corridorLines.push(slice(P, 0, s0 + 3));
        if (s1 < P.length) corridorLines.push(slice(P, s1 - 3, P.length));
      }
    }
  }
  // pads around interchanges keep streets clear of the ramps
  const pads: Vec[][] = [];
  for (const p of pieces) {
    const L = new Polyline(p.pts);
    for (const st of p.stations) pads.push(L.strip(-112, 112, st.s - DIAMOND - 30, st.s + DIAMOND + 30, 20));
  }
  // and the ground ends of the ramps where a highway comes down onto a road
  for (const p of pieces) {
    const L = new Polyline(p.pts);
    if (p.ends[0] === 'ground') pads.push(L.strip(-70, 70, 0, END_RAMP + 40, 20));
    if (p.ends[1] === 'ground') pads.push(L.strip(-70, 70, L.length - END_RAMP - 40, L.length, 20));
  }
  for (const c of RBS) {
    const ring: Vec[] = [];
    for (let k = 0; k < 24; k++) ring.push([c[0] + Math.cos((k / 24) * Math.PI * 2) * 110, c[1] + Math.sin((k / 24) * Math.PI * 2) * 110]);
    pads.push(ring);
  }

  // --- lakes clear of the main roads -----------------------------------------------------------------
  const mainLines = [...drawn.map((d) => d.pts), ...corridorLines];
  const lakes = g.lakes.filter((lk) => !lk.some((p, i) => i % 3 === 0 && mainLines.some((l) => l.some((q, k) => k % 2 === 0 && dist(p, q) < 45))));

  // --- 2. cut the land ----------------------------------------------------------------------------------
  const lines: Line[] = [];
  const J = new Junctions();
  const roadTag = (id: number): EdgeTag => ({ k: 'road', road: id });
  const sides: [0 | 1, number][] = [[0, WORLD.x0], [1, WORLD.y0], [0, WORLD.x1], [1, WORLD.y1]];
  const isEdge = (a: Vec, b: Vec) => sides.some(([i, v]) => Math.abs(a[i] - v) < 0.01 && Math.abs(b[i] - v) < 0.01);
  let blocks: Block[] = [g.mainland, ...g.islands.map((i) => i.poly)].map((pts) => ({
    pts,
    tags: pts.map((p, i) => (isEdge(p, pts[(i + 1) % pts.length]) ? { k: 'edge' } : { k: 'shore' }) as EdgeTag),
  }));
  log('drawn', drawn.length);
  const onRoadCut = (b: Block, at: RingPoint, dir: Vec) => {
    if (b.tags[at.edge].k !== 'road') return;
    const e = edgeDir(b, at.edge);
    J.add(at.p, [e, mul(e, -1), dir, mul(dir, -1)]);
  };
  for (const d of drawn) {
    log('cut', d.name, blocks.length);
    for (const piece of clipDrawn(d, land)) {
      const line: Line = { id: lines.length, pts: piece, attr: d.attr, name: d.name };
      lines.push(line);
      blocks = cutAll(blocks, piece, roadTag(line.id), onRoadCut);
    }
  }
  // again, for the ends of roads that meet a road drawn after them (the main-road frame ends its
  // roads on each other in no particular order): each line only cuts where it has not cut yet
  // (repeated: a road's end may only become a block edge in an earlier round)
  for (let round = 0, n = -1; round < 6 && n !== blocks.length; round++) {
    n = blocks.length;
    for (const line of lines.slice()) blocks = cutAll(blocks, line.pts, roadTag(line.id), onRoadCut);
  }
  for (const f of frontage) {
    const line: Line = { id: lines.length, pts: f, attr: A.border, name: 'Service Road' };
    lines.push(line);
    blocks = cutAll(blocks, f, roadTag(line.id), (b, at, dir) => {
      if (b.tags[at.edge].k !== 'road') return;
      const e = edgeDir(b, at.edge);
      J.add(at.p, [e, mul(e, -1), dir, mul(dir, -1)]);
    });
  }
  corridorLines.forEach((c, i) => (blocks = cutAll(blocks, c, { k: 'corridor', line: i })));
  // lot lines on the barrier island: where the promenade starts, and across the bay side at the tip
  {
    const xAt = (pts: Vec[], y: number) => pts.reduce((a, b) => (Math.abs(b[1] - y) < Math.abs(a[1] - y) ? b : a))[0];
    const yy = OCEAN_DRIVE.y0 - 10, xe = xAt(bi.eastS, yy);
    const extra: Vec[][] = [[[xe - 300, yy], [xe + 40, yy]], [[5110, 4100], [4780, 4280]]];
    extra.forEach((l, i) => (blocks = cutAll(blocks, l, { k: 'corridor', line: 5000 + i })));
  }
  // the beaches' inner edges: the sand is its own block, and lanes may run down to it like a shore
  g.beachLines.forEach((l, i) => (blocks = cutAll(blocks, l, { k: 'corridor', line: 10000 + i })));
  for (const b of blocks) b.tags = b.tags.map((tg) => (tg.k === 'corridor' && tg.line >= 10000 ? { k: 'shore' } : tg));
  log('main blocks', blocks.length);
  if (DEBUG)
    for (const d of drawn) {
      const P = new Polyline(d.pts);
      let bad = 0, first: Vec | null = null;
      for (let s = 5; s < P.length; s += 25) {
        const p = P.at(s).p;
        if (!inBox(p) || !landSet.contains(p)) continue;
        if (blocks.some((b) => inside(b, p) && ringDist(b, p) > 1)) (bad++, (first ??= p));
      }
      if (bad) log('NOT CUT', d.name, bad, first?.map(Math.round));
    }

  // what is never cut into streets
  const padSet = new PolySet(pads);
  const nearHighway = (p: Vec) => padSet.contains(p) || hwLines.some((l) => l.some((q, i) => i > 0 && segDist(p, l[i - 1], q) < CORR - 1));
  const reservedAreas: [string, PolySet][] = [
    ['airport', new PolySet([areas.airport])],
    ['stadium', new PolySet([areas.stadium])],
    ['golf', new PolySet(areas.golf)],
    ['park', new PolySet(areas.parks)],
    ['beach', new PolySet(g.beaches)],
    ['port', new PolySet(g.islands.filter((i) => i.name === 'port').map((i) => i.poly))],
  ];
  reservedAreas.push(['park', new PolySet([g.promenade, g.tipPark])]);
  const noStreets = new PolySet([g.promenade, g.tipPark, areas.airport, areas.stadium, ...areas.golf, ...areas.parks, ...g.beaches, ...lakes, ...pads, ...g.islands.filter((i) => i.name === 'port').map((i) => i.poly)]);
  // a block is reserved when most of it lies in the area (its centroid may fall outside a bent block)
  const samples = (b: Block): Vec[] => {
    const bb = bbox(b.pts);
    const out: Vec[] = [];
    for (let i = 0; i < 7; i++)
      for (let j = 0; j < 7; j++) {
        const p: Vec = [bb.x0 + ((bb.x1 - bb.x0) * (i + 0.5)) / 7, bb.y0 + ((bb.y1 - bb.y0) * (j + 0.5)) / 7];
        if (inside(b, p)) out.push(p);
      }
    return out.length ? out : [centroid(b.pts)];
  };
  for (const b of blocks) {
    const c = centroid(b.pts);
    if (nearHighway(c)) b.reserved = 'corridor';
    else {
      const S = samples(b);
      for (const [name, set] of reservedAreas) if (S.filter((p) => set.contains(p)).length > S.length / 2) b.reserved = name;
    }
  }

  // --- streets: cut each block down to its district's size ------------------------------------------
  const corners = (b: Block) => b.pts.filter((_, i) => !sameTag(b.tags[(i - 1 + b.tags.length) % b.tags.length], b.tags[i]));
  /** Moves a cut end onto a T junction across the road, if one is close and lined up. */
  const snap = (b: Block, E: RingPoint, into: Vec): RingPoint & { j?: number } => {
    for (const j of J.near(E.p, 20)) {
      const s = J.stem(j);
      if (!s || dot(into, s) > -0.9) continue;
      const q = J.pts[j];
      for (let i = 0; i < b.pts.length; i++) {
        if (b.tags[i].k !== 'road') continue;
        const a = b.pts[i], c = b.pts[(i + 1) % b.pts.length];
        if (segDist(q, a, c) > 0.05) continue;
        const ab = sub(c, a);
        return { edge: i, t: Math.max(0, Math.min(0.999999, dot(sub(q, a), ab) / dot(ab, ab))), p: q, j };
      }
    }
    return E;
  };
  /** Positions (along `along`) of T junctions across the road whose stem lines up with a cut. */
  const aligned = (b: Block, dirc: Vec, along: Vec): number[] => {
    const bb = bbox(b.pts);
    const c: Vec = [(bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2];
    const r = Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0) / 2 + 1;
    const out: number[] = [];
    for (const j of J.near(c, r)) {
      const s = J.stem(j);
      if (!s || Math.abs(dot(s, dirc)) < 0.9) continue;
      const q = J.pts[j];
      if (ringDist(b, q) > 0.05 || inside(b, add(q, mul(s, 4)))) continue;
      out.push(dot(q, along));
    }
    return out;
  };

  interface Cut {
    A: RingPoint & { j?: number };
    B: RingPoint & { j?: number };
    inner: Vec[];
  }
  /** Checks a candidate cut from A to B; returns the cut (maybe curved) or null. */
  const why: Record<string, number> = {};
  const no = (r: string) => ((why[r] = (why[r] ?? 0) + 1), null);
  const check = (b: Block, A0: RingPoint, B0: RingPoint, d: District, gap: number, bend: boolean, minSin = MIN_SIN): Cut | null => {
    const ka = b.tags[A0.edge].k, kb = b.tags[B0.edge].k;
    // a street may stop at the water or at the highway (a dead end), as long as its other end is a road
    const end = (k: string) => k === 'road' || k === 'edge' || k === 'shore' || k === 'corridor';
    if (!end(ka) || !end(kb) || (ka !== 'road' && kb !== 'road')) return no('not-road');
    let dirc = norm(sub(B0.p, A0.p));
    const A = snap(b, A0, dirc), B = snap(b, B0, mul(dirc, -1));
    if (A.j !== undefined || B.j !== undefined) {
      dirc = norm(sub(B.p, A.p));
      if (segCrossesRing(b, A.p, B.p, new Set([A.edge, B.edge])) || !inside(b, mul(add(A.p, B.p), 0.5))) return no('snap-outside');
    }
    const len = dist(A.p, B.p);
    if (len < 40) return no('short');
    for (const E of [A, B]) {
      if (Math.abs(cross(dirc, edgeDir(b, E.edge))) < minSin) return no('angle');
      // junctions keep further apart along the big avenues (their mouths are wide)
      const tg = b.tags[E.edge];
      const g2 = tg.k === 'road' && (lines[tg.road]?.attr.rank ?? 0) >= 4 ? Math.max(gap, 48) : gap;
      for (const j of J.near(E.p, g2)) if (j !== E.j) return no('gap');
      if (E.j === undefined && corners(b).some((q) => dist(q, E.p) < gap)) return no('corner');
    }
    for (let s = 4; s < len - 4; s += 8) if (noStreets.contains(add(A.p, mul(dirc, s)))) return no('reserved');
    let inner: Vec[] = [];
    if (bend && d.bend > 0 && len > 90 && rand() < 0.75) {
      const ctl = add(mul(add(A.p, B.p), 0.5), mul(right(dirc), (rand() * 2 - 1) * d.bend * len * 2));
      const pts = quadBezier(A.p, ctl, B.p, Math.max(6, Math.ceil(len / 14))).slice(1, -1);
      const ok =
        pts.every((p) => inside(b, p) && !noStreets.contains(p) && (Math.min(dist(p, A.p), dist(p, B.p)) < 25 || ringDist(b, p) > 15)) &&
        Math.abs(cross(norm(sub(pts[0], A.p)), edgeDir(b, A.edge))) >= MIN_SIN * 0.95 &&
        Math.abs(cross(norm(sub(B.p, pts[pts.length - 1])), edgeDir(b, B.edge))) >= MIN_SIN * 0.95;
      if (ok) inner = pts;
    }
    return { A, B, inner };
  };
  /** Applies a cut: a new street line, junctions at both ends, two new blocks. */
  const apply = (b: Block, c: Cut, attr: LineAttr): [Block, Block] => {
    const id = lines.length;
    const pts = [c.A.p, ...c.inner, c.B.p];
    let road = pts;
    if (b.tags[c.A.edge].k === 'shore' || b.tags[c.B.edge].k === 'shore') {
      const P = new Polyline(b.tags[c.A.edge].k === 'shore' ? pts.slice().reverse() : pts);
      road = slice(P, 0, P.length - 14);
    }
    lines.push({ id, pts: road, attr });
    const dA = norm(sub(pts[1], pts[0])), dB = norm(sub(pts[pts.length - 2], pts[pts.length - 1]));
    for (const [E, dir] of [[c.A, dA], [c.B, dB]] as const) {
      if (b.tags[E.edge].k !== 'road') continue;
      if (E.j !== undefined) J.arm(E.j, dir);
      else {
        const e = edgeDir(b, E.edge);
        J.add(E.p, [e, mul(e, -1), dir]);
      }
    }
    return cut(b, c.A, c.B, c.inner, roadTag(id));
  };
  /** A street along a grid line from A0 to B0 (through the line's own points): checked like any cut. */
  const checkLine = (b: Block, A0: RingPoint, B0: RingPoint, inner0: Vec[], d: District): Cut | null => {
    const ka = b.tags[A0.edge].k, kb = b.tags[B0.edge].k;
    const end = (k: string) => k === 'road' || k === 'edge' || (d.deadEnds && k === 'shore');
    if (!end(ka) || !end(kb) || (ka !== 'road' && kb !== 'road')) return no('not-road');
    let inner = inner0.filter((p) => dist(p, A0.p) > 3 && dist(p, B0.p) > 3);
    const A = snap(b, A0, norm(sub(inner[0] ?? B0.p, A0.p)));
    const B = snap(b, B0, norm(sub(inner[inner.length - 1] ?? A0.p, B0.p)));
    if (A.j !== undefined) inner = inner.filter((p) => dist(p, A.p) > 18);
    if (B.j !== undefined) inner = inner.filter((p) => dist(p, B.p) > 18);
    const pts = [A.p, ...inner, B.p];
    if (A.j !== undefined || B.j !== undefined) {
      if (inner.some((p) => !inside(b, p))) return no('snap-outside');
      for (let i = 1; i < pts.length; i++) if (segCrossesRing(b, pts[i - 1], pts[i], new Set([A.edge, B.edge]))) return no('snap-outside');
    }
    const P = new Polyline(pts);
    const len = P.length;
    if (len < 40) return no('short');
    const dA = norm(sub(P.at(Math.min(15, len / 2)).p, A.p)), dB = norm(sub(P.at(Math.max(len - 15, len / 2)).p, B.p));
    for (const [E, dir] of [[A, dA], [B, dB]] as const) {
      if (Math.abs(cross(dir, edgeDir(b, E.edge))) < MIN_SIN) return no('angle');
      const tg = b.tags[E.edge];
      const g2 = tg.k === 'road' && (lines[tg.road]?.attr.rank ?? 0) >= 4 ? 48 : GAP;
      for (const j of J.near(E.p, g2)) if (j !== E.j) return no('gap');
      if (E.j === undefined && corners(b).some((q) => dist(q, E.p) < GAP)) return no('corner');
    }
    for (let s = 4; s < len - 4; s += 8) if (noStreets.contains(P.at(s).p)) return no('reserved');
    return { A, B, inner };
  };
  /** Mean width of a block (2 x area / perimeter). */
  const meanWidth = (h: Block) => {
    let per = 0;
    for (let k = 0; k < h.pts.length; k++) per += dist(h.pts[k], h.pts[(k + 1) % h.pts.length]);
    return (2 * blockArea(h)) / per;
  };
  /**
   * One cut along the district's street grid: the grid's lines are shared by every block, so a
   * street carries straight on across the main road into the next block. Null when the block holds
   * no more of the district's lines (or none can be cut cleanly).
   */
  const latticeSplit = (b: Block, d: District, any = false): [Block, Block] | null => {
    const g = d.grid!;
    const [ax, ay] = gridAxes(g);
    const rel = b.pts.map((p) => sub(unbend(g, p), g.origin));
    const attr = d.organic ? A.border : d.zone === 'farm' ? A.rural : d.lanes ? A.lane : A.street;
    const minArea = 0.3 * d.long * d.short;
    const fams = ([0, 1] as const)
      .map((f) => {
        const nrm = f === 0 ? ax : ay, dir = f === 0 ? ay : ax;
        const S = any ? 1 : f === 0 ? d.sx! : d.sy!, B = f === 0 ? g.bx : g.by;
        const us = rel.map((p) => dot(p, nrm)), ts = rel.map((p) => dot(p, dir));
        const lo = Math.min(...us), hi = Math.max(...us);
        return { f, S, B, lo, hi, t0: Math.min(...ts) - 40, t1: Math.max(...ts) + 40, ratio: (hi - lo) / (S * B) };
      })
      .sort((p, q) => q.ratio - p.ratio);
    for (const F of fams) {
      if (F.ratio < 1.3) continue;
      const mid = (F.lo + F.hi) / 2, edge = 0.3 * F.S * F.B;
      const ks: number[] = [];
      // a street now and then jogs a step sideways at a crossing, so lines do not run on for ever
      const tm = (F.t0 + F.t1) / 2;
      for (let k0 = Math.ceil(F.lo / F.B) - 2; k0 <= Math.floor(F.hi / F.B) + 2; k0++) {
        if (((k0 % F.S) + F.S) % F.S) continue;
        const h = hash2(k0, Math.round(tm / 140), g.id * 13 + F.f * 5 + 3);
        const k = k0 + (F.S > 1 ? (h < 0.3 ? -1 : h > 0.7 ? 1 : 0) : 0);
        const pos = latticePos(g, F.f, k);
        if (pos - F.lo > edge && F.hi - pos > edge) ks.push(k);
      }
      ks.sort((x, y) => Math.abs(latticePos(g, F.f, x) - mid) - Math.abs(latticePos(g, F.f, y) - mid));
      for (const k of ks.slice(0, 6)) {
        const line = latticeLine(g, F.f, k, F.t0, F.t1);
        const xs = lineCrossings(b, line);
        const pairs: { A0: RingPoint; B0: RingPoint; inner: Vec[]; len: number }[] = [];
        for (let i = 0; i + 1 < xs.length; i++) {
          const A0 = xs[i], B0 = xs[i + 1];
          if (B0.s - A0.s < 1) continue;
          const inner = line.slice(A0.seg + 1, B0.seg + 1);
          const path = new Polyline([A0.p, ...inner, B0.p]);
          if (!inside(b, path.at(path.length / 2).p)) continue;
          pairs.push({ A0, B0, inner, len: path.length });
        }
        pairs.sort((p, q) => q.len - p.len);
        for (const P of pairs) {
          const c = checkLine(b, P.A0, P.B0, P.inner, d);
          if (!c) continue;
          const test = cut(b, c.A, c.B, c.inner, { k: 'road', road: -1 });
          if (test.some((h) => blockArea(h) < minArea || meanWidth(h) < Math.max(30, d.short * 0.4))) {
            no('halves');
            continue;
          }
          return apply(b, c, attr);
        }
      }
    }
    return null;
  };
  /** One cut across the block, or null when it is small enough (or cannot be cut cleanly). */
  const split = (b: Block, d: District): [Block, Block] | null => {
    if (d.organic) {
      // (the main-road frame is its collector roads: inside, the block's own curving streets)
    } else if (d.grid) {
      const r = latticeSplit(b, d);
      // leftover odd pieces too big for the grid alone get a cut of their own
      if (r) return r;
      // no line of its own fits (they jog or meet a road badly): any line of the grid will do
      const r2 = blockArea(b) > 1.4 * d.long * d.short ? latticeSplit(b, d, true) : null;
      if (r2 || blockArea(b) < 1.8 * d.long * d.short) return r2;
    }
    const th = d.angle !== undefined ? d.angle + angleDrift(centroid(b.pts)) : obbAngle(b.pts);
    const ax: Vec = [Math.cos(th), Math.sin(th)], ay: Vec = [-Math.sin(th), Math.cos(th)];
    const [u0, u1] = extent(b.pts, ax), [v0, v1] = extent(b.pts, ay);
    const longU = u1 - u0 >= v1 - v0;
    const Llong = Math.max(u1 - u0, v1 - v0), Lshort = Math.min(u1 - u0, v1 - v0);
    let along: Vec, lo: number, Lal: number, target: number;
    if (Llong > d.long * 1.3) {
      along = longU ? ax : ay;
      target = d.long;
    } else if (Lshort > d.short * 1.45) {
      along = longU ? ay : ax;
      target = d.short;
    } else return null;
    if (along === ax) (lo = u0), (Lal = u1 - u0);
    else (lo = v0), (Lal = v1 - v0);
    const dirc = right(along);
    const n = Math.max(2, Math.round(Lal / target));
    const strip = Lal / n;
    const ks = Array.from({ length: n - 1 }, (_, i) => i + 1).sort((a, b) => Math.abs(a - n / 2) - Math.abs(b - n / 2) || rand() - 0.5);
    const al = rand() < d.align ? aligned(b, dirc, along) : [];
    const mid = dot(centroid(b.pts), dirc);
    const attr = d.zone === 'farm' ? A.rural : d.lanes ? A.lane : A.street;
    const minArea = 0.3 * d.long * d.short;
    for (const k of ks.slice(0, 3)) {
      const base = lo + k * strip;
      const tries: number[] = [];
      const near = al.filter((x) => Math.abs(x - base) < strip * 0.45).sort((x, y) => Math.abs(x - base) - Math.abs(y - base));
      if (near.length) tries.push(near[0]);
      tries.push(base + (rand() * 2 - 1) * d.jitter * strip, base, base + strip * 0.22, base - strip * 0.22);
      for (const pos of tries) {
        const P = add(mul(along, pos), mul(dirc, mid));
        const hits = rayCrossings(b, P, dirc);
        let best: [RingPoint, RingPoint] | null = null, bestLen = 0;
        for (let i = 0; i + 1 < hits.length; i++) {
          const h0 = hits[i], h1 = hits[i + 1];
          const L = h1.u - h0.u;
          if (L > bestLen && inside(b, mul(add(h0.p, h1.p), 0.5))) (best = [h0, h1]), (bestLen = L);
        }
        if (!best) {
          no('no-chord');
          continue;
        }
        let c = check(b, best[0], best[1], d, GAP, true);
        if (!c) {
          // meets a slanting road badly: try square to that road instead
          for (const h of best) {
            if (Math.abs(cross(dirc, edgeDir(b, h.edge))) >= MIN_SIN) continue;
            const alt = right(edgeDir(b, h.edge));
            if (Math.abs(dot(alt, dirc)) < Math.cos((55 * Math.PI) / 180)) continue;
            const hs = rayCrossings(b, h.p, alt);
            const i0 = hs.findIndex((x) => dist(x.p, h.p) < 0.01);
            const other = i0 >= 0 ? (hs[i0 + 1] && inside(b, mul(add(h.p, hs[i0 + 1].p), 0.5)) ? hs[i0 + 1] : hs[i0 - 1]) : undefined;
            if (!other) continue;
            const pair: [RingPoint, RingPoint] = h === best[0] ? [h, other] : [other, h];
            c = check(b, pair[0], pair[1], d, GAP, true);
            if (c) break;
          }
        }
        if (!c) continue;
        // both halves must be real blocks
        const test = cut(b, c.A, c.B, c.inner, { k: 'road', road: -1 });
        if (test.some((h) => blockArea(h) < minArea || (() => {
          const [a0, a1] = extent(h.pts, along);
          return a1 - a0 < target * 0.4;
        })())) {
          no('halves');
          continue;
        }
        return apply(b, c, attr);
      }
    }
    // Odd shapes (curved roads, U-shaped blocks): a street square off one of the block's roads,
    // straight across to the road it meets. The most even split wins.
    if (blockArea(b) < 2.2 * d.long * d.short) return null;
    const R = b.pts, n2 = R.length;
    const cum: number[] = [0];
    for (let i = 0; i < n2; i++) cum.push(cum[i] + dist(R[i], R[(i + 1) % n2]));
    const per = cum[n2];
    const step = Math.max(25, d.short * 0.7);
    let bestCut: { c: Cut; score: number } | null = null;
    const total = blockArea(b);
    for (let s = rand() * step; s < per; s += step) {
      let i = 0;
      while (cum[i + 1] < s) i++;
      if (b.tags[i].k !== 'road') continue;
      const e = edgeDir(b, i);
      const p = add(R[i], mul(e, s - cum[i]));
      const E0: RingPoint = { edge: i, t: (s - cum[i]) / Math.max(1e-9, cum[i + 1] - cum[i]), p };
      for (const nrm of [right(e), mul(right(e), -1)]) {
        const q = add(p, mul(nrm, 1));
        if (!inside(b, q)) continue;
        const hs = rayCrossings(b, p, nrm).filter((h) => h.u > 0.5);
        if (!hs.length) {
          no('fb-nohit');
          continue;
        }
        no('fb-try');
        // square off one road, so only the far end can meet its road at a slant (down to 48 degrees)
        const c = check(b, E0, hs[0], d, GAP, false, Math.sin((48 * Math.PI) / 180));
        if (!c) continue;
        const halves = cut(b, c.A, c.B, c.inner, { k: 'road', road: -1 });
        const small = Math.min(...halves.map(blockArea));
        if (small < minArea) {
          no('fb-small');
          continue;
        }
        // no long thin slivers: mean width (2 * area / perimeter) of each half
        const thin = halves.some((h) => {
          let per2 = 0;
          for (let k = 0; k < h.pts.length; k++) per2 += dist(h.pts[k], h.pts[(k + 1) % h.pts.length]);
          return (2 * blockArea(h)) / per2 < Math.max(45, d.short * 0.6);
        });
        if (thin) {
          no('fb-thin');
          continue;
        }
        if (!bestCut || small / total > bestCut.score) bestCut = { c, score: small / total };
      }
    }
    return bestCut ? apply(b, bestCut.c, attr) : null;
  };

  const queue = blocks.slice();
  const done: Block[] = [];
  let iter = 0;
  while (queue.length) {
    if (++iter % 200 === 0) log('split', iter, queue.length, done.length, lines.length);
    const b = queue.pop()!;
    const d = b.reserved ? null : districtAt(centroid(b.pts));
    const halves = d ? split(b, d) : null;
    if (halves) queue.push(...halves);
    else {
      done.push(b);
      if (DEBUG && d && blockArea(b) > 2.5 * d.long * d.short) {
        const c = centroid(b.pts);
        const bb = bbox(b.pts);
        const kinds: Record<string, number> = {};
        for (const tg of b.tags) kinds[tg.k] = (kinds[tg.k] ?? 0) + 1;
        log('big block', d.zone, c.map(Math.round), Math.round(blockArea(b)), [bb.x0, bb.y0, bb.x1, bb.y1].map(Math.round).join(','), JSON.stringify(kinds), JSON.stringify(why));
      }
    }
    for (const k in why) delete why[k];
  }
  // cul-de-sacs into some of the big suburban blocks (the block stays whole round it), and into
  // any block of any district left far too big to cut (so its middle is not an empty field)
  for (const b of done) {
    const d = b.reserved ? null : districtAt(centroid(b.pts));
    if (!d) continue;
    const roll = d.culs ? rand() : 1;
    const huge = blockArea(b) > 2.2 * d.long * d.short;
    if (!huge && (!d.culs || roll > d.culs || blockArea(b) < 1.2 * d.long * d.short)) continue;
    const mine: [Vec, Vec][] = [];
    for (let pass = 0; pass < (huge ? (blockArea(b) > 5 * d.long * d.short ? 3 : 2) : 1); pass++) {
    const R = b.pts, n = R.length;
    const cum: number[] = [0];
    for (let i = 0; i < n; i++) cum.push(cum[i] + dist(R[i], R[(i + 1) % n]));
    const cs = corners(b);
    let best: { p: Vec; q: Vec; score: number; e: Vec; nrm: Vec } | null = null;
    for (let s = 10, i = 0; s < cum[n]; s += 20) {
      while (cum[i + 1] < s) i++;
      if (b.tags[i].k !== 'road') continue;
      const e = edgeDir(b, i);
      const p = add(R[i], mul(e, s - cum[i]));
      const cd = Math.min(...cs.map((q) => dist(q, p)));
      if (cd < 50 || J.near(p, GAP).length) continue;
      let nrm = right(e);
      if (!inside(b, add(p, nrm))) nrm = mul(nrm, -1);
      const hs = rayCrossings(b, p, nrm).filter((h) => h.u > 0.5);
      if (!hs.length) continue;
      const len = Math.min(hs[0].u - 45, hs[0].u * 0.65);
      if (len < 70) continue;
      const q = add(p, mul(nrm, len));
      if (ringDist(b, q) < 40) continue;
      // well clear of this block's other dead ends
      if (mine.some(([a, c]) => segDist(q, a, c) < 90 || segDist(p, a, c) < 90 || segDist(a, p, q) < 90 || segDist(c, p, q) < 90)) continue;
      let blocked = false;
      for (let k = 4; k < len && !blocked; k += 8) blocked = noStreets.contains(add(p, mul(nrm, k)));
      if (blocked) continue;
      const score = Math.min(cd, 150) + len * 0.3;
      if (!best || score > best.score) best = { p, q, score, e, nrm };
    }
    if (!best) break;
    lines.push({ id: lines.length, pts: [best.p, best.q], attr: d.lanes || d.organic ? A.lane : A.street });
    J.add(best.p, [best.e, mul(best.e, -1), best.nrm]);
    mine.push([best.p, best.q]);
    }
  }
  // service alleys through some of the denser blocks
  const final: Block[] = [];
  for (const b of done) {
    const d = b.reserved ? null : districtAt(centroid(b.pts));
    if (!d || d.alley <= 0 || rand() > d.alley || b.tags.some((tg) => tg.k !== 'road') || blockArea(b) > 3 * d.long * d.short) {
      final.push(b);
      continue;
    }
    const th = obbAngle(b.pts);
    const along: Vec = [Math.cos(th), Math.sin(th)];
    const dirc = right(along);
    const [v0, v1] = extent(b.pts, dirc), [u0, u1] = extent(b.pts, along);
    if (u1 - u0 < 100 || v1 - v0 < 60) {
      final.push(b);
      continue;
    }
    // the alley runs along the long side, through the middle
    const P = add(mul(dirc, (v0 + v1) / 2), mul(along, (u0 + u1) / 2));
    const hits = rayCrossings(b, P, along);
    const k = hits.findIndex((h, i) => i + 1 < hits.length && h.u <= 0 && hits[i + 1].u >= 0);
    const c = k >= 0 ? check(b, hits[k], hits[k + 1], d, ALLEY_GAP, false) : null;
    if (c) final.push(...apply(b, c, A.alley));
    else final.push(b);
  }

  // --- 3. the road graph ----------------------------------------------------------------------------
  log('blocks', final.length, 'lines', lines.length);
  const net = graph(lines, (p) => landSet.contains(p));
  log('graph', net.nodes.size, net.edges.length);
  const R = new Roads();
  const nodeOf = new Map<string, MapNode>();
  for (const [k, p] of net.nodes) nodeOf.set(k, R.node(p));
  for (const e of net.edges) R.road(nodeOf.get(e.a)!, nodeOf.get(e.b)!, roadOf({ ...e.attr, name: e.name }), simplify(e.pts, 0.6).slice(1, -1));
  const { closed } = addHighways(R, pieces, RBS);

  // keep only the largest connected network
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
  // the barrier island's loop: West Avenue on the bay side, Collins Avenue north of the promenade
  {
    const pos = new Map(R.nodes.map((n) => [n.id, [n.x, n.y] as Vec]));
    const near = (p: Vec, line: Vec[]) => Math.min(...line.map((q) => dist(p, q)));
    const west = [...bi.westN, ...bi.westS], east = [...bi.eastN, ...bi.eastS];
    for (const r of roads) {
      if (r.name !== 'Ocean Drive') continue;
      const m = mul(add(pos.get(r.a)!, pos.get(r.b)!), 0.5);
      if (near(m, west) < near(m, east)) r.name = 'West Avenue';
      else if (m[1] < OCEAN_DRIVE.y0 - 60) r.name = 'Collins Avenue';
    }
  }
  log('dropped', JSON.stringify([...new Set(R.roads.filter((r) => comp.get(r.a) !== best).map((r) => r.name ?? r.kind))]));
  const used = new Set(roads.flatMap((r) => [r.a, r.b]));

  // causeway fill: dry strips where the causeways cross open water (with a bridge span in the middle)
  const fills: Vec[][] = [];
  for (const d of drawn) {
    if (d.bridge !== Infinity || d.attr.rank < 2) continue;
    const L = new Polyline(d.pts);
    let s0 = -1;
    for (let s = 0; s <= L.length + 6; s += 6) {
      const wet = s <= L.length && inBox(L.at(s).p) && !landSet.contains(L.at(s).p);
      if (wet && s0 < 0) s0 = s;
      if (!wet && s0 >= 0) {
        const a = s0 + 35, b = s - 35;
        if (b - a > 80) {
          const spans: [number, number][] = b - a > 320 ? [[a, (a + b) / 2 - 40], [(a + b) / 2 + 40, b]] : [[a, b]];
          for (const [x, y] of spans) {
            if (y - x < 50) continue;
            const left = L.offset(20, x, y, 12).map((p, i) => add(p, [0, fbm(i / 4, s0, 4) * 3] as Vec));
            const rightSide = L.offset(-20, x, y, 12);
            fills.push([...left, ...rightSide.reverse()]);
          }
        }
        s0 = -1;
      }
    }
  }

  return {
    nodes: R.nodes.filter((n) => used.has(n.id)),
    roads,
    highways: hwLines,
    keepOut: [areas.airport, areas.stadium, ...areas.golf, ...areas.parks, ...pads],
    fills,
    spawnHint: [3300, 3180],
    closed,
    blocks: final.map((b) => ({ pts: b.pts, tags: b.tags, zone: b.reserved ? null : (districtAt(centroid(b.pts))?.zone ?? null), reserved: b.reserved })),
  };
}

// --- lines to graph -----------------------------------------------------------------------------------

interface GEdge {
  a: string;
  b: string;
  pts: Vec[];
  attr: LineAttr;
  name?: string;
}

/** Trims a line to the map (lines run a few metres past the edge so they cut the land). */
function toBox(pts: Vec[]): Vec[] {
  const out = pts.slice();
  const clipEnd = (P: Vec[]) => {
    while (P.length >= 2 && !inBox(P[P.length - 1]) && !inBox(P[P.length - 2])) P.pop();
    if (P.length >= 2 && !inBox(P[P.length - 1])) {
      const a = P[P.length - 2], b = P[P.length - 1];
      let t = 1;
      for (const [v, i] of [[WORLD.x0, 0], [WORLD.x1, 0], [WORLD.y0, 1], [WORLD.y1, 1]] as const) {
        const den = b[i] - a[i];
        if (Math.abs(den) < 1e-9) continue;
        const k = (v - a[i]) / den;
        if (k >= 0 && k < t) t = k;
      }
      P[P.length - 1] = add(a, mul(sub(b, a), t));
    }
  };
  clipEnd(out);
  out.reverse();
  clipEnd(out);
  return out.reverse();
}

function graph(lines: Line[], isLand: (p: Vec) => boolean): { nodes: Map<string, Vec>; edges: GEdge[] } {
  const L = lines.map((l) => ({ ...l, pts: toBox(l.pts) })).filter((l) => l.pts.length >= 2);
  // segment index
  const C = 64;
  const cells = new Map<string, [number, number][]>();
  L.forEach((l, li) => {
    for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1], b = l.pts[i];
      for (let x = Math.floor(Math.min(a[0], b[0]) / C); x <= Math.floor(Math.max(a[0], b[0]) / C); x++)
        for (let y = Math.floor(Math.min(a[1], b[1]) / C); y <= Math.floor(Math.max(a[1], b[1]) / C); y++) {
          const k = `${x},${y}`;
          (cells.get(k) ?? cells.set(k, []).get(k)!).push([li, i]);
        }
    }
  });
  const J = new Junctions();
  for (const segs of cells.values())
    for (let m = 0; m < segs.length; m++)
      for (let k = m + 1; k < segs.length; k++) {
        const [la, ia] = segs[m], [lb, ib] = segs[k];
        if (la === lb) continue;
        const a = L[la].pts[ia - 1], b = L[la].pts[ia], c = L[lb].pts[ib - 1], e = L[lb].pts[ib];
        const d = sub(b, a), f = sub(e, c);
        const den = cross(d, f);
        if (Math.abs(den) < 1e-12) continue;
        const w = sub(c, a);
        const t = cross(w, f) / den, u = cross(w, d) / den;
        if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) continue;
        J.add(add(a, mul(d, t)));
      }
  // ends lying on another line (T junctions)
  L.forEach((l, li) => {
    for (const E of [l.pts[0], l.pts[l.pts.length - 1]])
      for (const [lj, i] of cells.get(`${Math.floor(E[0] / C)},${Math.floor(E[1] / C)}`) ?? [])
        if (lj !== li && segDist(E, L[lj].pts[i - 1], L[lj].pts[i]) < 0.05) J.add(E);
  });

  // cut every line at the junctions on it
  const nodes = new Map<string, Vec>();
  const keyOf = (p: Vec) => {
    const j = J.near(p, 0.06)[0];
    const k = j !== undefined ? `j${j}` : `p${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;
    if (!nodes.has(k)) nodes.set(k, j !== undefined ? J.pts[j] : p);
    return k;
  };
  let edges: GEdge[] = [];
  for (const l of L) {
    const P = new Polyline(l.pts);
    const cuts = [0, P.length];
    for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1], b = l.pts[i];
      const r = dist(a, b) / 2 + 0.1;
      for (const j of J.near(mul(add(a, b), 0.5), r)) {
        const q = J.pts[j];
        if (segDist(q, a, b) < 0.06) cuts.push(P.cum[i - 1] + dist(a, q));
      }
    }
    cuts.sort((x, y) => x - y);
    const ss = cuts.filter((s, i) => i === 0 || s - cuts[i - 1] > 0.05);
    for (let k = 1; k < ss.length; k++) {
      const s0 = ss[k - 1], s1 = ss[k];
      const pts: Vec[] = [P.at(s0).p];
      for (let i = 0; i < l.pts.length; i++) if (P.cum[i] > s0 + 0.05 && P.cum[i] < s1 - 0.05) pts.push(l.pts[i]);
      pts.push(P.at(s1).p);
      const a = keyOf(pts[0]), b = keyOf(pts[pts.length - 1]);
      if (a === b) continue;
      pts[0] = nodes.get(a)!;
      pts[pts.length - 1] = nodes.get(b)!;
      edges.push({ a, b, pts, attr: l.attr, name: l.name });
    }
  }

  // dead ends that run into the water stop 8 m short of the shore
  const onEdge = (p: Vec) => p[0] < WORLD.x0 + 0.5 || p[1] < WORLD.y0 + 0.5 || p[0] > WORLD.x1 - 0.5 || p[1] > WORLD.y1 - 0.5;
  {
    const deg = new Map<string, number>();
    for (const e of edges) for (const k of [e.a, e.b]) deg.set(k, (deg.get(k) ?? 0) + 1);
    for (const e of edges)
      for (const end of ['a', 'b'] as const) {
        const k = e[end];
        const p = nodes.get(k)!;
        if (deg.get(k) !== 1 || onEdge(p) || isLand(p)) continue;
        const pts = end === 'b' ? e.pts : e.pts.slice().reverse();
        const P = new Polyline(pts);
        let s = P.length;
        while (s > 0 && !isLand(P.at(s).p)) s -= 2;
        s = Math.max(0, s - 8);
        const cutPts = [...pts.filter((_, i) => P.cum[i] < s - 0.01), P.at(s).p];
        const nk = keyOf(cutPts[cutPts.length - 1]);
        e.pts = end === 'b' ? cutPts : cutPts.reverse();
        e[end] = nk;
      }
  }
  // drop short dead-end stubs (the bits of a line that run past the road it ends on)
  for (let changed = true; changed; ) {
    changed = false;
    const deg = new Map<string, number>();
    for (const e of edges) for (const k of [e.a, e.b]) deg.set(k, (deg.get(k) ?? 0) + 1);
    const keep = edges.filter((e) => {
      const len = new Polyline(e.pts).length;
      const dead = [e.a, e.b].some((k) => deg.get(k) === 1 && !onEdge(nodes.get(k)!));
      return !(dead && len < 60);
    });
    if (keep.length !== edges.length) (edges = keep), (changed = true);
  }
  // join roads that just continue through a two-way node
  for (let changed = true; changed; ) {
    changed = false;
    const at = new Map<string, GEdge[]>();
    for (const e of edges) for (const k of [e.a, e.b]) (at.get(k) ?? at.set(k, []).get(k)!).push(e);
    for (const [k, es] of at) {
      if (es.length !== 2) continue;
      const [e, f] = es;
      if (e === f || e.attr !== f.attr || e.name !== f.name) continue;
      const pe = e.b === k ? e.pts : e.pts.slice().reverse();
      const pf = f.a === k ? f.pts : f.pts.slice().reverse();
      const a = e.b === k ? e.a : e.b, b = f.a === k ? f.b : f.a;
      if (a === b) continue;
      // one-way roads must keep their direction
      if (e.attr.lanesB === 0 && (e.b !== k || f.a !== k)) continue;
      edges = edges.filter((x) => x !== e && x !== f);
      edges.push({ a, b, pts: [...pe, ...pf.slice(1)], attr: e.attr, name: e.name });
      changed = true;
      break;
    }
  }
  const used = new Set(edges.flatMap((e) => [e.a, e.b]));
  for (const k of [...nodes.keys()]) if (!used.has(k)) nodes.delete(k);
  return { nodes, edges };
}
