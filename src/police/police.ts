import { Container, Graphics, Sprite } from 'pixi.js';
import { Levels } from '../game/levels';
import type { Body } from 'planck';
import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Vec } from '../map/types';
import { pointInPoly } from '../map/geom';
import { toWorld as toWorldPt } from '../interior/plan';
import type { Lane } from '../map/build';
import { seatNpc, spawnNpc, unseatNpc } from '../game/npc';
import { spawnVehicle } from '../vehicles/vehicle';
import { DEFAULT_COLORS } from '../vehicles/model';
import { canSee, fightStep, makeFighter, type Fighter } from '../combat/ai';
import type { HitInfo } from '../combat/combat';
import type { WeaponId } from '../combat/weapons';
import { cashCarried, payCash, respawn } from '../game/respawn';
import { uiStore } from '../ui/store';

/**
 * Police and the wanted level (Step 10).
 *
 * Crimes only count when the police learn about them: an officer sees it, a witness phones it in
 * (peds.ts), or a store camera records it. Heat turns into 1–5 stars. While officers can see the
 * player they chase; once they lose sight they search around the last known position, and
 * staying out of that zone (or hidden) long enough, or a respray at a garage while unseen, ends
 * the wanted level. Cars chase along the road graph and drive straight at the suspect once they
 * see them, cops on foot arrest unarmed suspects and shoot armed ones, 3★ adds roadblocks with
 * spike strips, 4★ a helicopter with a searchlight, 5★ SWAT vans.
 */

const POINTS: Record<string, number> = {
  gunfire: 10, shooting: 22, assault: 7, murder: 40, hit_ped: 12, threat: 3, car_theft: 6, carjack: 14, break_in: 4,
  cop_assault: 35, cop_shot: 55, cop_killed: 100, witness: 5, robbery: 30, tampering: 4,
};
const CALLS: Record<string, string> = {
  robbery: 'an armed robbery', tampering: 'somebody tampering with an ATM', gunfire: 'shots fired', shooting: 'a shooting', assault: 'an assault', murder: 'a homicide', hit_ped: 'a hit-and-run', threat: 'a disturbance',
  car_theft: 'a vehicle theft', carjack: 'a carjacking', break_in: 'a vehicle break-in', cop_assault: 'an officer assaulted',
  cop_shot: 'an officer shot', cop_killed: 'an officer down', witness: 'a disturbance',
};
const STAR_HEAT = [0, 1, 35, 100, 220, 420];
/** The wanted level rises one star at a time; going from n to n+1 stars needs RISE_GAP[n] seconds at n. */
const RISE_GAP = [0, 8, 14, 22, 30];
/** The same kind of crime reported again within REPEAT_S seconds counts REPEAT_K as much. */
const REPEAT_S = 15;
const REPEAT_K = 0.6;
/** How much more a crime counts when an officer sees it. */
const OFFICER_K = 1.2;
const UNITS_FOR = [0, 2, 3, 4, 5, 6];
const CAMERA_TYPES = new Set(['store', 'minimarket', 'gas_store', 'gunshop', 'bar', 'restaurant', 'hotel', 'clinic', 'jewelry', 'bank', 'mall', 'fastfood', 'pharmacy', 'electronics', 'nightclub', 'gym']);
const PHONETIC = ['Adam', 'Lincoln', 'Mary', 'Tom', 'King', 'Edward', 'Union', 'Victor'];
const COLOR_NAMES: [number, string][] = [
  [0xf3f3f0, 'white'], [0xc8102e, 'red'], [0x1f4fa3, 'blue'], [0x2a2a2e, 'black'], [0x8c9097, 'grey'], [0x2d6a4f, 'green'], [0xd9a441, 'gold'],
  [0x6b2737, 'maroon'], [0x9cc5e8, 'light blue'], [0xe7e1d0, 'cream'], [0x3a3f47, 'dark grey'], [0xe86a1c, 'orange'], [0xf2c230, 'yellow'],
];

const dist = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

interface Target {
  e: Entity;
  p: Vec;
  v: Vec;
  car: Entity | null;
  speed: number;
  inside: boolean;
  handsUp: boolean;
  bodies: Body[];
}

type CopState = 'car' | 'foot' | 'board' | 'dead';

interface Cop {
  e: Entity;
  unit: Unit;
  state: CopState;
  fighter: Fighter;
  swat: boolean;
  t: number;
  /** Seconds left climbing to the suspect's floor (out of sight). */
  climbT?: number;
  /** Room-to-room sweep of the building the suspect was last seen in. */
  sweep?: Vec;
  sweepT?: number;
}

type UnitMode = 'pursue' | 'search' | 'block' | 'leave';

interface Unit {
  id: number;
  call: string;
  car: Entity;
  swat: boolean;
  cops: Cop[];
  mode: UnitMode;
  role: 'chase' | 'box';
  route: Vec[] | null;
  routeI: number;
  routeT: number;
  routeGoal: Vec | null;
  searchAt: Vec | null;
  los: boolean;
  stuckT: number;
  revT: number;
  stopT: number;
  block?: Roadblock;
}

interface Roadblock {
  p: Vec;
  t: Vec;
  strip: [Vec, Vec];
  view: Graphics;
  units: Unit[];
  hit: boolean;
  age: number;
}

interface Heli {
  p: Vec;
  v: Vec;
  angle: number;
  light: Vec;
  leaving: boolean;
  view: Container;
  rotor: Graphics;
  shadow: Container;
  beam: Graphics;
  spin: number;
}

export interface RadioLine {
  id: number;
  who: string;
  text: string;
  t: number;
}

export class Police {
  heat = 0;
  stars = 0;
  /** Where the police last saw (or were told about) the player. */
  lastKnown: Vec | null = null;
  /**
   * The search area while the police have lost sight of the player: a circle round the last
   * known position (offset a little, so it doesn't pinpoint them), shown on the maps.
   */
  zone: { c: Vec; r: number } | null = null;
  /** Seconds since an officer last saw the player. */
  seenT = 99;
  /** Searching: wanted, but nobody can see the player right now. */
  get searching(): boolean {
    return this.stars > 0 && this.seenT > 3;
  }
  readonly units: Unit[] = [];
  private blocks: Roadblock[] = [];
  private heli: Heli | null = null;
  /** The car the police are looking for (null: on foot). */
  private descCar: Entity | null = null;
  private lostT = 0;
  private lookT = 0;
  private spawnT = 0;
  private blockT = 8;
  private arrestT = 0;
  private tackleT = 0;
  private copShotT = 99;
  private time = 0;
  /** When the wanted level last went up. */
  private riseT = -1e9;
  /** When each kind of crime was last reported (repeats count less). */
  private recent = new Map<string, number>();
  /** Officers the player has already shot or hit (only the first hit on each counts). */
  private hitCops = new Set<Entity>();
  private nextId = 1;
  private pending: { t: number; kind: string; p: Vec; alarm?: boolean }[] = [];
  /** Store cameras (robbery module): does a working camera see this spot? null = not one of those stores. */
  cameraCheck: ((p: Vec) => boolean | null) | null = null;
  private radio: RadioLine[] = [];
  private radioN = 0;
  private hudKey = '';
  private cameras: { poly: Vec[]; x0: number; y0: number; x1: number; y1: number }[] = [];
  private pursuitSaid = false;

