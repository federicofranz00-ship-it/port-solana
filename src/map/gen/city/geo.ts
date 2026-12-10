import type { Vec } from '../../types';
import { Polyline, add, catmullRom, mul, norm, pointInPoly, right, rng, sub } from '../../geom';

/**
 * Geography of the first city: a flat coastal city on a bay, loosely shaped like South Florida.
 * The mainland runs down the west side with a river through downtown; a long barrier island
 * with the ocean beach lies across the bay; smaller islands sit in the bay; swamp and farmland
 * fill the far west. Everything here is in metres, x east, y south, on an 11 x 11 km map.
 */

export const W = 11000;

// --- noise ---------------------------------------------------------------------------------------

function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in -1..1. */
export function noise(x: number, y: number, seed = 1): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed), b = hash2(x0 + 1, y0, seed), c = hash2(x0, y0 + 1, seed), d = hash2(x0 + 1, y0 + 1, seed);
  return (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy) * 2 - 1;
}

export function fbm(x: number, y: number, seed = 1, oct = 4): number {
  let s = 0, amp = 1, f = 1, norm_ = 0;
  for (let i = 0; i < oct; i++) {
    s += noise(x * f, y * f, seed + i * 17) * amp;
    norm_ += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / norm_;
}

// --- shapes ----------------------------------------------------------------------------------------

/** Smooth a control polyline and push it sideways with noise (coastlines, rivers). */
export function wobbly(ctrl: Vec[], amp: number, scale: number, seed: number, step = 20): Vec[] {
  const smooth = catmullRom(ctrl, step);
  const line = new Polyline(smooth);
  const out: Vec[] = [];
  const n = Math.max(2, Math.ceil(line.length / step));
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * line.length;
    const { p, t } = line.at(s);
    const k = i === 0 || i === n ? 0 : 1;
    const off = (fbm(p[0] / scale, p[1] / scale, seed) * amp + noise(p[0] / 60, p[1] / 60, seed + 5) * amp * 0.12) * k;
    out.push(add(p, mul(right(t), off)));
  }
  return out;
}

/** A closed blob (lake, island) around c with mean radii rx, ry. */
export function blob(c: Vec, rx: number, ry: number, seed: number, rough = 0.25, n = 48, rot = 0): Vec[] {
  const out: Vec[] = [];
  const cs = Math.cos(rot), sn = Math.sin(rot);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + fbm(Math.cos(a) * 1.3 + seed, Math.sin(a) * 1.3, seed, 3) * rough;
    const x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k;
    out.push([c[0] + x * cs - y * sn, c[1] + x * sn + y * cs]);
  }
  return out;
}

/** Strip polygon along a polyline (rivers, canals, causeway fill). */
export function stripPoly(pts: Vec[], w0: number, w1 = w0): Vec[] {
  const line = new Polyline(pts);
  const L = line.length;
  const n = Math.max(2, Math.ceil(L / 15));
  const left: Vec[] = [], rightSide: Vec[] = [];
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * L;
    const { p, t } = line.at(s);
    const w = (w0 + (w1 - w0) * (s / L)) / 2;
    left.push(add(p, mul(right(t), -w)));
    rightSide.push(add(p, mul(right(t), w)));
  }
  return [...rightSide, ...left.reverse()];
}

/** Rounded, slightly irregular polygon through corner points. */
export function roundPoly(corners: Vec[], seed: number, amp = 18): Vec[] {
  // start mid-edge so the closing seam is on a straight side
  const m = mul(add(corners[0], corners[1]), 0.5);
  const loop = catmullRom([m, ...corners.slice(1), corners[0], m], 15);
  loop.pop();
  return loop.map((p, i) => {
    const prev = loop[(i - 1 + loop.length) % loop.length], next = loop[(i + 1) % loop.length];
    const t = norm(sub(next, prev));
    return add(p, mul(right(t), fbm(p[0] / 180, p[1] / 180, seed) * amp));
  });
}

