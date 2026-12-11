import type { Game } from '../game/Game';
import type { Fixture } from 'planck';
import type { Vec } from '../map/types';
import { dist } from '../map/geom';
import { toWorld, type Item } from './plan';
import { spec } from './furniture';
import type { InteriorInstance } from './instance';

/** A place to sit (or lie), its facing, and the pose. */
interface Seat {
  p: Vec;
  face: number;
  lie: boolean;
  what: string;
}

/**
 * The player can sit on what people sit on indoors (sofas, armchairs, stools, benches, barber and
 * waiting chairs, the chairs round a dining table) and lie on beds: E beside a free one, and E or
 * any step to get up again.
 */
export class Seating {
  private seats: Seat[] = [];
  private key = '';
  /** Where the player sits now, and where they stood before. */
  private on: { s: Seat; from: Vec } | null = null;

  constructor(private game: Game) {}

  get seated(): boolean {
    return this.on !== null;
  }

  /** Every fixed step while seated: hold still on the seat. */
  fixed(): void {
    const on = this.on;
    if (!on) return;
    const pl = this.player();
    if (!pl) {
      this.on = null;
      return;
    }
    const { body, t, c } = pl;
    if (body.isActive()) body.setActive(false);
    body.setPosition({ x: on.s.p[0], y: on.s.p[1] });
    t.x = on.s.p[0];
    t.y = on.s.p[1];
    c.facing = on.s.face;
    c.pose = on.s.lie ? 'sleep' : 'sit';
  }

  update(): void {
    const { game } = this;
    const pl = this.player();
    if (!pl) return;
    if (this.on) {
      const mv = game.input.moveAxis();
      if (Math.hypot(mv.x, mv.y) > 0.3 || !game.interiors?.current) return this.stand();
      game.interactions.offer({ id: 'seat:up', label: this.on.s.lie ? 'Get up' : 'Stand up', button: 'interact', dist: 0, run: () => this.stand() });
      return;
    }
    const inst = game.interiors?.current;
    if (!inst || game.vehicles?.boarding.busy) return;
    const k = `${inst.b.id}:${inst.level}`;
    if (k !== this.key) (this.key = k), (this.seats = seatsOf(inst));
    const P: Vec = [pl.t.x, pl.t.y];
    let best: Seat | null = null, bd = 1.5;
    for (const s of this.seats) {
      const d = dist(P, s.p);
      if (d < bd && !this.taken(s)) (bd = d), (best = s);
    }
    if (!best) return;
    const s = best;
    game.interactions.offer({ id: `seat:${s.p[0].toFixed(1)},${s.p[1].toFixed(1)}`, label: s.lie ? 'Lie down' : `Sit down (${s.what})`, button: 'interact', dist: bd + 0.4, run: () => this.sit(s) });
  }

  private sit(s: Seat): void {
    const pl = this.player();
    if (!pl) return;
    this.on = { s, from: [pl.t.x, pl.t.y] };
    pl.body.setLinearVelocity({ x: 0, y: 0 });
    this.fixed();
  }

  /** Up and out beside the seat (on the open side), back where they came from if that is blocked. */
  stand(): void {
    const on = this.on;
    this.on = null;
    const pl = this.player();
    if (!on || !pl) return;
    const f: Vec = [Math.cos(on.s.face), Math.sin(on.s.face)];
    const k = on.s.lie ? 1.1 : 0.62;
    const tries: Vec[] = [
      [on.s.p[0] + f[0] * k, on.s.p[1] + f[1] * k],
      [on.s.p[0] - f[0] * k, on.s.p[1] - f[1] * k],
      [on.s.p[0] - f[1] * k, on.s.p[1] + f[0] * k],
      [on.s.p[0] + f[1] * k, on.s.p[1] - f[0] * k],
    ];
    const q = tries.find((p) => this.free(p)) ?? on.from;
    pl.body.setPosition({ x: q[0], y: q[1] });
    pl.body.setActive(true);
    pl.body.setLinearVelocity({ x: 0, y: 0 });
    pl.t.x = pl.t.px = q[0];
    pl.t.y = pl.t.py = q[1];
    pl.c.pose = undefined;
  }

