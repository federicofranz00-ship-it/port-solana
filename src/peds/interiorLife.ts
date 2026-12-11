import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Vec } from '../map/types';
import { hashStr, rng } from '../map/geom';
import type { InteriorInstance } from '../interior/instance';
import { toWorld, type FloorPlan, type Item } from '../interior/plan';
import { spec } from '../interior/furniture';
import type { Pose } from '../game/rig';
import type { Anchor, Peds } from './peds';

/**
 * People inside buildings: whenever an interior is built (the player is near it, or walks to
 * another floor) it is filled with whoever would be there at this hour, placed by the furniture:
 * clerks behind counters, cooks at stoves, diners at tables, office workers at desks, residents
 * asleep in bed at night or cooking and watching TV in the evening. They are drawn only from
 * inside the building.
 */

interface Pop {
  plan: FloorPlan;
  /** The game hour it was filled for: refilled as the day goes on (not while the player is inside). */
  hour: number;
  ents: Entity[];
}

interface Spot {
  a: Anchor;
  look: string;
  what: string;
}

const CASUAL = ['hoodie', 'tourist', 'elder', 'jogger', 'suit'];
const MAX_PER = 7;
/** Busier places. */
const MAX_BY: Record<string, number> = { mall: 12, nightclub: 14, fastfood: 9, gym: 9 };
const MAX_ALL = 40;

export class InteriorLife {
  private pops = new Map<InteriorInstance, Pop>();

  constructor(
    private game: Game,
    private peds: Peds,
  ) {}

  get count(): number {
    let n = 0;
    for (const p of this.pops.values()) n += p.ents.length;
    return n;
  }

  update(): void {
    const im = this.game.interiors;
    if (!im) return;
    const live = new Set(im.instances());
    const hour = Math.floor(this.peds.clock.hour);
    for (const [inst, pop] of this.pops)
      if (!live.has(inst) || pop.plan !== inst.plan || (pop.hour !== hour && im.current !== inst)) {
        this.clear(pop);
        this.pops.delete(inst);
      }
    let total = this.count;
    for (const inst of live) {
      if (this.pops.has(inst) || total >= MAX_ALL) continue;
      const ents = inst.onRoof || inst.b.id === this.game.economy?.homeId ? [] : this.populate(inst);
      this.pops.set(inst, { plan: inst.plan, hour, ents });
      total += ents.length;
    }
  }

  private clear(pop: Pop): void {
    for (const e of pop.ents) {
      const pd = this.peds.peds.get(e);
      if (pd) this.peds.remove(pd);
    }
  }

