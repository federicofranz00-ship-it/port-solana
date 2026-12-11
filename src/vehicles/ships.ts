import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Vec } from '../map/types';
import { waterTest } from '../map/water';
import { spawnNpc, seatNpc } from '../game/npc';
import { spawnVehicle } from './vehicle';

/**
 * Traffic on the water: a few vessels under way within sight of the player. Each is spawned out of
 * view in open water and sails to a far point it can reach in a straight line, steering round
 * anything solid ahead; on arrival it picks the next one. Freighters and ferries keep to the open
 * bay; speedboats, yachts and fishing boats come closer in. They are ordinary vehicles with an NPC
 * at the helm, so the player can take one over from the shore.
 */
interface Ship {
  e: Entity;
  to: Vec;
  stuck: number;
}

const MAX = 5;
const SPAWN_MIN = 220, SPAWN_MAX = 420, DROP = 750;
/** Model, weight, clearance it needs around it (m). */
const KINDS: [string, number, number][] = [
  ['cargo', 1, 70],
  ['ferry', 1.2, 30],
  ['fishing', 2, 14],
  ['tug', 1.2, 12],
  ['speedboat', 2.5, 8],
  ['yacht', 1.6, 14],
  ['jetski', 1, 5],
];

export class Ships {
  private list: Ship[] = [];
  private wet: (q: Vec) => boolean;
  private spawnT = 1;

  constructor(private game: Game) {
    this.wet = waterTest(game.map!.geo.data);
  }

  /** Open water all round q, out to r. */
  private open(q: Vec, r: number): boolean {
    if (!this.wet(q)) return false;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      if (!this.wet([q[0] + Math.cos(a) * r, q[1] + Math.sin(a) * r])) return false;
    }
    return true;
  }

  /** Clear water all the way from a to b, a hull's half width either side. */
  private lane(a: Vec, b: Vec, half: number): boolean {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = -(b[1] - a[1]) / d, ny = (b[0] - a[0]) / d;
    for (let s = 0; s <= d; s += 8) {
      const x = a[0] + ((b[0] - a[0]) * s) / d, y = a[1] + ((b[1] - a[1]) * s) / d;
      if (!this.wet([x, y]) || !this.wet([x + nx * half, y + ny * half]) || !this.wet([x - nx * half, y - ny * half])) return false;
    }
    return true;
  }

  private destination(from: Vec, clearance: number): Vec | null {
    for (let tries = 0; tries < 24; tries++) {
      const a = Math.random() * Math.PI * 2, d = 250 + Math.random() * 700;
      const q: Vec = [from[0] + Math.cos(a) * d, from[1] + Math.sin(a) * d];
      if (this.open(q, clearance) && this.lane(from, q, clearance * 0.4)) return q;
    }
    return null;
  }

  private spawn(P: Vec): void {
    const vm = this.game.vehicles!;
    const total = KINDS.reduce((s, k) => s + (vm.models.has(k[0]) ? k[1] : 0), 0);
    if (!total) return;
    let r = Math.random() * total;
    let kind = KINDS[0];
    for (const k of KINDS) if (vm.models.has(k[0]) && (r -= k[1]) <= 0) {
      kind = k;
      break;
    }
    const [id, , clearance] = kind;
    for (let tries = 0; tries < 16; tries++) {
      const a = Math.random() * Math.PI * 2, d = SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN);
      const q: Vec = [P[0] + Math.cos(a) * d, P[1] + Math.sin(a) * d];
      if (!this.open(q, clearance)) continue;
      const to = this.destination(q, clearance);
      if (!to) continue;
      const ang = Math.atan2(to[1] - q[1], to[0] - q[0]);
      const e = spawnVehicle(this.game, vm.model(id), q[0], q[1], ang, { slot: `ship${e0++}`, engineOn: true, headlights: true });
      const v = this.game.ecs.req(e, 'vehicle');
      v.ai = true;
      v.keep = true;
      const npc = spawnNpc(this.game, q[0], q[1], Math.random());
      seatNpc(this.game, npc);
      v.driver = npc;
      v.occupants.add(npc);
      this.list.push({ e, to, stuck: 0 });
      return;
    }
  }

  update(dt: number): void {
    const { ecs } = this.game;
    const vm = this.game.vehicles;
    const pe = ecs.query('player', 'transform')[0];
    if (!vm || pe === undefined) return;
    const pt = ecs.req(pe, 'transform');
    const P: Vec = [pt.x, pt.y];
    const night = this.game.peds ? !this.game.peds.clock.between(6.5, 19.5) : false;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i];
      const v = ecs.get(s.e, 'vehicle');
      const t = ecs.get(s.e, 'transform');
      // gone, wrecked, or taken over by the player: no longer traffic
      if (!v || !t || v.burnt || v.driver === null || ecs.has(v.driver, 'player')) {
        if (v) (v.ai = false), (v.keep = false);
        this.list.splice(i, 1);
        continue;
      }
      const d = Math.hypot(t.x - P[0], t.y - P[1]);
      if (d > DROP) {
        vm.despawn(s.e);
        this.list.splice(i, 1);
        continue;
      }
      this.steer(s, v, t, dt);
      v.headlights = night;
    }
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.list.length < MAX) {
      this.spawnT = 2.5;
      this.spawn(P);
    }
  }

  private steer(s: Ship, v: import('./vehicle').Vehicle, t: { x: number; y: number; angle: number }, dt: number): void {
    const c = v.controls;
    const m = v.model;
    const big = !!m.boat?.ship;
    const here: Vec = [t.x, t.y];
    const dd = Math.hypot(s.to[0] - t.x, s.to[1] - t.y);
    if (dd < Math.max(30, m.length)) {
      s.to = this.destination(here, m.length / 2 + 8) ?? [t.x - Math.cos(t.angle) * 300, t.y - Math.sin(t.angle) * 300];
    }
    let want = Math.atan2(s.to[1] - t.y, s.to[0] - t.x);
    // look ahead: land coming up, turn toward the side with more water
    const look = m.length / 2 + Math.max(15, v.speed * (big ? 14 : 5));
    const ahead = (a: number, k: number): boolean => this.wet([t.x + Math.cos(a) * look * k, t.y + Math.sin(a) * look * k]);
    let slow = false;
    if (!ahead(t.angle, 1) || !ahead(t.angle, 0.5)) {
      slow = true;
      for (const off of [0.5, -0.5, 1, -1, 1.6, -1.6]) if (ahead(t.angle + off, 1) && ahead(t.angle + off, 0.5)) {
        want = t.angle + off;
        break;
      }
    }
    const err = Math.atan2(Math.sin(want - t.angle), Math.cos(want - t.angle));
    c.steer = Math.max(-1, Math.min(1, err * (big ? 3 : 2)));
    c.throttle = slow ? 0.25 : big ? 0.85 : m.id === 'jetski' || m.id === 'speedboat' ? 0.7 : 0.6;
    c.brake = 0;
    c.handbrake = false;
    // wedged against something: back off and pick a new heading
    if (v.speed < 0.4) s.stuck += dt;
    else s.stuck = Math.max(0, s.stuck - dt);
    if (s.stuck > 4) {
      c.throttle = 0;
      c.brake = 1;
      if (s.stuck > 7) {
        s.stuck = 0;
        s.to = this.destination(here, m.length / 2 + 6) ?? s.to;
      }
    }
  }
}

let e0 = 0;