  private player() {
    const { ecs } = this.game;
    const e = ecs.query('player')[0];
    if (e === undefined) return null;
    const body = ecs.get(e, 'body'), t = ecs.get(e, 'transform'), c = ecs.get(e, 'character');
    return body && t && c ? { e, body, t, c } : null;
  }

  /** Someone already sits there. */
  private taken(s: Seat): boolean {
    for (const pd of this.game.peds?.peds.values() ?? []) {
      const a = pd.anchor;
      if (a && (a.sit || a.lie) && dist(a.p, s.p) < 0.45) {
        const t = this.game.ecs.get(pd.e, 'transform');
        if (t && dist([t.x, t.y], s.p) < 1.2) return true;
      }
    }
    return false;
  }

  /** Room for the player to stand at p (nothing solid there). */
  private free(p: Vec): boolean {
    let hit = false;
    const r = 0.28;
    this.game.physics.world.queryAABB({ lowerBound: { x: p[0] - r, y: p[1] - r }, upperBound: { x: p[0] + r, y: p[1] + r } } as never, (f: Fixture) => {
      if (f.isSensor()) return true;
      const ud = f.getBody().getUserData() as { kind?: string } | undefined;
      if (ud?.kind === 'player' || ud?.kind === 'npc' || ud?.kind === 'door') return true;
      if (!f.getBody().isStatic()) return true;
      hit = true;
      return false;
    });
    return !hit;
  }
}

/** Where one sits on each kind of furniture (as the people living there do). */
function seatsOf(inst: InteriorInstance): Seat[] {
  const plan = inst.plan;
  const f = plan.frame;
  const out: Seat[] = [];
  for (const it of plan.items as Item[]) {
    const r = ((it.rot % 4) + 4) % 4;
    const loc = (dx: number, dy: number): Vec => {
      const [x, y] = r === 0 ? [dx, dy] : r === 1 ? [-dy, dx] : r === 2 ? [-dx, -dy] : [dy, -dx];
      return [f.u[0] * x + f.v[0] * y, f.u[1] * x + f.v[1] * y];
    };
    const c = toWorld(f, it.c);
    const s = spec(it.type);
    const front = loc(0, 1), side = loc(1, 0);
    const at = (fw: number, sd = 0): Vec => [c[0] + front[0] * fw + side[0] * sd, c[1] + front[1] * fw + side[1] * sd];
    const faceFront = Math.atan2(front[1], front[0]), faceBack = faceFront + Math.PI;
    const add = (p: Vec, face: number, what: string, lie = false) => out.push({ p, face, lie, what });
    switch (it.type) {
      case 'sofa':
        for (const sd of [-0.6, 0, 0.6]) add(at(0.08, sd), faceFront, 'sofa');
        break;
      case 'armchair':
        add(at(0.08), faceFront, 'armchair');
        break;
      case 'waiting_chairs':
        for (const sd of [-0.65, 0, 0.65]) add(at(0.05, sd), faceFront, 'chair');
        break;
      case 'mall_bench':
        for (const sd of [-0.5, 0.5]) add(at(0.05, sd), faceFront, 'bench');
        break;
      case 'bar_stool':
        add(c, faceFront, 'stool');
        break;
      case 'barber_chair':
        add(c, faceBack, 'barber chair');
        break;
      case 'dining_set':
        for (const k of [-1, 1]) {
          const p = at(0, k * (s.w / 2 - 0.12));
          add(p, Math.atan2(c[1] - p[1], c[0] - p[0]), 'chair');
        }
        break;
      case 'bed_single':
      case 'bed_double':
        add(at(-0.1), faceFront, 'bed', true);
        break;
    }
  }
  return out;
}