  private populate(inst: InteriorInstance): Entity[] {
    const b = inst.b;
    const plan = inst.plan;
    const f = plan.frame;
    const clock = this.peds.clock;
    const h = clock.hour;
    const R = rng(hashStr(`${b.id}:${inst.level}:${Math.floor(h)}`));
    const pick = <T>(a: T[]): T => a[Math.floor(R() * a.length)];
    const W = (it: Item) => {
      const loc = (dx: number, dy: number): Vec => {
        // quarter turns: 0 = front toward +v
        const r = ((it.rot % 4) + 4) % 4;
        const [x, y] = r === 0 ? [dx, dy] : r === 1 ? [-dy, dx] : r === 2 ? [-dx, -dy] : [dy, -dx];
        return [f.u[0] * x + f.v[0] * y, f.u[1] * x + f.v[1] * y];
      };
      const c = toWorld(f, it.c);
      const s = spec(it.type);
      const front = loc(0, 1), side = loc(1, 0);
      const at = (fw: number, sd = 0): Vec => [c[0] + front[0] * fw + side[0] * sd, c[1] + front[1] * fw + side[1] * sd];
      const ang = (v: Vec) => Math.atan2(v[1], v[0]);
      return { c, s, front, side, at, faceFront: ang(front), faceBack: ang([-front[0], -front[1]]) };
    };
    const spots: Spot[] = [];
    const stand = (p: Vec, face: number, look: string, what: string, pose?: Pose, act: 'work' | 'idle' = 'idle') =>
      spots.push({ a: { p, face, pose, act }, look, what });
    const sit = (p: Vec, face: number, look: string, what: string, pose?: Pose) => spots.push({ a: { p, face, pose, sit: true, act: 'idle' }, look, what });
    const lie = (p: Vec, face: number, look: string, what: string) => spots.push({ a: { p, face, lie: true, pose: 'sleep', act: 'idle' }, look, what });
    const items = (...types: string[]) => plan.items.filter((i) => types.includes(i.type));
    const faceTo = (p: Vec, q: Vec) => Math.atan2(q[1] - p[1], q[0] - p[0]);

    switch (b.type) {
      case 'store':
      case 'minimarket':
      case 'gunshop':
      case 'gas_store': {
        if (b.type !== 'gas_store' && !clock.between(7, 23)) break;
        for (const it of items('store_counter').slice(0, 2)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'clerk', 'serving at the counter');
        }
        const shelves = items('shelf_gondola', 'wall_shelf', 'drinks_cooler', 'gun_case', 'gun_rack');
        const n = Math.floor(R() * 3);
        for (let i = 0; i < n && shelves.length; i++) {
          const w = W(pick(shelves));
          stand(w.at(w.s.d / 2 + 0.55, (R() - 0.5) * w.s.w * 0.6), w.faceBack, pick(CASUAL), 'shopping');
        }
        break;
      }
      case 'jewelry':
      case 'pharmacy':
      case 'electronics':
      case 'bank':
      case 'barber':
      case 'laundromat': {
        const open = b.type === 'bank' ? clock.between(9, 17) : b.type === 'laundromat' ? clock.between(6, 23) : clock.between(9, 21);
        if (!open) break;
        for (const it of items('store_counter', 'teller_counter').slice(0, b.type === 'bank' ? 3 : 1)) {
          const w = W(it);
          if (it.type === 'teller_counter') for (const sd of [-1.2, 0, 1.2]) stand(w.at(-(w.s.d / 2 + 0.42), sd), w.faceFront, 'suit', 'at the teller window');
          else stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, b.type === 'bank' || b.type === 'jewelry' ? 'suit' : 'clerk', 'serving at the counter');
        }
        for (const it of items('teller_counter').slice(0, 1)) {
          const w = W(it);
          for (let k = 0; k < 1 + Math.floor(R() * 3); k++) stand(w.at(w.s.d / 2 + 0.6 + k * 0.7, (R() - 0.5) * 1.5), w.faceBack, pick(CASUAL), 'waiting in line');
        }
        for (const it of items('barber_chair')) {
          if (R() > 0.6) continue;
          const w = W(it);
          sit(w.c, w.faceBack, pick(CASUAL), 'getting a haircut');
          stand(w.at(0.55), w.faceBack, 'clerk', 'cutting hair', 'work', 'work');
        }
        for (const it of items('mall_bench', 'waiting_chairs')) {
          if (R() > 0.5) continue;
          const w = W(it);
          sit(w.at(0.05, (R() - 0.5) * 0.8), w.faceFront, pick(CASUAL), 'waiting');
        }
        const browse = items('jewel_case', 'display_table', 'tv_wall', 'shelf_gondola', 'wall_shelf', 'washer');
        const n = Math.floor(R() * 4);
        for (let i = 0; i < n && browse.length; i++) {
          const w = W(pick(browse));
          stand(w.at(w.s.d / 2 + 0.55, (R() - 0.5) * w.s.w * 0.5), w.faceBack, pick(CASUAL), 'shopping');
        }
        break;
      }
      case 'fastfood': {
        if (!clock.between(6, 2)) break;
        for (const it of items('store_counter').slice(0, 1)) {
          const w = W(it);
          for (const sd of [-0.7, 0.7]) stand(w.at(-(w.s.d / 2 + 0.42), sd), w.faceFront, 'clerk', 'taking orders');
          for (let k = 0; k < Math.floor(R() * 3); k++) stand(w.at(w.s.d / 2 + 0.6 + k * 0.7), w.faceBack, pick(CASUAL), 'ordering food');
        }
        for (const it of items('fryer').slice(0, 2)) {
          const w = W(it);
          stand(w.at(w.s.d / 2 + 0.4), w.faceBack, 'chef', 'frying', 'work', 'work');
        }
        for (const it of items('ff_booth', 'table_4')) {
          if (R() > 0.45) continue;
          const w = W(it);
          const k = w.s.w / 2 - 0.25;
          const sd = R() < 0.5 ? -k : k;
          const p = it.type === 'ff_booth' ? w.at(0, sd) : w.at(0, -(w.s.w / 2 - 0.12));
          sit(p, faceTo(p, w.c), pick(CASUAL), 'eating');
        }
        break;
      }
      case 'nightclub': {
        if (!clock.between(21, 4)) break;
        for (const it of items('bar_counter').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.45)), w.faceFront, 'hoodie', 'tending bar', 'work', 'work');
        }
        for (const it of items('dj_booth').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.4)), w.faceFront, 'hoodie', 'playing records', 'work', 'work');
        }
        for (const it of items('dance_floor').slice(0, 1)) {
          const w = W(it);
          for (let k = 0; k < 6 + Math.floor(R() * 4); k++) {
            const p = w.at((R() - 0.5) * 3.4, (R() - 0.5) * 3.4);
            stand(p, R() * Math.PI * 2, pick(CASUAL), 'dancing', R() < 0.5 ? 'wave' : undefined);
          }
        }
        for (const it of items('sofa')) {
          if (R() > 0.6) continue;
          const w = W(it);
          sit(w.at(0.08, (R() - 0.5) * 0.9), w.faceFront, pick(CASUAL), 'having a drink');
        }
        for (const it of items('bar_stool')) {
          if (R() > 0.4) continue;
          const w = W(it);
          sit(w.c, w.faceBack + Math.PI, pick(CASUAL), 'having a drink');
        }
        break;
      }
      case 'gym': {
        if (!clock.between(6, 23)) break;
        for (const it of items('reception_desk').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'jogger', 'at the front desk');
        }
        for (const it of items('treadmill', 'weight_bench', 'dumbbell_rack')) {
          if (R() > 0.45) continue;
          const w = W(it);
          if (it.type === 'weight_bench') sit(w.c, w.faceFront, 'jogger', 'lifting');
          else if (it.type === 'treadmill') sit(w.at(0.1), w.faceBack + Math.PI, 'jogger', 'running', 'work');
          else stand(w.at(w.s.d / 2 + 0.5), w.faceBack, 'jogger', 'lifting weights', 'work', 'work');
        }
        break;
      }
      case 'mall': {
        if (!clock.between(9, 22)) break;
        for (const it of items('store_counter')) {
          if (R() > 0.75) continue;
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'clerk', 'serving at the counter');
        }
        for (const it of items('kiosk')) {
          const w = W(it);
          stand(w.at(w.s.d / 2 + 0.4), w.faceBack, 'clerk', 'minding a kiosk');
        }
        for (const it of items('mall_bench', 'table_4')) {
          if (R() > 0.4) continue;
          const w = W(it);
          sit(w.at(0.05, (R() - 0.5) * 0.8), w.faceFront, pick(CASUAL), it.type === 'table_4' ? 'eating' : 'resting');
        }
        const browse = items('clothes_rack', 'display_table', 'jewel_case', 'tv_wall', 'shelf_gondola');
        for (let i = 0; i < 4 && browse.length; i++) {
          const w = W(pick(browse));
          stand(w.at(w.s.d / 2 + 0.55, (R() - 0.5) * w.s.w * 0.5), w.faceBack, pick(CASUAL), 'shopping');
        }
        break;
      }
      case 'restaurant': {
        if (!clock.between(10.5, 23.5)) break;
        for (const it of items('stove', 'pro_stove', 'prep_table').slice(0, 2)) {
          const w = W(it);
          stand(w.at(w.s.d / 2 + 0.38), w.faceBack, 'chef', 'cooking', 'work', 'work');
        }
        const tables = items('table_4', 'dining_set');
        for (const it of tables) {
          if (R() > 0.55) continue;
          const w = W(it);
          const k = w.s.w / 2 - 0.12;
          for (const sd of R() < 0.5 ? [-k] : [-k, k]) {
            const p = w.at(0, sd);
            sit(p, faceTo(p, w.c), pick(CASUAL), 'eating out');
          }
        }
        if (tables.length) {
          const w = W(pick(tables));
          stand(w.at(w.s.d / 2 + 0.7), w.faceBack, 'clerk', 'waiting tables');
        }
        break;
      }
      case 'bar': {
        if (!clock.between(16, 3)) break;
        const counters = items('bar_counter');
        for (const it of counters.slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.45)), w.faceFront, 'hoodie', 'tending bar', 'work', 'work');
        }
        for (const it of items('bar_stool')) {
          if (R() > 0.5 || !counters.length) continue;
          const w = W(it);
          const cw = W(counters[0]);
          sit(w.c, faceTo(w.c, cw.c), pick(CASUAL), 'having a drink');
        }
        for (const it of items('table_4')) {
          if (R() > 0.4) continue;
          const w = W(it);
          const p = w.at(0, -(w.s.w / 2 - 0.12));
          sit(p, faceTo(p, w.c), pick(CASUAL), 'having a drink');
        }
        for (const it of items('pool_table')) {
          if (R() > 0.45) continue;
          const w = W(it);
          const p = w.at(0, w.s.w / 2 + 0.5);
          stand(p, faceTo(p, w.c), pick(CASUAL), 'playing pool');
        }
        break;
      }
      case 'house':
      case 'apartment':
      case 'hotel':
      case 'motel': {
        const night = clock.between(22.5, 6.5);
        const evening = clock.between(17, 22.5) || clock.between(6.5, 8.5);
        if (b.type === 'hotel' || b.type === 'motel')
          for (const it of items('reception_desk').slice(0, 1)) {
            const w = W(it);
            stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'suit', 'at the front desk');
          }
        for (const it of items('bed_double', 'bed_single')) {
          if (night ? R() > 0.75 : R() > 0.08) continue;
          const w = W(it);
          const sides = it.type === 'bed_double' && R() < 0.6 ? [-0.38, 0.38] : [0];
          for (const sd of sides) lie(w.at(-0.1, sd), w.faceFront, pick(CASUAL), 'asleep');
        }
        if (!night) {
          const home = evening ? 0.6 : 0.25;
          for (const it of items('stove')) {
            if (R() > home * 0.8) continue;
            const w = W(it);
            stand(w.at(w.s.d / 2 + 0.38), w.faceBack, pick(CASUAL), 'cooking', 'work', 'work');
          }
          for (const it of items('sofa')) {
            if (R() > home) continue;
            const w = W(it);
            sit(w.at(0.08, (R() - 0.5) * 0.9), w.faceFront, pick(CASUAL), 'watching TV');
          }
          for (const it of items('dining_set')) {
            if (R() > home * 0.5) continue;
            const w = W(it);
            const p = w.at(0, -(w.s.w / 2 - 0.12));
            sit(p, faceTo(p, w.c), pick(CASUAL), 'at the table');
          }
        }
        break;
      }
      case 'office': {
        if (!clock.between(8, 18.5)) break;
        for (const it of items('reception_desk').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'suit', 'at reception');
        }
        for (const it of items('desk_set')) {
          if (R() > 0.7) continue;
          const w = W(it);
          sit(w.at(w.s.d / 2 - 0.28), w.faceBack, pick(['suit', 'clerk', 'tourist', 'hoodie']), 'working at a desk', 'work');
        }
        for (const it of items('meeting_table')) {
          if (R() > 0.3) continue;
          const w = W(it);
          for (const sd of [-1, 1]) {
            const p = w.at((R() - 0.5) * 0.8, sd * (w.s.w / 2 - 0.25));
            sit(p, faceTo(p, w.c), 'suit', 'in a meeting');
          }
        }
        break;
      }
      case 'clinic': {
        if (!clock.between(8, 20)) break;
        for (const it of items('reception_desk').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'clerk', 'at reception');
        }
        for (const it of items('waiting_chairs')) {
          const n = Math.floor(R() * 3);
          const w = W(it);
          for (let k = 0; k < n; k++) sit(w.at(0.05, (k - 1) * 0.65), w.faceFront, pick(CASUAL), 'waiting');
        }
        for (const it of items('exam_bed')) {
          if (R() > 0.4) continue;
          const w = W(it);
          lie(w.c, w.faceFront, pick(CASUAL), 'being examined');
        }
        break;
      }
      case 'police': {
        for (const it of items('reception_desk').slice(0, 1)) {
          const w = W(it);
          stand(w.at(-(w.s.d / 2 + 0.42)), w.faceFront, 'suit', 'on desk duty');
        }
        break;
      }
      case 'warehouse':
      case 'workshop':
      case 'garage': {
        if (!clock.between(7, 18)) break;
        const benches = items('workbench', 'pallet_rack', 'tool_cabinet');
        const n = Math.min(benches.length, 1 + Math.floor(R() * 2));
        for (let i = 0; i < n; i++) {
          const w = W(benches[i]);
          stand(w.at(w.s.d / 2 + 0.42), w.faceBack, 'worker', 'working', 'work', 'work');
        }
        break;
      }
    }

    const out: Entity[] = [];
    for (const s of spots.slice(0, MAX_BY[b.type] ?? MAX_PER)) {
      const pd = this.peds.make(s.a.p[0], s.a.p[1], 'occupant', s.look, false);
      pd.inside = b.id;
      pd.anchor = s.a;
      pd.act = s.a.act;
      pd.goal = s.what;
      pd.pace = 1.1;
      const c = this.game.ecs.req(pd.e, 'character');
      c.facing = c.prevFacing = s.a.face;
      c.level = inst.level;
      const view = this.game.ecs.req(pd.e, 'view');
      view.visible = false;
      view.zIndex = 37;
      out.push(pd.e);
    }
    return out;
  }
}