  constructor(private game: Game) {
    const peds = game.peds;
    if (peds) {
      peds.onPoliceCalled = (p, kind) => this.report(kind, p, POINTS[kind] ?? POINTS.witness, 'call');
      peds.onCrime = (kind, p) => this.onCrime(kind, p);
      const seen = new Set<string>();
      for (const d of peds.graph.doors) {
        if (!CAMERA_TYPES.has(d.b.type) || seen.has(d.b.id)) continue;
        seen.add(d.b.id);
        const xs = d.b.poly.map((q) => q[0]), ys = d.b.poly.map((q) => q[1]);
        this.cameras.push({ poly: d.b.poly, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
      }
    }
    game.combat?.hurt.push((v, info, died) => this.hurt(v, info, died));
  }

  // --- the player ---------------------------------------------------------------------------------

  private target(): Target | null {
    const { ecs } = this.game;
    const e = ecs.query('player', 'transform')[0];
    if (e === undefined) return null;
    const h = ecs.get(e, 'health');
    if (h?.dead) return null;
    const t = ecs.req(e, 'transform');
    const b = ecs.get(e, 'body');
    const c = ecs.get(e, 'character');
    const bodies: Body[] = b ? [b] : [];
    const car = this.game.combat?.carOf(e) ?? null;
    if (car !== null) {
      const ct = ecs.req(car, 'transform');
      const cb = ecs.req(car, 'body');
      bodies.push(cb);
      const v = cb.getLinearVelocity();
      return { e, p: [ct.x, ct.y], v: [v.x, v.y], car, speed: Math.hypot(v.x, v.y), inside: false, handsUp: false, bodies };
    }
    const v = b?.getLinearVelocity() ?? { x: 0, y: 0 };
    return {
      e, p: [t.x, t.y], v: [v.x, v.y], car: null, speed: Math.hypot(v.x, v.y),
      inside: !!this.game.interiors?.current, handsUp: !!c?.handsUp, bodies,
    };
  }

  // --- crimes and reports ---------------------------------------------------------------------------

  /** A silent alarm: the police hear of it after `delay` seconds, whoever saw what. */
  alarm(kind: string, p: Vec, delay: number): void {
    this.pending.push({ t: delay, kind, p, alarm: true });
  }

  private onCrime(kind: string, p: Vec): void {
    const pts = POINTS[kind] ?? POINTS.witness;
    if (this.officerSees(p)) return this.report(kind, p, pts * OFFICER_K, 'officer');
    const cam = this.cameraCheck?.(p) ?? null;
    if (cam === true || (cam === null && this.cameras.some((c) => p[0] > c.x0 && p[0] < c.x1 && p[1] > c.y0 && p[1] < c.y1 && inPoly(p, c.poly)))) {
      this.pending.push({ t: 6, kind, p });
    }
    // otherwise only if a witness phones it in (peds.onPoliceCalled)
  }

  /** Is any officer close enough to see this spot? */
  private officerSees(p: Vec): boolean {
    for (const u of this.units)
      for (const k of u.cops) {
        if (k.state === 'dead') continue;
        const at = this.copPos(k);
        if (!at || dist(at, p) > 50) continue;
        if (canSee(this.game, at, p, this.ignoreFor(k))) return true;
      }
    if (this.heli && !this.heli.leaving && dist(this.heli.light, p) < 14) return true;
    return false;
  }

  private report(kind: string, p: Vec, pts: number, how: 'officer' | 'call' | 'camera'): void {
    const tg = this.target();
    if (!tg) return;
    const before = this.stars;
    const last = this.recent.get(kind);
    this.recent.set(kind, this.time);
    if (last !== undefined && this.time - last < REPEAT_S && kind !== 'cop_killed') pts *= REPEAT_K;
    this.heat += pts;
    if (before === 0) {
      this.stars = 1;
      this.riseT = this.time;
    }
    if (how === 'officer') this.sighted(tg);
    else if (this.seenT > 3) {
      this.lastKnown = p;
      this.zone = null;
      if (before === 0) this.descCar = tg.car;
    }
    const street = this.street(p);
    if (before === 0) {
      const src = how === 'call' ? 'Caller reports' : how === 'camera' ? 'Store alarm and camera footage,' : 'Officer reports';
      this.say('Dispatch', `${src} ${CALLS[kind] ?? 'a crime'} ${street ? `on ${street}` : 'in the area'}. Units respond.`);
      this.spawnT = 1.5;
      this.pursuitSaid = false;
    } else this.tryRise();
  }

  /** One more star, if the heat is there and the last rise was long enough ago. */
  private tryRise(): void {
    if (this.stars <= 0 || this.stars >= 5) return;
    if (this.heat < STAR_HEAT[this.stars + 1] || this.time - this.riseT < RISE_GAP[this.stars]) return;
    this.stars++;
    this.riseT = this.time;
    const msg = ['', '', 'All units, suspect is armed and dangerous.', 'Roadblocks authorised. Air support requested.', 'Air 1 en route.', 'SWAT is rolling. Use of lethal force authorised.'];
    this.say('Dispatch', msg[this.stars] || 'Additional units responding.');
  }

  private hurt(victim: Entity, info: HitInfo, died: boolean): void {
    const cop = this.copOf(victim);
    if (!cop) return;
    const { ecs } = this.game;
    const byPlayer = info.from !== undefined && ecs.has(info.from, 'player');
    if (died) {
      cop.state = 'dead';
      cop.t = 0;
      const v = ecs.get(cop.unit.car, 'vehicle');
      if (v?.driver === victim) v.driver = null;
      v?.occupants.delete(victim);
      this.say(cop.unit.call, 'Officer down! Officer down!');
    }
    if (!byPlayer) return;
    this.copShotT = 0;
    const t = ecs.get(victim, 'transform');
    const p: Vec = t ? [t.x, t.y] : this.lastKnown ?? [0, 0];
    const kind = died ? 'cop_killed' : info.kind === 'punch' ? 'cop_assault' : 'cop_shot';
    // only the first hit on each officer counts as shooting them; killing them counts again
    if (!died && this.hitCops.has(victim)) return;
    this.hitCops.add(victim);
    this.report(kind, p, POINTS[kind], 'officer');
  }

  private copOf(e: Entity): Cop | undefined {
    for (const u of this.units) for (const k of u.cops) if (k.e === e) return k;
    return undefined;
  }

  // --- fixed step -----------------------------------------------------------------------------------

  fixed(dt: number): void {
    this.time += dt;
    const tg = this.target();
    for (const q of this.pending) q.t -= dt;
    for (const q of this.pending.filter((q) => q.t <= 0)) {
      // cameras shot out before the footage went out report nothing
      if (!q.alarm && this.cameraCheck?.(q.p) === false) continue;
      this.report(q.kind, q.p, POINTS[q.kind] ?? POINTS.witness, 'camera');
    }
    this.pending = this.pending.filter((q) => q.t > 0);
    this.copShotT += dt;

    if (this.stars > 0 && tg) {
      this.seenT += dt;
      this.lookT -= dt;
      if (this.lookT <= 0) {
        this.lookT = 0.2;
        if (this.look(tg)) this.sighted(tg);
      }
      this.tryRise();
      // fleeing in plain sight slowly makes it worse (up to 2 stars on its own)
      if (this.seenT < 1 && tg.speed > 5 && this.heat < STAR_HEAT[3] - 1) {
        this.heat = Math.min(STAR_HEAT[3] - 1, this.heat + dt * 1.2);
        if (this.stars < 2 && this.heat >= STAR_HEAT[2] && this.time - this.riseT >= RISE_GAP[1]) (this.stars = 2), (this.riseT = this.time), this.say('Dispatch', 'Suspect is evading. Additional units respond.');
      }
      this.evasion(tg, dt);
    }
    if (this.stars > 0 && tg) this.manageUnits(tg, dt);
    for (const u of [...this.units]) this.stepUnit(u, tg, dt);
    this.stepBlocks(tg, dt);
    this.stepHeli(tg, dt);
    if (this.stars > 0 && tg) this.arrestCheck(tg, dt);
    else this.arrestT = 0;
  }

  /** Can any officer (or the helicopter) see the player right now? */
  private look(tg: Target): boolean {
    const mismatch = this.searching && tg.car !== this.descCar;
    for (const u of this.units) {
      for (const k of u.cops) {
        // from a car nobody sees into a building; on foot the walls decide (inside, the same floor)
        if (k.state === 'dead' || (tg.inside && k.state !== 'foot')) continue;
        if (tg.inside && (this.game.ecs.get(k.e, 'character')?.level ?? 0) !== (this.game.ecs.get(tg.e, 'character')?.level ?? 0)) continue;
        const at = this.copPos(k);
        if (!at) continue;
        const d = dist(at, tg.p);
        const range = mismatch ? 11 : k.state === 'car' ? 48 : 38;
        if (d > range) continue;
        const ok = canSee(this.game, at, tg.p, [...this.ignoreFor(k), ...tg.bodies]);
        if (k.state === 'car') u.los = ok;
        if (ok) return true;
      }
    }
    const h = this.heli;
    if (h && !h.leaving && !tg.inside && dist(h.light, tg.p) < (mismatch ? 6 : 11)) return true;
    return false;
  }

  private sighted(tg: Target): void {
    const was = this.seenT;
    this.seenT = 0;
    this.lostT = 0;
    this.lastKnown = tg.p;
    this.zone = null;
    if (was > 3 && this.stars > 0) {
      if (tg.car !== this.descCar && this.descCar !== null && tg.car !== null) this.say(this.anyCall(), `Suspect switched vehicles, now in a ${this.carDesc(tg.car)}.`);
      else this.say(this.anyCall(), `Visual on the suspect${this.street(tg.p) ? `, ${this.street(tg.p)}` : ''}.`);
    }
    if (!this.pursuitSaid && this.stars > 0) {
      this.pursuitSaid = true;
      const what = tg.car !== null ? `in a ${this.carDesc(tg.car)}` : 'on foot';
      const dir = tg.speed > 3 ? `, heading ${compass(Math.atan2(tg.v[1], tg.v[0]))}` : '';
      this.say(this.anyCall(), `In pursuit, suspect ${what}${dir}${this.street(tg.p) ? ` on ${this.street(tg.p)}` : ''}.`);
    }
    this.descCar = tg.car;
  }

  private evasion(tg: Target, dt: number): void {
    if (!this.searching || !this.lastKnown) {
      this.lostT = 0;
      return;
    }
    if (!this.zone) {
      const R = this.searchR;
      const a = Math.random() * Math.PI * 2, o = this.searchBuilding ? 0 : Math.random() * R * 0.35;
      this.zone = { c: [this.lastKnown[0] + Math.cos(a) * o, this.lastKnown[1] + Math.sin(a) * o], r: R };
      this.say(this.anyCall(), `Lost visual. Searching the area${this.street(this.zone.c) ? ` round ${this.street(this.zone.c)}` : ''}.`);
    }
    this.zone.r = this.searchR;
    const out = dist(tg.p, this.zone.c) > this.zone.r;
    // hiding in the very building they were last seen in: a slow, thorough search
    const holed = !!this.searchBuilding && tg.inside;
    this.lostT += dt * (out ? 1 : holed ? 0.18 : tg.inside ? 0.45 : 0.25);
    if (this.lostT > 8 + 4 * this.stars) this.standDown('lost');
  }

  /**
   * The building the suspect was last seen in (while they are inside one), searched room by room:
   * units drive to its door and the officers go in.
   */
  get searchBuilding(): { id: string; door: Vec; poly: Vec[] } | null {
    if (!this.searching || !this.lastKnown) return null;
    const cur = this.game.interiors?.current;
    if (!cur || cur.onRoof || !pointInPoly(this.lastKnown, cur.b.poly)) return null;
    if (this.bldCache?.id !== cur.b.id) {
      const doors = this.game.peds?.graph.doors.filter((d) => d.b.id === cur.b.id && d.kind !== 'garage') ?? [];
      const lk = this.lastKnown;
      let door = doors[0];
      for (const d of doors) if (dist(d.out, lk) < dist(door.out, lk)) door = d;
      this.bldCache = { id: cur.b.id, door: door ? door.out : lk, poly: cur.b.poly };
    }
    return this.bldCache;
  }
  private bldCache: { id: string; door: Vec; poly: Vec[] } | null = null;

  /** Where the search is centred (the zone, or the last known position). */
  private get searchC(): Vec | null {
    return this.zone?.c ?? this.lastKnown;
  }

  /** 0..1: how close an unseen player is to losing the police. */
  get lostK(): number {
    return this.stars > 0 ? clamp(this.lostT / (8 + 4 * this.stars), 0, 1) : 0;
  }

  /** The helicopter, for the minimap. */
  get heliPos(): Vec | null {
    return this.heli && !this.heli.leaving ? this.heli.p : null;
  }

  get searchR(): number {
    return 40 + 22 * this.stars;
  }

  // --- units ----------------------------------------------------------------------------------------

  private manageUnits(tg: Target, dt: number): void {
    this.spawnT -= dt;
    const active = this.units.filter((u) => u.mode === 'pursue' || u.mode === 'search').length;
    if (active < UNITS_FOR[this.stars] && this.spawnT <= 0) {
      const swats = this.units.filter((u) => u.swat && u.mode !== 'leave').length;
      const centre = this.searching && this.searchC ? this.searchC : tg.p;
      this.spawnUnit(this.stars >= 5 && swats < 2, centre);
      this.spawnT = this.searching ? 6 : 3.5;
    }
    if (this.stars >= 4 && !this.heli) this.spawnHeli(tg);
    if (this.stars < 4 && this.heli) this.heli.leaving = true;
    // roadblocks ahead of a fleeing car
    this.blockT -= dt;
    if (this.stars >= 3 && !this.searching && tg.car !== null && tg.speed > 10 && this.blockT <= 0 && this.blocks.length < 2) {
      this.blockT = this.tryRoadblock(tg) ? 26 : 4;
    }
  }

  private spawnUnit(swat: boolean, near: Vec): Unit | null {
    const game = this.game;
    const traffic = game.traffic;
    const vm = game.vehicles;
    if (!traffic || !vm) return null;
    const lanes = traffic.graph.lanesNear(near, 170);
    const view = game.camera.viewRect(12);
    for (let tries = 0; tries < 50; tries++) {
      const lane = lanes[Math.floor(Math.random() * lanes.length)];
      if (!lane || lane.line.length < 24) continue;
      const s = rnd(8, lane.line.length - 8);
      const { p, t } = lane.line.at(s);
      const d = dist(p, near);
      if (d < 70 || d > 150) continue;
      // facing the scene (most of the time)
      if (tries < 35 && ((near[0] - p[0]) * t[0] + (near[1] - p[1]) * t[1]) / d < 0.2) continue;
      if (p[0] > view.x0 && p[0] < view.x1 && p[1] > view.y0 && p[1] < view.y1) continue;
      if (vm.vehicleNear(p[0], p[1], 9).length) continue;
      const modelId = swat ? (vm.models.has('van') ? 'van' : 'policesuv') : Math.random() < 0.35 && vm.models.has('policesuv') ? 'policesuv' : 'police';
      const u = this.makeUnit(modelId, p, Math.atan2(t[1], t[0]), swat, swat ? 4 : this.stars >= 3 || Math.random() < 0.6 ? 2 : 1);
      game.levels.set(u.car, Levels.ofLane(lane, s));
      game.ecs.req(u.car, 'body').setLinearVelocity({ x: t[0] * 12, y: t[1] * 12 });
      return u;
    }
    return null;
  }

  private makeUnit(modelId: string, p: Vec, angle: number, swat: boolean, crew: number): Unit {
    const game = this.game;
    const { ecs } = game;
    const model = game.vehicles!.model(modelId);
    const e = spawnVehicle(game, model, p[0], p[1], angle, { engineOn: true, headlights: true, color: swat ? 0x1c2230 : undefined });
    const v = ecs.req(e, 'vehicle');
    v.ai = true;
    v.keep = true;
    v.siren = !!model.lightbar;
    v.lightbarT = Math.random() * 3;
    const id = this.nextId++;
    const u: Unit = {
      id, call: swat ? `SWAT ${id}` : `${1 + (id % 9)}-${PHONETIC[id % PHONETIC.length]}-${10 + ((id * 7) % 40)}`,
      car: e, swat, cops: [], mode: 'pursue', role: id % 2 ? 'chase' : 'box', route: null, routeI: 0, routeT: 0, routeGoal: null,
      searchAt: null, los: false, stuckT: 0, revT: 0, stopT: 0,
    };
    for (let i = 0; i < crew; i++) {
      const ce = spawnNpc(game, p[0], p[1], Math.random(), swat ? 'swat' : 'cop', swat ? 0x202226 : 0x1d2433);
      seatNpc(game, ce);
      v.occupants.add(ce);
      const h = ecs.req(ce, 'health');
      h.armor = swat ? 100 : 25;
      const c = ecs.req(ce, 'character');
      c.runSpeed = swat ? 4.2 : 4.0;
      c.sprintSpeed = 6;
      const weapon: WeaponId = swat ? 'rifle' : this.stars >= 3 && i === 1 ? (Math.random() < 0.5 ? 'shotgun' : 'smg') : 'pistol';
      game.combat?.arm(ce, weapon);
      const f = makeFighter(ce, swat ? 0.62 : 0.45, swat ? [10, 22] : weapon === 'shotgun' ? [4, 10] : [6, 16]);
      u.cops.push({ e: ce, unit: u, state: 'car', fighter: f, swat, t: 0 });
    }
    v.driver = u.cops[0]?.e ?? null;
    this.units.push(u);
    return u;
  }

  private copPos(k: Cop): Vec | null {
    const t = this.game.ecs.get(k.state === 'car' ? k.unit.car : k.e, 'transform');
    return t ? [t.x, t.y] : null;
  }

  private ignoreFor(k: Cop): Body[] {
    const out: Body[] = [];
    const cb = this.game.ecs.get(k.unit.car, 'body');
    if (cb) out.push(cb);
    const b = this.game.ecs.get(k.e, 'body');
    if (b) out.push(b);
    return out;
  }

  /** Cops on foot near the suspect may shoot (true) or only arrest (false). */
  private lethal(tg: Target): boolean {
    if (tg.handsUp) return false;
    if (this.stars >= 3 || this.copShotT < 20) return true;
    const armed = this.game.combat?.playerArmed() ?? false;
    return this.stars >= 2 && (armed || tg.car !== null);
  }

  private stepUnit(u: Unit, tg: Target | null, dt: number): void {
    const { ecs } = this.game;
    const v = ecs.get(u.car, 'vehicle');
    const ct = ecs.get(u.car, 'transform');
    if (!v || !ct) {
      // the car is gone (despawned or flushed): forget the unit
      this.dropUnit(u, false);
      return;
    }
    // (getting into a car clears `keep` on every other car; police cars despawn only through us)
    v.keep = true;
    const P: Vec = [ct.x, ct.y];
    const pd = tg ? dist(P, tg.p) : 1e9;
    const view = this.game.camera.viewRect(10);
    const visible = P[0] > view.x0 && P[0] < view.x1 && P[1] > view.y0 && P[1] < view.y1;
    // tidy up: far away (or leaving and out of sight)
    if (!visible && (pd > 320 || (u.mode === 'leave' && pd > 110))) {
      this.dropUnit(u, true);
      return;
    }
    if (u.mode !== 'block' && u.mode !== 'leave') u.mode = this.stars === 0 ? 'leave' : this.searching ? 'search' : 'pursue';
    if (u.mode === 'leave') v.siren = false;
    v.yelp = u.mode === 'pursue' && pd < 70;

    // cops on foot
    for (const k of u.cops) this.stepCop(k, tg, dt);

    // get out: the suspect is on foot nearby, or stopped
    const carCops = u.cops.filter((k) => k.state === 'car');
    if (tg && carCops.length && u.mode !== 'leave') {
      const slow = Math.abs(v.sim.vLong) < 3;
      // a suspect who went into a building where they were last seen: go in after them
      const tracked = !!this.lastKnown && dist(this.lastKnown, tg.p) < 22;
      const bld = this.searchBuilding;
      const atBld = !!bld && dist(P, bld.door) < 22;
      if ((tg.car === null ? (tg.inside ? (pd < 34 && tracked) || atBld : pd < 16) : tg.speed < 2 && pd < 14) && slow) u.stopT += dt;
      else u.stopT = 0;
      if (u.stopT > (tg.car === null ? 0.2 : 1.2) || u.mode === 'block') this.dismount(u);
    }
    if (v.burnt || v.engine <= 0) this.dismount(u);

    // driving
    const c = v.controls;
    const driverOk = v.driver !== null && u.cops.some((k) => k.e === v.driver && k.state === 'car');
    if (!driverOk || u.mode === 'block' || v.burnt) {
      c.throttle = 0;
      c.steer = 0;
      c.brake = 1;
      c.handbrake = Math.abs(v.sim.vLong) < 1;
      return;
    }
    this.drive(u, v, P, ct.angle, tg, pd, dt);
  }

  private drive(u: Unit, v: import('../vehicles/vehicle').Vehicle, P: Vec, ang: number, tg: Target | null, pd: number, dt: number): void {
    const c = v.controls;
    const m = v.model;
    const vl = v.sim.vLong;
    const fwd: Vec = [Math.cos(ang), Math.sin(ang)];
    if (u.revT > 0) {
      u.revT -= dt;
      c.throttle = 0;
      c.brake = 0.8;
      c.handbrake = false;
      c.steer = -Math.sign(v.sim.steerAngle || 1) * 0.7;
      return;
    }
    let aim: Vec | null = null;
    let vT = 30;
    let goal: Vec;
    if (u.mode === 'pursue' && tg) {
      goal = tg.p;
      if (u.los && pd < 55 && this.seenT < 1) {
        // straight at them: lead the target, the second car cuts ahead, PIT from behind
        const sp = tg.speed;
        const tf: Vec = sp > 1 ? [tg.v[0] / sp, tg.v[1] / sp] : fwd;
        if (tg.car === null) {
          aim = tg.p;
          vT = clamp((pd - 7) * 0.9, 0, 14);
        } else if (u.role === 'box' && sp > 8 && pd < 40) {
          aim = [tg.p[0] + tg.v[0] * 1.4, tg.p[1] + tg.v[1] * 1.4];
          vT = sp + 6;
        } else if (pd < 10 && sp > 8 && (P[0] - tg.p[0]) * tf[0] + (P[1] - tg.p[1]) * tf[1] < 0) {
          const side = Math.sign((P[0] - tg.p[0]) * -tf[1] + (P[1] - tg.p[1]) * tf[0]) || 1;
          aim = [tg.p[0] - tf[0] * 1.8 - tf[1] * side * 0.9, tg.p[1] - tf[1] * 1.8 + tf[0] * side * 0.9];
          vT = sp + 3;
        } else {
          const lead = clamp(pd / 30, 0.2, 1);
          aim = [tg.p[0] + tg.v[0] * lead, tg.p[1] + tg.v[1] * lead];
          vT = pd < 15 ? sp + 4 : 36;
        }
      }
    } else if (u.mode === 'search' && this.searchBuilding) {
      goal = this.searchBuilding.door;
      vT = dist(P, goal) < 40 ? 6 : 22;
    } else if (u.mode === 'search' && this.searchC) {
      const zc = this.searchC;
      if (dist(P, zc) > this.searchR) {
        // responding: lights and siren to the scene
        goal = zc;
        vT = 30;
      } else {
        if (!u.searchAt || dist(P, u.searchAt) < 14) u.searchAt = this.searchPoint();
        goal = u.searchAt ?? zc;
        vT = 13;
      }
    } else {
      // leaving: drive off along the roads, away from the player
      if (!u.searchAt || dist(P, u.searchAt) < 20) {
        const away: Vec = tg ? [P[0] + (P[0] - tg.p[0]) * 3, P[1] + (P[1] - tg.p[1]) * 3] : [P[0] + fwd[0] * 300, P[1] + fwd[1] * 300];
        u.searchAt = away;
      }
      goal = u.searchAt;
      vT = 14;
    }
    if (!aim) {
      // follow a route along the roads
      u.routeT -= dt;
      if (!u.route || u.routeT <= 0 || !u.routeGoal || dist(u.routeGoal, goal) > 20) this.plan(u, P, ang, goal);
      const r = u.route;
      if (r && r.length) {
        while (u.routeI < r.length - 1 && (dist(P, r[u.routeI]) < 8 || (r[u.routeI][0] - P[0]) * fwd[0] + (r[u.routeI][1] - P[1]) * fwd[1] < -2)) u.routeI++;
        const L = clamp(5 + Math.abs(vl) * 0.5, 7, 24);
        let i = u.routeI, acc = dist(P, r[i]);
        while (i < r.length - 1 && acc < L) (acc += dist(r[i], r[i + 1])), i++;
        aim = r[i];
        // slow for the bend coming up
        let j = u.routeI, far = 0;
        while (j < r.length - 1 && far < 28) (far += dist(r[j], r[j + 1])), j++;
        const a1 = Math.atan2(r[Math.min(u.routeI + 1, r.length - 1)][1] - r[u.routeI][1], r[Math.min(u.routeI + 1, r.length - 1)][0] - r[u.routeI][0]);
        const a2 = j > 0 ? Math.atan2(r[j][1] - r[j - 1][1], r[j][0] - r[j - 1][0]) : a1;
        const bend = Math.abs(wrap(a2 - a1));
        vT = Math.min(vT, 9 + 30 * Math.max(0, 1 - bend / 1.3));
        if (u.routeI >= r.length - 1 && dist(P, goal) < 25) aim = goal;
      } else aim = goal;
    }
    // steer the front axle at the aim point (as traffic does)
    const front: Vec = [P[0] + fwd[0] * m.axles.front, P[1] + fwd[1] * m.axles.front];
    const dx = aim[0] - front[0], dy = aim[1] - front[1];
    const lx = dx * fwd[0] + dy * fwd[1];
    const ly = -dx * fwd[1] + dy * fwd[0];
    const delta = Math.atan2(ly, Math.max(0.5, lx));
    const lock = m.handling.steerLock / (1 + Math.abs(vl) / 22);
    c.steer = clamp((delta * 1.15) / lock, -1, 1);
    // a sharp turn needs a slower car
    const turn = Math.abs(Math.atan2(ly, lx));
    if (turn > 0.5) vT = Math.min(vT, 6 + 22 * Math.max(0, 1 - (turn - 0.5) / 1.2));
    if (lx < 0 && Math.hypot(dx, dy) < 12) vT = Math.min(vT, 5);
    const err = vT - vl;
    if (vT < 0.3 && Math.abs(vl) < 1) {
      c.throttle = 0;
      c.brake = 1;
      c.handbrake = true;
    } else if (err > 0) {
      c.throttle = clamp(0.2 + err * 0.35, 0, 1);
      c.brake = 0;
      c.handbrake = false;
    } else {
      c.throttle = 0;
      c.brake = -err > 0.6 ? clamp(-err * 0.3, 0, 1) : 0;
      c.handbrake = false;
    }
    // stuck against something: back up
    if (c.throttle > 0.3 && Math.abs(vl) < 0.8) u.stuckT += dt;
    else u.stuckT = Math.max(0, u.stuckT - dt);
    if (u.stuckT > 1.6) (u.stuckT = 0), (u.revT = 1.3), (u.route = null);
  }

  private plan(u: Unit, P: Vec, ang: number, goal: Vec): void {
    const g = this.game.traffic!.graph;
    u.routeT = 2.5;
    u.routeGoal = goal;
    u.routeI = 0;
    const from = g.nearest(P, ang, 25, this.game.levels.of(u.car));
    const to = g.nearest(goal, undefined, 60);
    if (!from || !to) {
      u.route = null;
      return;
    }
    const r = g.route(from, to);
    u.route = r ? r.flat() : null;
    if (u.route) u.route.push(goal);
  }

  /** A random spot on a road inside the search zone. */
  private searchPoint(): Vec | null {
    const c = this.searchC;
    if (!c) return null;
    const R = this.searchR;
    const lanes = this.game.traffic!.graph.lanesNear(c, R);
    for (let i = 0; i < 12; i++) {
      const l = lanes[Math.floor(Math.random() * lanes.length)];
      if (!l) break;
      const p = l.line.at(Math.random() * l.line.length).p;
      if (dist(p, c) < R) return p;
    }
    return c;
  }

  private dismount(u: Unit): void {
    const { ecs } = this.game;
    const v = ecs.get(u.car, 'vehicle');
    const t = ecs.get(u.car, 'transform');
    if (!v || !t) return;
    const side: Vec = [-Math.sin(t.angle), Math.cos(t.angle)];
    let i = 0;
    for (const k of u.cops) {
      if (k.state !== 'car') continue;
      const s = i % 2 ? 1 : -1;
      const back = Math.floor(i / 2) * -1.6;
      const x = t.x + side[0] * s * (v.model.width / 2 + 0.6) + Math.cos(t.angle) * back;
      const y = t.y + side[1] * s * (v.model.width / 2 + 0.6) + Math.sin(t.angle) * back;
      unseatNpc(this.game, k.e, x, y, t.angle + (s * Math.PI) / 2);
      ecs.req(k.e, 'npc').mode = 'ped';
      v.occupants.delete(k.e);
      k.state = 'foot';
      k.t = 0;
      i++;
    }
    if (i) {
      v.driver = null;
      v.doorGoal = v.doorGoal.map((g, j) => (j < i ? 0.7 : g));
    }
  }

  private board(k: Cop): void {
    const { ecs } = this.game;
    const v = ecs.get(k.unit.car, 'vehicle');
    if (!v) return;
    seatNpc(this.game, k.e);
    v.occupants.add(k.e);
    k.state = 'car';
    const c = ecs.req(k.e, 'character');
    c.aim = false;
    c.crouch = false;
    if (v.driver === null) v.driver = k.e;
    if (k.unit.cops.every((q) => q.state !== 'foot' && q.state !== 'board')) v.doorGoal = v.doorGoal.map(() => 0);
  }

  private stepCop(k: Cop, tg: Target | null, dt: number): void {
    if (k.state === 'car') return;
    const { ecs } = this.game;
    k.t += dt;
    const n = ecs.get(k.e, 'npc');
    const c = ecs.get(k.e, 'character');
    const t = ecs.get(k.e, 'transform');
    if (!n || !c || !t) return;
    n.mode = 'ped';
    const P: Vec = [t.x, t.y];
    if (k.state === 'dead') {
      n.gx = n.gy = 0;
      const b = ecs.get(k.e, 'body');
      if (b?.isActive() && k.t > 0.8) b.setActive(false);
      return;
    }
    const ct = ecs.get(k.unit.car, 'transform');
    const carV = ecs.get(k.unit.car, 'vehicle');
    const carOk = !!ct && !!carV && !carV.burnt && carV.engine > 0;
    // back to the car: the suspect drove off, or the chase is over
    const leaving = k.unit.mode === 'leave' || !tg;
    const chaseOff = tg && tg.car !== null && tg.speed > 6 && dist(P, tg.p) > 18 && k.unit.mode !== 'block';
    if (carOk && (leaving || chaseOff)) k.state = 'board';
    else if (k.state === 'board') k.state = 'foot';
    if (k.state === 'board' && ct) {
      const d = dist(P, [ct.x, ct.y]);
      if (d < 2.8) return this.board(k);
      const dir = this.game.walker.toward(k.e, P, [ct.x, ct.y], dt, 2.4) ?? [0, 0];
      n.gx = dir[0] * c.runSpeed;
      n.gy = dir[1] * c.runSpeed;
      n.face = Math.atan2(dir[1], dir[0]);
      c.aim = false;
      return;
    }
    if (!tg) {
      n.gx = n.gy = 0;
      return;
    }
    // the suspect is on another floor of a building: in at the door, up (or down) the stairs.
    // Only the suspect's floor exists, so the climb happens out of sight and they step out onto
    // the stair landing of that floor.
    const im = this.game.interiors;
    const cur = im?.current;
    const body = ecs.get(k.e, 'body');
    if (!cur && (c.level ?? 0) !== 0) c.level = 0;
    if (cur && !cur.onRoof && tg.car === null && (c.level ?? 0) !== cur.level && body) {
      const doors = this.game.peds?.graph.doors.filter((d) => d.b.id === cur.b.id && d.kind !== 'garage') ?? [];
      let door = doors[0];
      for (const d of doors) if (dist(d.out, P) < dist(door.out, P)) door = d;
      const st = im!.stairsToward(cur, P, c.level ?? 0);
      const inside = pointInPoly(P, cur.b.poly);
      if (st && (inside || (door && dist(door.out, P) < 1.6) || k.climbT !== undefined)) {
        c.aim = false;
        n.gx = n.gy = 0;
        if (k.climbT === undefined) k.climbT = dist(P, st.p) / c.runSpeed + 2.2 * Math.abs(cur.level - (c.level ?? 0));
        if (body.isActive()) body.setActive(false);
        k.climbT -= dt;
        if (k.climbT <= 0) {
          k.climbT = undefined;
          c.level = cur.level;
          body.setPosition({ x: st.landing[0], y: st.landing[1] });
          t.x = t.px = st.landing[0];
          t.y = t.py = st.landing[1];
          body.setActive(true);
        }
        return;
      }
      if (door) {
        const dir = this.game.walker.toward(k.e, P, door.out, dt, 1.2) ?? [0, 0];
        n.gx = dir[0] * c.runSpeed;
        n.gy = dir[1] * c.runSpeed;
        n.face = Math.atan2(dir[1], dir[0]);
        c.aim = false;
        return;
      }
    }
    if (k.climbT !== undefined) {
      // the suspect left before they got there
      k.climbT = undefined;
      c.level = cur?.level ?? 0;
      if (body && !body.isActive()) body.setActive(true);
    }
    const f = k.fighter;
    f.target = tg.e;
    const lethal = this.lethal(tg);
    f.hold = !lethal;
    const d = dist(P, tg.p);
    if (lethal) {
      const r = fightStep(this.game, f, dt, c.runSpeed, c.walkSpeed);
      if (!r.sees && !f.lastSeen && this.lastKnown) {
        // nobody in sight: search on foot around the last known position, or room by room
        const goal = this.sweepPoint(k, P, dt) ?? this.lastKnown;
        const dir = this.game.walker.toward(k.e, P, goal, dt, goal === this.lastKnown ? 3 : 0.8) ?? [0, 0];
        n.gx = dir[0] * c.runSpeed;
        n.gy = dir[1] * c.runSpeed;
        n.face = Math.atan2(n.gy, n.gx);
      } else {
        n.gx = r.vx;
        n.gy = r.vy;
        n.face = r.face;
      }
      return;
    }
    // arrest: close in, gun drawn but not firing; run them down if they flee
    c.crouch = false;
    const armed = this.game.combat?.playerArmed() ?? false;
    c.aim = (armed || tg.handsUp || this.stars >= 2) && d < 25 && d > 2.5;
    const reach = tg.car !== null ? 2.6 : 1.0;
    const sp = d > 6 ? c.runSpeed * (tg.speed > 3 ? 1.35 : 1) : d > reach ? c.walkSpeed * 1.4 : 0;
    // round cars, walls and furniture, in through the door
    const dir = sp > 0 ? this.game.walker.toward(k.e, P, tg.p, dt, reach) : null;
    n.gx = dir ? dir[0] * sp : 0;
    n.gy = dir ? dir[1] * sp : 0;
    n.face = Math.atan2(tg.p[1] - P[1], tg.p[0] - P[0]);
  }

  /**
   * The next room an officer checks while searching the building the suspect was last seen in:
   * room centres on the floor being searched, the nearest unvisited first, with a little randomness
   * so a team spreads out. Null when there is no building search.
   */
  private sweepPoint(k: Cop, P: Vec, dt: number): Vec | null {
    const bld = this.searchBuilding;
    const cur = this.game.interiors?.current;
    if (!bld || !cur || cur.b.id !== bld.id) return null;
    k.sweepT = (k.sweepT ?? 0) - dt;
    if (!k.sweep || dist(P, k.sweep) < 1.2 || k.sweepT <= 0) {
      const rooms = cur.plan.rooms.filter((r) => r.kind !== 'stairs' && r.kind !== 'elevator' && r.kind !== 'roof');
      if (!rooms.length) return null;
      const pts = rooms.map((r) => toWorldPt(cur.plan.frame, [(r.r[0] + r.r[2]) / 2, (r.r[1] + r.r[3]) / 2]));
      // weight toward rooms near the last known position, never the room they are in now
      const cand = pts.filter((p) => dist(p, P) > 2.5);
      const lk = this.lastKnown ?? P;
      cand.sort((a, b) => dist(a, lk) + Math.random() * 14 - (dist(b, lk) + Math.random() * 14));
      k.sweep = cand[0] ?? pts[0];
      k.sweepT = 14;
    }
    return k.sweep;
  }

  private dropUnit(u: Unit, despawn: boolean): void {
    const { ecs } = this.game;
    const i = this.units.indexOf(u);
    if (i >= 0) this.units.splice(i, 1);
    for (const k of u.cops) if (k.state !== 'car' && ecs.alive.has(k.e)) ecs.destroy(k.e);
    if (despawn && ecs.alive.has(u.car)) this.game.vehicles?.despawn(u.car);
    if (u.block) u.block.units = u.block.units.filter((q) => q !== u);
  }

  // --- arrest -------------------------------------------------------------------------------------

  private arrestCheck(tg: Target, dt: number): void {
    const { ecs } = this.game;
    const lethal = this.lethal(tg);
    let near = 99;
    for (const u of this.units)
      for (const k of u.cops) {
        if (k.state !== 'foot') continue;
        const t = ecs.get(k.e, 'transform');
        if ((ecs.get(k.e, 'character')?.level ?? 0) !== (ecs.get(tg.e, 'character')?.level ?? 0)) continue;
        if (t) near = Math.min(near, dist([t.x, t.y], tg.p));
      }
    const reach = tg.car !== null ? 3.4 : 1.7;
    const rig = ecs.get(tg.e, 'rig');
    const slow = tg.speed < (tg.car !== null ? 1 : 1.6) || tg.handsUp || !!rig?.fallen;
    if (near < reach && slow && (!lethal || tg.handsUp)) this.arrestT += dt;
    else this.arrestT = Math.max(0, this.arrestT - dt * 1.5);
    // a cop catching a running suspect tackles them
    this.tackleT -= dt;
    if (!lethal && tg.car === null && near < 1.2 && tg.speed > 2.5 && this.tackleT <= 0) {
      this.tackleT = 1;
      if (Math.random() < 0.45) {
        rig?.fall(1.6);
        this.game.camera.shake(0.25);
      }
    }
    const need = tg.handsUp ? 1.2 : 2.2;
    if (this.arrestT >= need) {
      this.arrestT = 0;
      const surrender = tg.handsUp;
      this.say(this.anyCall(), surrender ? 'Suspect has surrendered. In custody.' : 'Suspect in custody.');
      respawn(this.game, surrender ? 'surrender' : 'arrest');
    }
  }

  /** 0..1 progress of the arrest in progress (for the HUD). */
  get arrestK(): number {
    return clamp(this.arrestT / 2.2, 0, 1);
  }

  // --- roadblocks -----------------------------------------------------------------------------------

  private tryRoadblock(tg: Target): boolean {
    const game = this.game;
    const g = game.traffic!.graph;
    const geo = game.map!.geo;
    const n = g.nearest(tg.p, Math.atan2(tg.v[1], tg.v[0]), 12);
    if (!n) return false;
    let lane: Lane = n.lane;
    let s = n.s + clamp(tg.speed * 4.5, 90, 150);
    for (let hop = 0; hop < 5 && s > lane.line.length - 6; hop++) {
      s -= lane.line.length;
      const out = geo.lanes.next.get(lane.id) ?? [];
      const dirEnd = lane.line.at(lane.line.length).t;
      let best: { to: string; len: number } | null = null;
      let bestDot = -2;
      for (const cn of out) {
        const l2 = g.lane(cn.to);
        if (!l2) continue;
        const t2 = l2.line.at(0).t;
        const dot = t2[0] * dirEnd[0] + t2[1] * dirEnd[1];
        if (dot > bestDot) (bestDot = dot), (best = { to: cn.to, len: cn.line.length });
      }
      if (!best) return false;
      s -= best.len;
      lane = g.lane(best.to)!;
      if (s < 6) s = 6;
    }
    if (s > lane.line.length - 6 || lane.line.length < 30) return false;
    const { p, t } = lane.line.at(s);
    const view = game.camera.viewRect(15);
    if (p[0] > view.x0 && p[0] < view.x1 && p[1] > view.y0 && p[1] < view.y1) return false;
    const sibs = g.siblings(lane);
    const spots = sibs.map((l) => l.line.at(l.line.project(p).s).p);
    const norm: Vec = [-t[1], t[0]];
    const offs = spots.map((q) => (q[0] - p[0]) * norm[0] + (q[1] - p[1]) * norm[1]);
    const lo = Math.min(...offs) - 2, hi = Math.max(...offs) + 2;
    if (game.vehicles!.vehicleNear(p[0], p[1], 6).length) return false;
    const block: Roadblock = {
      p, t, strip: [[0, 0], [0, 0]], view: new Graphics(), units: [], hit: false, age: 0,
    };
    // cars across the lanes, nose to tail at an angle
    const count = Math.max(1, Math.min(4, Math.ceil((hi - lo) / 4.2)));
    for (let i = 0; i < count; i++) {
      const o = lo + ((i + 0.5) * (hi - lo)) / count;
      const at: Vec = [p[0] + norm[0] * o, p[1] + norm[1] * o];
      const ang = Math.atan2(t[1], t[0]) + Math.PI / 2 + (i % 2 ? 0.45 : -0.45);
      const u = this.makeUnit(this.stars >= 5 && i === 0 && game.vehicles!.models.has('van') ? 'van' : 'police', at, ang, this.stars >= 5 && i === 0, 1);
      u.mode = 'block';
      u.block = block;
      block.units.push(u);
      this.dismount(u);
      // the officer stands behind the car
      for (const k of u.cops) {
        const b = game.ecs.req(k.e, 'body');
        b.setPosition({ x: at[0] + t[0] * 3.2 + norm[0] * (i % 2 ? 1 : -1), y: at[1] + t[1] * 3.2 + norm[1] * (i % 2 ? 1 : -1) });
      }
    }
    // spike strip in front of it
    const sp: Vec = [p[0] - t[0] * 16, p[1] - t[1] * 16];
    block.strip = [
      [sp[0] + norm[0] * (lo + 0.5), sp[1] + norm[1] * (lo + 0.5)],
      [sp[0] + norm[0] * (hi - 0.5), sp[1] + norm[1] * (hi - 0.5)],
    ];
    const gfx = block.view;
    const [a, b] = block.strip;
    const len = dist(a, b);
    gfx.position.set(a[0], a[1]);
    gfx.rotation = Math.atan2(b[1] - a[1], b[0] - a[0]);
    gfx.rect(0, -0.16, len, 0.32).fill({ color: 0x1b1c1f });
    for (let x = 0.15; x < len - 0.1; x += 0.3) gfx.poly([x, -0.16, x + 0.12, -0.36, x + 0.24, -0.16]).fill({ color: 0xa9adb3 }).poly([x, 0.16, x + 0.12, 0.36, x + 0.24, 0.16]).fill({ color: 0xa9adb3 });
    gfx.zIndex = 6;
    game.objectLayer.addChild(gfx);
    this.blocks.push(block);
    this.say(this.anyCall(), `Roadblock and spike strip set up${this.street(p) ? ` on ${this.street(p)}` : ''}.`);
    return true;
  }

  private stepBlocks(tg: Target | null, dt: number): void {
    const { ecs } = this.game;
    for (const bl of [...this.blocks]) {
      bl.age += dt;
      // spikes: pop every tyre that rolls over the strip (not police cars)
      const [a, b] = bl.strip;
      const mid: Vec = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      for (const e of this.game.vehicles!.vehicleNear(mid[0], mid[1], dist(a, b) / 2 + 4)) {
        const v = ecs.get(e, 'vehicle');
        const t = ecs.get(e, 'transform');
        if (!v || !t || v.model.lightbar) continue;
        const ca = Math.cos(t.angle), sa = Math.sin(t.angle);
        v.sim.wheels.forEach((w, i) => {
          if (w.popped) return;
          const wp: Vec = [t.x + w.pos[0] * ca - w.pos[1] * sa, t.y + w.pos[0] * sa + w.pos[1] * ca];
          if (segDist(wp, a, b) < 0.42) {
            w.popped = true;
            v.rig.popped[i] = true;
            this.game.vehicles!.audio.tick('impact', wp[0], wp[1]);
            if (!bl.hit && tg?.car === e) {
              bl.hit = true;
              this.say(bl.units[0]?.call ?? 'Dispatch', 'Spikes got him! Tyres are out.');
            }
          }
        });
      }
      // the chase has passed (or ended): the cars rejoin it and the strip is picked up
      const passed = tg ? (tg.p[0] - bl.p[0]) * bl.t[0] + (tg.p[1] - bl.p[1]) * bl.t[1] > 40 : true;
      const far = tg ? dist(tg.p, bl.p) > 240 : true;
      if (this.stars < 3 || far || (passed && bl.age > 4) || bl.age > 120) {
        for (const u of bl.units) {
          u.mode = this.stars > 0 ? 'pursue' : 'leave';
          u.block = undefined;
        }
        bl.view.destroy();
        this.blocks.splice(this.blocks.indexOf(bl), 1);
      }
    }
  }

  // --- helicopter -----------------------------------------------------------------------------------

  private spawnHeli(tg: Target): void {
    const game = this.game;
    const a = Math.random() * Math.PI * 2;
    const p: Vec = [tg.p[0] + Math.cos(a) * 170, tg.p[1] + Math.sin(a) * 170];
    const view = new Container();
    const tex = game.map?.art.sprite('veh_heli_body');
    const shadow = new Container();
    if (tex) {
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      s.scale.set(11.5 / tex.width);
      view.addChild(s);
      const sh = new Sprite(tex);
      sh.anchor.set(0.5);
      sh.scale.set(11.5 / tex.width);
      sh.tint = 0x000000;
      sh.alpha = 0.28;
      shadow.addChild(sh);
    } else {
      const g = new Graphics().ellipse(1.5, 0, 3, 1.4).fill(0x1d2a44).rect(-5.5, -0.25, 6, 0.5).fill(0x1d2a44);
      view.addChild(g);
      shadow.addChild(new Graphics().ellipse(1.5, 0, 3, 1.4).fill({ color: 0, alpha: 0.28 }));
    }
    const rotor = new Graphics();
    rotor.circle(0, 0, 5.4).fill({ color: 0x111111, alpha: 0.07 });
    for (let i = 0; i < 4; i++) {
      const g = new Graphics().roundRect(0, -0.14, 5.3, 0.28, 0.1).fill({ color: 0x15171b, alpha: 0.55 });
      g.rotation = (i * Math.PI) / 2;
      rotor.addChild(g);
    }
    rotor.position.set(0.9, 0);
    view.addChild(rotor);
    view.zIndex = 70;
    shadow.zIndex = 7;
    const beam = new Graphics();
    beam.circle(0, 0, 10).fill({ color: 0xfff6d8, alpha: 0.12 }).circle(0, 0, 6.5).fill({ color: 0xfff6d8, alpha: 0.14 }).circle(0, 0, 3.5).fill({ color: 0xffffff, alpha: 0.12 });
    beam.blendMode = 'add';
    beam.zIndex = 27;
    game.objectLayer.addChild(shadow, beam, view);
    this.heli = { p, v: [0, 0], angle: a + Math.PI, light: tg.p, leaving: false, view, rotor, shadow, beam, spin: 0 };
    this.say('Air 1', 'Air 1 on scene. Searchlight on.');
  }

  private stepHeli(tg: Target | null, dt: number): void {
    const h = this.heli;
    if (!h) return;
    if (this.stars < 4) h.leaving = true;
    let goal: Vec;
    if (h.leaving || !tg) {
      goal = [h.p[0] + Math.cos(h.angle) * 400, h.p[1] + Math.sin(h.angle) * 400];
      const view = this.game.camera.viewRect(30);
      if (h.p[0] < view.x0 || h.p[0] > view.x1 || h.p[1] < view.y0 || h.p[1] > view.y1) {
        const anyTg = tg ? dist(h.p, tg.p) : 999;
        if (anyTg > 200) return this.removeHeli();
      }
    } else if (this.seenT < 2) goal = [tg.p[0] + tg.v[0] * 0.8, tg.p[1] + tg.v[1] * 0.8];
    else {
      const c = this.searchC ?? tg.p;
      const R = this.searchR * 0.55;
      goal = [c[0] + Math.cos(this.time * 0.22) * R, c[1] + Math.sin(this.time * 0.22) * R];
    }
    // fly: accelerate toward the goal, top speed ~40 m/s
    const dx = goal[0] - h.p[0], dy = goal[1] - h.p[1];
    const d = Math.hypot(dx, dy) || 1;
    const want = Math.min(40, d * 0.8);
    const ax = ((dx / d) * want - h.v[0]) * 1.2, ay = ((dy / d) * want - h.v[1]) * 1.2;
    h.v[0] += ax * dt;
    h.v[1] += ay * dt;
    h.p = [h.p[0] + h.v[0] * dt, h.p[1] + h.v[1] * dt];
    const sp = Math.hypot(h.v[0], h.v[1]);
    if (sp > 2) h.angle += wrap(Math.atan2(h.v[1], h.v[0]) - h.angle) * Math.min(1, dt * 1.5);
    // the searchlight: locked on when they see the player, sweeping otherwise
    let lg: Vec;
    if (tg && this.seenT < 2 && !h.leaving) lg = tg.p;
    else {
      const c = this.searchC ?? h.p;
      const R = this.searchR * 0.7;
      lg = [c[0] + Math.cos(this.time * 0.7) * R * Math.sin(this.time * 0.31), c[1] + Math.sin(this.time * 1.1) * R * 0.8];
    }
    const k = 1 - Math.exp(-(tg && this.seenT < 2 ? 4 : 1.2) * dt);
    h.light = [h.light[0] + (lg[0] - h.light[0]) * k, h.light[1] + (lg[1] - h.light[1]) * k];
    const off = dist(h.light, h.p);
    if (off > 45) h.light = [h.p[0] + ((h.light[0] - h.p[0]) / off) * 45, h.p[1] + ((h.light[1] - h.p[1]) / off) * 45];
  }

  private removeHeli(): void {
    const h = this.heli;
    if (!h) return;
    h.view.destroy({ children: true });
    h.shadow.destroy({ children: true });
    h.beam.destroy();
    this.heli = null;
    this.game.vehicles?.audio.setRotor(null);
  }

  // --- frame update -------------------------------------------------------------------------------

  update(dt: number): void {
    const h = this.heli;
    if (h) {
      h.spin += dt * 38;
      h.view.position.set(h.p[0], h.p[1]);
      h.view.rotation = h.angle;
      h.rotor.rotation = h.spin;
      h.shadow.position.set(h.p[0] + 7, h.p[1] + 10);
      h.shadow.rotation = h.angle;
      h.beam.position.set(h.light[0], h.light[1]);
      const hour = (this.game.peds?.clock.minutes ?? 720) / 60;
      const night = hour < 6.5 || hour > 19.5;
      h.beam.alpha = night ? 1 : 0.55;
      this.game.vehicles?.audio.setRotor({ x: h.p[0], y: h.p[1] });
    }
    this.offerRespray();
    // radio lines fade after a while
    const now = this.time;
    const keep = this.radio.filter((r) => now - r.t < 9);
    if (keep.length !== this.radio.length) {
      this.radio = keep;
      uiStore.set({ radio: [...keep] });
    }
    const key = this.stars > 0 ? `${this.stars}|${this.searching}|${Math.round(this.arrestK * 20)}` : '';
    if (key !== this.hudKey) {
      this.hudKey = key;
      uiStore.set({ wanted: this.stars > 0 ? { stars: this.stars, search: this.searching, arrest: this.arrestK } : null });
    }
  }

  /** Respray at a garage or workshop door: new paint, and an unseen suspect gets away. */
  private offerRespray(): void {
    const game = this.game;
    const bd = game.vehicles?.boarding;
    if (!bd?.driving || bd.vehicle === null || bd.phase !== 'driving') return;
    const v = game.ecs.get(bd.vehicle, 'vehicle');
    const t = game.ecs.get(bd.vehicle, 'transform');
    if (!v || !t || !v.model.paint || v.speed > 2) return;
    const doors = game.peds?.graph.doors ?? [];
    for (const d of doors) {
      if (d.b.type !== 'garage' && d.b.type !== 'workshop') continue;
      if (d.b.id === game.economy?.homeId) continue;
      const dd = Math.hypot(d.out[0] - t.x, d.out[1] - t.y);
      if (dd > 8) continue;
      const car = bd.vehicle;
      game.interactions.offer({
        id: `respray-${d.b.id}`,
        label: 'Respray ($250)',
        button: 'interact2',
        dist: dd,
        run: () => {
          if (this.stars > 0 && this.seenT < 3) return game.interactions.toast('Not with the police watching');
          if (cashCarried() < 250) return game.interactions.toast('A respray costs $250 in cash');
          payCash(250);
          const pool = (v.model.colors ?? DEFAULT_COLORS).filter((c) => c !== v.color);
          const col = pool[Math.floor(Math.random() * pool.length)] ?? 0x8c9097;
          v.color = col;
          v.view.setColor(col);
          game.vehicles?.audio.tick('reload', t.x, t.y);
          if (this.stars > 0) {
            this.standDown('respray');
            game.interactions.toast('Fresh paint: the police lost track of you');
          } else {
            this.heat = 0; // a new look: any lingering heat is gone too
            game.interactions.toast(`Resprayed ${colorName(col)}`);
          }
          if (car === this.descCar) this.descCar = null;
        },
      });
      return;
    }
  }

  // --- ending a chase -------------------------------------------------------------------------------

  /** The police give up (evaded or resprayed): units drive off, the helicopter leaves. */
  private standDown(why: 'lost' | 'respray'): void {
    this.stars = 0;
    this.heat = 0;
    this.recent.clear();
    this.hitCops.clear();
    this.lastKnown = null;
    this.zone = null;
    this.seenT = 99;
    this.lostT = 0;
    this.arrestT = 0;
    this.pending = [];
    for (const u of this.units) u.mode = 'leave';
    if (this.heli) this.heli.leaving = true;
    this.say('Dispatch', why === 'respray' ? 'All units, no sign of the vehicle. Code 4.' : 'All units, suspect lost. Code 4, resume patrol.');
    this.game.interactions.toast('You lost the police');
  }

  /** Immediate reset (arrest, hospital): every unit is removed. */
  clear(): void {
    this.stars = 0;
    this.heat = 0;
    this.recent.clear();
    this.hitCops.clear();
    this.lastKnown = null;
    this.zone = null;
    this.seenT = 99;
    this.lostT = 0;
    this.arrestT = 0;
    this.pending = [];
    for (const u of [...this.units]) this.dropUnit(u, true);
    for (const bl of this.blocks) bl.view.destroy();
    this.blocks = [];
    this.removeHeli();
    this.radio = [];
    this.hudKey = '';
    uiStore.set({ wanted: null, radio: [] });
  }

  // --- radio ----------------------------------------------------------------------------------------

  private say(who: string, text: string): void {
    if (this.radio.some((r) => r.text === text && this.time - r.t < 6)) return;
    this.radio.push({ id: ++this.radioN, who, text, t: this.time });
    if (this.radio.length > 4) this.radio.shift();
    uiStore.set({ radio: [...this.radio] });
  }

  private anyCall(): string {
    const u = this.units.find((q) => q.mode !== 'leave');
    return u?.call ?? 'Dispatch';
  }

  private street(p: Vec): string {
    const g = this.game.traffic?.graph;
    const n = g?.nearest(p, undefined, 40);
    if (!n) return '';
    return this.game.map?.geo.roads.get(n.lane.road)?.road.name ?? '';
  }

  private carDesc(e: Entity): string {
    const v = this.game.ecs.get(e, 'vehicle');
    if (!v) return 'vehicle';
    return `${v.model.paint ? colorName(v.color) + ' ' : ''}${v.model.name}`;
  }

  /** Debug and tests: set the wanted level directly. */
  setWanted(stars: number): void {
    const tg = this.target();
    if (!tg) return;
    if (stars <= 0) return this.standDown('lost');
    this.heat = STAR_HEAT[Math.min(5, stars)] + 0.5;
    const was = this.stars;
    this.stars = Math.min(5, stars);
    this.riseT = this.time;
    this.lastKnown = tg.p;
    this.descCar = tg.car;
    this.seenT = 0;
    if (was === 0) this.say('Dispatch', `All units, suspect wanted${this.street(tg.p) ? ` near ${this.street(tg.p)}` : ''}.`);
  }
}

function inPoly(p: Vec, poly: Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segDist(p: Vec, a: Vec, b: Vec): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy || 1;
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L, 0, 1);
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}

function compass(a: number): string {
  // screen y points down: north is -y
  const deg = ((a * 180) / Math.PI + 450) % 360; // 0 = north
  return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(deg / 45) % 8];
}

function colorName(c: number): string {
  let best = 'grey', bd = Infinity;
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  for (const [k, name] of COLOR_NAMES) {
    const d = (r - ((k >> 16) & 255)) ** 2 + (g - ((k >> 8) & 255)) ** 2 + (b - (k & 255)) ** 2;
    if (d < bd) (bd = d), (best = name);
  }
  return best;
}