// --- the map -----------------------------------------------------------------------------------------

export interface Geography {
  mainland: Vec[];
  /** Mainland coast, north to south. */
  coast: Vec[];
  islands: { name: string; poly: Vec[] }[];
  /** River and canals (centre lines and widths). */
  rivers: { name: string; pts: Vec[]; w0: number; w1: number }[];
  lakes: Vec[][];
  beaches: Vec[][];
}

export function geography(seed: number): Geography {
  const rand = rng(seed * 31 + 7);
  // mainland coast, north to south
  const coastCtrl: Vec[] = [
    [6560, -40], [6500, 700], [6640, 1300], [6480, 2000], [6560, 2900], [6450, 3700], [6530, 4400], [6570, 4900],
    [6610, 5400], [6650, 5900], [6600, 6150], [6620, 6450], [6720, 6900], [6620, 7400], [6460, 7900], [6280, 8350],
    [6000, 8800], [5700, 9300], [5300, 9800], [4900, 10300], [4480, 10800], [4280, W + 40],
  ];
  const coast = wobbly(coastCtrl, 55, 420, seed + 1);
  const mainland: Vec[] = [[-40, -40], ...coast, [-40, W + 40]];

  const islands: Geography['islands'] = [];
  // the barrier island: west shore north to south, around the tip, east shore back north
  const west = wobbly([[8660, -40], [8700, 800], [8620, 1600], [8760, 2400], [8700, 3100], [8640, 3900], [8690, 4700], [8610, 5500], [8650, 6300], [8780, 6900], [8980, 7230]], 45, 380, seed + 2);
  const east = wobbly([[9330, 7280], [9600, 6800], [9690, 6000], [9710, 5000], [9730, 4000], [9750, 3000], [9770, 2000], [9790, 1000], [9800, -40]], 25, 600, seed + 3);
  islands.push({ name: 'beach', poly: [...west, ...catmullRom([west[west.length - 1], [9150, 7330], east[0]], 20).slice(1, -1), ...east] });
  const isle = (name: string, corners: Vec[], s: number, amp = 14) => islands.push({ name, poly: roundPoly(corners, seed + s, amp) });
  isle('northbay', [[7300, 1130], [7960, 1110], [8010, 1360], [7310, 1400]], 11);
  for (let i = 0; i < 5; i++) {
    const x = 6930 + i * 350;
    isle(`venetian${i}`, [[x - 115, 4640], [x + 115, 4630], [x + 120, 4770], [x - 110, 4780]], 20 + i, 8);
  }
  isle('star', [[7450, 5740], [8060, 5750], [8110, 5880], [7440, 5900]], 31, 10);
  isle('palm', [[7240, 6160], [7820, 6170], [7840, 6300], [7230, 6290]], 32, 10);
  isle('port', [[6990, 6560], [8330, 6540], [8470, 6790], [8320, 7060], [6990, 7050], [6930, 6800]], 33, 12);
  isle('virginia', [[7180, 7980], [7800, 7880], [7930, 8250], [7700, 8450], [7280, 8460]], 34, 30);
  isle('key', [[7720, 8690], [8480, 8520], [8900, 8880], [8820, 9900], [8350, 10650], [7860, 10520], [7620, 9600]], 35, 40);

  const rivers: Geography['rivers'] = [
    // the river through downtown, from the bay up to the airport
    { name: 'river', pts: wobbly([[6900, 6180], [6600, 6170], [6300, 6210], [6000, 6270], [5700, 6180], [5400, 6250], [5100, 6150], [4800, 6000], [4500, 5900], [4200, 5700], [3960, 5450], [3820, 5150]], 25, 250, seed + 40), w0: 75, w1: 38 },
    // canals
    { name: 'north canal', pts: wobbly([[6700, 1830], [6000, 1800], [5200, 1850], [4400, 1820], [3900, 1700]], 8, 300, seed + 41), w0: 34, w1: 26 },
    { name: 'west canal', pts: wobbly([[3900, 7380], [3100, 7400], [2400, 7380], [1600, 7420], [-50, 7400]], 6, 300, seed + 42), w0: 26, w1: 26 },
    { name: 'beach canal', pts: wobbly([[8985, 2350], [8990, 3200], [8975, 4000], [8990, 4650]], 4, 300, seed + 43), w0: 36, w1: 36 },
  ];

  const lakes: Vec[][] = [];
  // swamp in the far west: many irregular ponds
  for (let i = 0; i < 70; i++) {
    const c: Vec = [80 + rand() * 1150, 150 + rand() * 6600];
    lakes.push(blob(c, 30 + rand() * 110, 25 + rand() * 80, seed + 100 + i, 0.45, 28, rand() * 3));
  }
  // suburban lakes
  for (const [x, y, rx, ry] of [[2300, 8200, 140, 90], [3900, 10300, 120, 70], [2100, 10100, 160, 100], [2700, 6200, 110, 80], [2900, 1200, 150, 90]] as [number, number, number, number][])
    lakes.push(blob([x, y], rx, ry, seed + 300 + x, 0.3, 36, rand()));

  const beaches: Vec[][] = [];
  // the ocean beach: a sand strip along the island's east shore
  {
    const inner = east.map(([x, y]) => [x - 85 - noise(y / 300, 0, seed) * 12, y] as Vec);
    beaches.push([...east, ...inner.reverse()]);
  }
  return { mainland, coast, islands, rivers, lakes, beaches };
}

