import type { MapNode, Road, Vec } from '../../types';
import { Polyline, add, catmullRom, dist, mul, right, sub } from '../../geom';
import { ATTR, type Roads, roadOf } from './roads';

/**
 * Elevated highways: one-way carriageways either side of a median, roundabout interchanges where
 * two meet, diamond ramps down to the avenues they cross, a closed end at the map edge or a ramp
 * down to a ground road where they stop.
 */

const HW = { kind: 'highway', lanesF: 3, lanesB: 0, laneWidth: 3.6, sidewalk: 0, speed: 110 } as const;
const RAMP = { kind: 'highway', lanesF: 1, lanesB: 0, laneWidth: 4.2, sidewalk: 0, speed: 60 } as const;
/** Centre line to carriageway centre (half the median + half the carriageway). */
export const CW = 1.5 + 1.5 * 3.6;
export const RB_R = 58;
/** Ramp length where a highway comes down to the ground at its end. */
export const END_RAMP = 380;
/** A diamond: ramps leave this far before the crossing and come back on this far after it. */
export const DIAMOND = 300;
/** How far from the highway centre the ramps meet the avenue. */
const RAMP_OUT = 75;

/** A piece ends at a roundabout interchange, on a ground road, or at a closed road (map edge). */
export type End = 'rb' | 'ground' | 'closed';

export interface Piece {
  pts: Vec[];
  ends: [End, End];
  name: string;
  /** Arc lengths of the diamond interchanges (where an avenue crosses). */
  stations: { s: number; at: Vec }[];
}

export function addHighways(R: Roads, pieces: Piece[], rbs: Vec[]): { closed: { p: Vec; t: Vec }[]; interchanges: Vec[] } {
  const rb = new Map<string, MapNode>();
  for (const c of rbs) rb.set(`${c[0]},${c[1]}`, R.node(c, { level: 1, control: 'roundabout', radius: RB_R }));
  const groundCache = () => R.roads.filter((r) => r.kind !== 'highway').map((r) => {
    const a = R.byId(r.a), b = R.byId(r.b);
    return { r, line: new Polyline(catmullRom([[a.x, a.y], ...(r.points ?? []), [b.x, b.y]], 4)) };
  });
  let ground = groundCache();
  const rankOf = (r: Road) => (r.kind === 'avenue' ? 4 : r.lanesF + r.lanesB >= 4 ? 3 : r.kind === 'alley' ? 0 : 2);
  /** A ground node at (or near) p on the nearest big enough road, splitting it if needed. */
  const groundNode = (p: Vec, maxD = 160, minRank = 2): MapNode | null => {
    let best: { r: Road; line: Polyline; s: number; d: number } | null = null;
    for (const gr of ground) {
      if (rankOf(gr.r) < minRank) continue;
      const pr = gr.line.project(p);
      if (pr.d < maxD && (!best || pr.d < best.d)) best = { r: gr.r, line: gr.line, s: pr.s, d: pr.d };
    }
    if (!best) return null;
    const { r, line, s } = best;
    const a = R.byId(r.a), b = R.byId(r.b);
    if (s < 25) return a;
    if (s > line.length - 25) return b;
    const q = line.at(s).p;
    // an existing ground junction right there (another road crossing) is used as it is
    const at = R.nodes.find((m) => !m.level && Math.hypot(m.x - q[0], m.y - q[1]) < 25 && R.roads.some((o) => o.kind !== 'highway' && (o.a === m.id || o.b === m.id)));
    if (at) return at;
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
  for (const piece of pieces) {
    const line = new Polyline(piece.pts);
    const L = line.length;
    /** A closed end: the carriageways meet, then a short two-way stub runs on to the barrier. */
    const closedEnd = (p: Vec, out: Vec) => {
      const n = R.node(p, { control: 'none' });
      const tip = add(p, mul(out, 45));
      R.road(n, R.node(tip), roadOf({ ...ATTR.wide, sidewalk: 0, name: piece.name }));
      closed.push({ p: add(p, mul(out, 40)), t: out });
      return n;
    };
    const endOf = (p: Vec, e: End, out: Vec) => (e === 'rb' ? rb.get(`${p[0]},${p[1]}`)! : e === 'closed' ? closedEnd(p, out) : (groundNode(p, 200) ?? R.node(p)));
    const startNode = endOf(piece.pts[0], piece.ends[0], mul(line.at(0).t, -1));
    const endNode = endOf(piece.pts[piece.pts.length - 1], piece.ends[1], line.at(L).t);
    const off = (s: number, side: 1 | -1): Vec => {
      const { p, t } = line.at(s);
      return add(p, mul(right(t), side * CW));
    };
    type Stop = { s: number; f?: MapNode; b?: MapNode };
    const stops: Stop[] = [];
    if (piece.ends[0] !== 'rb') stops.push({ s: END_RAMP });
    for (const st of piece.stations) stops.push({ s: st.s - DIAMOND }, { s: st.s + DIAMOND });
    if (piece.ends[1] !== 'rb') stops.push({ s: L - END_RAMP });
    stops.sort((a, b) => a.s - b.s);
    for (const st of stops) {
      st.f = R.node(off(st.s, 1), { level: 1, control: 'yield' });
      st.b = R.node(off(st.s, -1), { level: 1, control: 'yield' });
    }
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
        // pull in to the shared end nodes over the first/last stretch
        for (let s = p0.s + 60; s < p1.s - 40; s += 60) {
          const k = Math.min(1, Math.min(s, L - s) / 160);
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
    for (const st of piece.stations) {
      const s = st.s;
      const X = line.at(s);
      interchanges.push(st.at);
      const fOff = stops.find((q) => q.s === s - DIAMOND)!, fOn = stops.find((q) => q.s === s + DIAMOND)!;
      const n = right(X.t);
      for (const side of [1, -1] as const) {
        const G = groundNode(add(st.at, mul(n, side * RAMP_OUT)), 60, 3);
        if (!G) continue;
        const gp: Vec = [G.x, G.y];
        const d = X.t;
        if (side === 1) {
          R.road(fOff.f!, G, RAMP, [add(line.at(s - 190).p, mul(n, CW + 18)), sub(gp, mul(d, 55))]);
          R.road(G, fOn.f!, RAMP, [add(gp, mul(d, 55)), add(line.at(s + 190).p, mul(n, CW + 18))]);
        } else {
          R.road(fOn.b!, G, RAMP, [add(line.at(s + 190).p, mul(n, -(CW + 18))), add(gp, mul(d, 55))]);
          R.road(G, fOff.b!, RAMP, [sub(gp, mul(d, 55)), add(line.at(s - 190).p, mul(n, -(CW + 18)))]);
        }
      }
    }
  }
  void dist;
  return { closed, interchanges };
}
