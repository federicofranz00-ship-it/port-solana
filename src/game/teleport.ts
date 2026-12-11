import type { Game } from './Game';
import type { Vec } from '../map/types';
import { waterTest } from '../map/water';
import { bbox, pointInPoly } from '../map/geom';

/**
 * Teleport from the full map. On foot: to the spot, or just outside the nearest door when it is
 * inside a building, or the nearest dry ground when it is in the water. In a car: the car and the
 * player go to the nearest ground-level lane, facing along it.
 */
let wet: ((q: Vec) => boolean) | null = null;
let boxes: { poly: Vec[]; id: string; x0: number; y0: number; x1: number; y1: number }[] | null = null;

export function teleport(game: Game, to: Vec): void {
  const { ecs } = game;
  const data = game.map?.geo.data;
  const pe = ecs.query('player', 'transform')[0];
  if (!data || pe === undefined) return;
  wet ??= waterTest(data);
  boxes ??= data.buildings.map((b) => ({ poly: b.poly, id: b.id, ...bbox(b.poly) }));
  const inBuilding = (q: Vec) => boxes!.find((b) => q[0] >= b.x0 && q[0] <= b.x1 && q[1] >= b.y0 && q[1] <= b.y1 && pointInPoly(q, b.poly));
  const bd = game.vehicles?.boarding;
  game.interiors?.exit();

  if (bd?.driving && bd.vehicle !== null && ecs.get(bd.vehicle, 'vehicle')?.model.boat) {
    // a boat: the nearest open water with room for the hull
    const m = ecs.req(bd.vehicle, 'vehicle').model;
    const r = m.length / 2 + 3;
    const open = (q: Vec) => [0, 1, 2, 3, 4, 5, 6, 7].every((k) => wet!([q[0] + Math.cos((k * Math.PI) / 4) * r, q[1] + Math.sin((k * Math.PI) / 4) * r])) && wet!(q);
    let spot: Vec | null = open(to) ? to : null;
    for (let d = 10; !spot && d < 1500; d += 10)
      for (let k = 0; k < 24 && !spot; k++) {
        const q: Vec = [to[0] + Math.cos((k / 24) * Math.PI * 2) * d, to[1] + Math.sin((k / 24) * Math.PI * 2) * d];
        if (open(q)) spot = q;
      }
    if (!spot) {
      game.interactions.toast('No open water near there.');
      return;
    }
    const b = ecs.req(bd.vehicle, 'body');
    b.setTransform({ x: spot[0], y: spot[1] }, b.getAngle());
    b.setLinearVelocity({ x: 0, y: 0 });
    b.setAngularVelocity(0);
    const ct = ecs.req(bd.vehicle, 'transform');
    ct.x = ct.px = spot[0];
    ct.y = ct.py = spot[1];
    arrive(game, pe, spot);
    return;
  }
  if (bd?.driving && bd.vehicle !== null) {
    const hit = game.traffic?.graph.nearest(to, undefined, 600, 0);
    if (!hit) {
      game.interactions.toast('No road near there to drive to.');
      return;
    }
    const { p, t } = hit.lane.line.at(hit.s);
    const ang = Math.atan2(t[1], t[0]);
    const car = bd.vehicle;
    const b = ecs.req(car, 'body');
    b.setTransform({ x: p[0], y: p[1] }, ang);
    b.setLinearVelocity({ x: 0, y: 0 });
    b.setAngularVelocity(0);
    const ct = ecs.req(car, 'transform');
    ct.x = ct.px = p[0];
    ct.y = ct.py = p[1];
    ct.angle = ct.pangle = ang;
    game.levels.set(car, 0);
    game.levels.set(pe, 0);
    arrive(game, pe, p);
    return;
  }
  if (bd?.busy) bd.eject(false);

  let at: Vec = to;
  const b = inBuilding(to);
  if (b) {
    // out of the front door (or any door) of the building clicked
    let best: Vec | null = null;
    let d0 = Infinity;
    for (const d of game.peds?.graph.doors ?? []) {
      if (d.b.id !== b.id) continue;
      const dd = Math.hypot(d.out[0] - to[0], d.out[1] - to[1]) + (d.kind === 'front' ? 0 : 6);
      if (dd < d0) (d0 = dd), (best = d.out);
    }
    if (best) at = best;
  }
  if (wet(at) || (!b && inBuilding(at))) {
    // the nearest dry spot outside any building, in widening rings
    let found: Vec | null = null;
    for (let r = 4; r <= 800 && !found; r += 4)
      for (let k = 0, n = Math.ceil((2 * Math.PI * r) / 4); k < n; k++) {
        const q: Vec = [at[0] + Math.cos((k / n) * 2 * Math.PI) * r, at[1] + Math.sin((k / n) * 2 * Math.PI) * r];
        if (!wet(q) && !inBuilding(q)) {
          found = q;
          break;
        }
      }
    if (!found) {
      game.interactions.toast('Nowhere to stand near there.');
      return;
    }
    at = found;
  }
  const body = ecs.req(pe, 'body');
  body.setPosition({ x: at[0], y: at[1] });
  body.setLinearVelocity({ x: 0, y: 0 });
  const t = ecs.req(pe, 'transform');
  t.x = t.px = at[0];
  t.y = t.py = at[1];
  const c = ecs.get(pe, 'character');
  if (c) {
    c.level = 0;
    c.handsUp = false;
  }
  game.levels.set(pe, 0);
  arrive(game, pe, at);
}

function arrive(game: Game, _pe: number, p: Vec): void {
  game.camera.snapTo(p[0], p[1]);
  // fill the new neighbourhood with traffic straight away
  game.traffic?.prime();
  game.interactions.toast('Teleported');
}