// --- districts ----------------------------------------------------------------------------------------

export type Zone =
  | 'downtown'
  | 'financial'
  | 'midtown'
  | 'uptown'
  | 'northside'
  | 'tilted'
  | 'mixed'
  | 'havana'
  | 'gables'
  | 'grove'
  | 'suburb'
  | 'westside'
  | 'industrial'
  | 'deco'
  | 'resort'
  | 'condo'
  | 'island'
  | 'villas'
  | 'rural';

export interface District {
  zone: Zone;
  poly: Vec[];
  /** Grid angle (radians), block spacing across and along (m). */
  angle: number;
  sx: number;
  sy: number;
  /** Random sideways shift of each grid line (m). */
  jitter: number;
  /** Chance a block side is missing (bigger blocks, T-junctions). */
  drop: number;
  /** Chance a block side is shifted sideways (offset junctions). */
  jog: number;
  /** Curvy streets: noise displacement amplitude (m). */
  warp: number;
  /** Chance of a dead-end street (cul-de-sac). */
  culdesac: number;
  /** Chance per block of a service alley. */
  alley: number;
  /** One-way pairs on the cross streets. */
  oneway?: boolean;
  /** Diagonal streets through the district. */
  diagonals?: number;
}

const D = (zone: Zone, poly: Vec[], o: Partial<District>): District => ({
  zone, poly, angle: 0, sx: 100, sy: 180, jitter: 4, drop: 0.06, jog: 0.04, warp: 0, culdesac: 0, alley: 0, ...o,
});
const deg = Math.PI / 180;

export const DISTRICTS: District[] = [
  D('downtown', [[5480, 5260], [6640, 5260], [6660, 6140], [5480, 6140]], { sx: 92, sy: 88, jitter: 5, drop: 0.04, jog: 0.06, alley: 0.25, oneway: true }),
  D('financial', [[5560, 6250], [6700, 6250], [6760, 7300], [6100, 7650], [5520, 7150]], { angle: -24 * deg, sx: 115, sy: 82, jitter: 6, drop: 0.08, jog: 0.04, oneway: true }),
  D('midtown', [[5240, 3480], [6600, 3480], [6640, 5260], [5240, 5260]], { sx: 105, sy: 190, jitter: 7, drop: 0.1, jog: 0.08, alley: 0.2, diagonals: 1 }),
  D('uptown', [[5240, 120], [6640, 120], [6600, 3480], [5240, 3480]], { sx: 92, sy: 205, jitter: 8, drop: 0.1, jog: 0.07, culdesac: 0.03 }),
  D('northside', [[3800, 120], [5240, 120], [5240, 3500], [3800, 3500]], { sx: 95, sy: 210, jitter: 9, drop: 0.12, jog: 0.08, culdesac: 0.04, diagonals: 1 }),
  D('tilted', [[1700, 120], [3800, 120], [3800, 3550], [1700, 3550]], { angle: 9 * deg, sx: 82, sy: 175, jitter: 6, drop: 0.08, jog: 0.06, alley: 0.1 }),
  D('mixed', [[3740, 3560], [5240, 3560], [5240, 5300], [3740, 5300]], { sx: 120, sy: 160, jitter: 10, drop: 0.16, jog: 0.1, diagonals: 1 }),
  D('havana', [[3760, 5460], [5480, 5460], [5520, 7300], [3760, 7300]], { sx: 82, sy: 150, jitter: 6, drop: 0.07, jog: 0.1, alley: 0.18 }),
  D('gables', [[2380, 7480], [4820, 7480], [4900, 9500], [2380, 9500]], { sx: 125, sy: 210, jitter: 12, drop: 0.14, jog: 0.05, warp: 55, culdesac: 0.05 }),
  D('grove', [[4820, 7650], [6250, 7650], [5850, 9550], [4600, 9750], [4700, 8600]], { angle: 32 * deg, sx: 100, sy: 140, jitter: 16, drop: 0.16, jog: 0.12, warp: 38, culdesac: 0.06 }),
  D('suburb', [[1700, 9520], [4650, 9520], [4280, 10960], [1700, 10960]], { sx: 150, sy: 300, jitter: 12, drop: 0.2, jog: 0.06, warp: 45, culdesac: 0.16 }),
  D('westside', [[1700, 5080], [3820, 5080], [3800, 7380], [1700, 7380]], { sx: 120, sy: 250, jitter: 9, drop: 0.14, jog: 0.06, warp: 18, culdesac: 0.1 }),
  D('industrial', [[1700, 3560], [2000, 3560], [2000, 5080], [1700, 5080]], { sx: 170, sy: 220, jitter: 10, drop: 0.2, jog: 0.04 }),
  D('suburb', [[2380, 7480], [1700, 7480], [1700, 9520], [2380, 9520]], { sx: 140, sy: 280, jitter: 12, drop: 0.2, warp: 40, culdesac: 0.18 }),
  D('deco', [[8640, 5650], [9700, 5650], [9620, 7150], [8760, 7150]], { sx: 75, sy: 140, jitter: 4, drop: 0.05, jog: 0.04, alley: 0.3 }),
  D('resort', [[8600, 3200], [9740, 3200], [9720, 5650], [8600, 5650]], { sx: 110, sy: 220, jitter: 6, drop: 0.12, jog: 0.05, warp: 12 }),
  D('condo', [[8600, 120], [9800, 120], [9760, 3200], [8600, 3200]], { sx: 95, sy: 190, jitter: 7, drop: 0.1, jog: 0.06 }),
  D('island', [[7280, 1100], [8020, 1100], [8020, 1420], [7280, 1420]], { sx: 75, sy: 120, jitter: 4, drop: 0.05 }),
  D('villas', [[7600, 8500], [8950, 8500], [8900, 10000], [7600, 10000]], { angle: 14 * deg, sx: 130, sy: 230, jitter: 12, drop: 0.16, warp: 35, culdesac: 0.15 }),
  D('rural', [[-40, -40], [1300, -40], [1300, W + 40], [-40, W + 40]], { sx: 900, sy: 750, jitter: 60, drop: 0.25, warp: 40 }),
];

export function districtAt(p: Vec): District | null {
  for (const d of DISTRICTS) if (pointInPoly(p, d.poly)) return d;
  return null;
}
