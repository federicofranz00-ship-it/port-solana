import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import { modal } from '../crime/minigames';
import type { Vec } from '../map/types';
import { lerpAngle } from '../engine/units';
import { unseatNpc } from '../game/npc';
import type { VehicleManager } from './manager';
import { toLocal, toWorld, type Vehicle } from './vehicle';
import { inventory } from '../inventory/inventory';
import { STORAGE_NAME, storageDef, storageVerb } from '../inventory/storage';
import { teleport } from '../game/teleport';

/**
 * Getting in and out of cars, for the player.
 *
 * In: walk to the nearest door -> open it -> (carjack: drag the driver out) -> climb in -> close
 * the door -> drive. Out: stop -> open the driver door -> step out -> close it. Pressing exit at
 * speed bails out: the player dives out and rolls, the door is left swinging and the car rolls on.
 */
type Phase = 'none' | 'approach' | 'open' | 'jack' | 'enter' | 'close' | 'driving' | 'stopping' | 'exitOpen' | 'exitStep' | 'exitClose';

const BAIL_SPEED = 7; // m/s

export class Boarding {
  phase: Phase = 'none';
  vehicle: Entity | null = null;
  door = 0;
  private t = 0;
  private approachT = 0;

  constructor(
    private game: Game,
    private mgr: VehicleManager,
  ) {}

  /** The player is in (or getting in/out of) a car: on-foot control is off. */
  get busy(): boolean {
    return this.phase !== 'none';
  }
  get driving(): boolean {
    return this.phase === 'driving' || this.phase === 'stopping';
  }

  private get player(): Entity | undefined {
    return this.game.ecs.query('player', 'transform')[0];
  }

  private veh(): Vehicle | undefined {
    return this.vehicle !== null ? this.game.ecs.get(this.vehicle, 'vehicle') : undefined;
  }

  /** Door's outside standing point and the seat behind the driver door, in world space. */
  private points(e: Entity, door: number): { out: Vec; seat: Vec; angle: number } {
    const { ecs } = this.game;
    const v = ecs.req(e, 'vehicle');
    const t = ecs.req(e, 'transform');
    const d = v.model.doors[door];
    const xs = d.poly.map((p) => p[0]);
    const mid = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : d.hinge[0] - 0.15;
    // a bike is mounted from whichever side the player stands on
    let side = d.side;
    if (v.model.bike && this.player !== undefined) {
      const pt = ecs.req(this.player, 'transform');
      side = toLocal(t.x, t.y, t.angle, [pt.x, pt.y])[1] >= 0 ? 1 : -1;
    }
    let out = toWorld(t.x, t.y, t.angle, [mid + 0.15, side * (v.model.width / 2 + 0.5)]);
    const drv = v.model.doors[0];
    const seat = toWorld(t.x, t.y, t.angle, drv.seat ?? [0.1, -0.38]);
    if (v.model.boat) {
      // boats: stepped onto from the shore, and off onto it
      const pt = this.player !== undefined ? ecs.get(this.player, 'transform') : undefined;
      const from: Vec = this.driving || this.phase.startsWith('exit') || !pt ? seat : [pt.x, pt.y];
      out = this.shoreSpot(e, from) ?? out;
    }
    return { out, seat, angle: t.angle };
  }

  /** The dry spot beside a boat's hull nearest to `from` (within a couple of metres of it), if any. */
  shoreSpot(e: Entity, from: Vec): Vec | null {
    const { ecs } = this.game;
    const v = ecs.get(e, 'vehicle');
    const t = ecs.get(e, 'transform');
    if (!v || !t) return null;
    const L = v.model.length, W = v.model.width;
    let best: Vec | null = null, bd = Infinity;
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      for (const off of [0.7, 1.3, 2.1, 3]) {
        const p = toWorld(t.x, t.y, t.angle, [Math.cos(a) * (L / 2 + off), Math.sin(a) * (W / 2 + off)]);
        if (this.mgr.surface.kind(p[0], p[1]) === 'water') continue;
        // a little way onto the land, clear of the shore line
        const q = toWorld(t.x, t.y, t.angle, [Math.cos(a) * (L / 2 + off + 0.5), Math.sin(a) * (W / 2 + off + 0.5)]);
        if (this.mgr.surface.kind(q[0], q[1]) === 'water') break;
        const d = Math.hypot(q[0] - from[0], q[1] - from[1]);
        if (d < bd) (bd = d), (best = q);
        break;
      }
    }
    return best;
  }

  // --- on foot: what can the player do with nearby cars ------------------------------------

  private offers(): void {
    const { ecs } = this.game;
    const p = this.player;
    if (p === undefined) return;
    const pt = ecs.req(p, 'transform');
    const rig = ecs.get(p, 'rig');
    if (rig?.fallen) return;
    for (const e of this.mgr.vehicleNear(pt.x, pt.y, 7)) {
      const v = ecs.req(e, 'vehicle');
      if (v.burnt) continue;
      // nearest door
      let best = -1, bd = Infinity;
      v.model.doors.forEach((_, i) => {
        if (v.driver !== null && i !== 0) return; // someone at the wheel: go for the driver door
        const { out } = this.points(e, i);
        const d = Math.hypot(out[0] - pt.x, out[1] - pt.y);
        if (d < bd) (bd = d), (best = i);
      });
      if (best >= 0 && bd < 2.6) {
        const name = v.model.name;
        const picks = inventory.count('lockpick');
        if (v.locked && v.driver === null && picks > 0) {
          this.game.interactions.offer({
            id: `pick-${e}`,
            label: `Pick the lock (${picks} pick${picks > 1 ? 's' : ''})`,
            button: 'interact',
            dist: bd,
            run: () => this.pickLock(e, best),
          });
          this.game.interactions.offer({
            id: `break-${e}`,
            label: 'Smash the window',
            button: 'interact2',
            dist: bd,
            hold: 1.2,
            run: () => this.breakIn(e, best),
          });
        } else if (v.locked && v.driver === null)
          this.game.interactions.offer({
            id: `break-${e}`,
            label: `Break into the ${name}`,
            button: 'interact',
            dist: bd,
            hold: 1.2,
            run: () => this.breakIn(e, best),
          });
        else
          this.game.interactions.offer({
            id: `enter-${e}`,
            label: v.driver !== null ? `${v.model.bike ? 'Knock off' : v.model.boat ? 'Take over' : 'Carjack'} the ${name}` : `${v.model.bike ? 'Get on' : v.model.boat ? 'Board' : 'Get in'} the ${name}`,
            button: 'interact',
            dist: bd,
            run: () => this.start(e, best),
          });
      }
      if (v.locked) continue;
      // cargo: the trunk (or frunk, bed, top case) opens and then the inventory grid shows
      const t = ecs.req(e, 'transform');
      const front = toWorld(t.x, t.y, t.angle, [v.model.length / 2 + 0.5, 0]);
      const rear = toWorld(t.x, t.y, t.angle, [-v.model.length / 2 - 0.5, 0]);
      const df = Math.hypot(front[0] - pt.x, front[1] - pt.y), dr = Math.hypot(rear[0] - pt.x, rear[1] - pt.y);
      const sd = storageDef(v.model);
      const up = sd.at === 'frunk';
      const da = up ? df : dr;
      const lid = this.cargoLid(v);
      const open = inventory.container?.vehicle === e;
      if (v.storage && da < 1.8 && !open && this.pending?.e !== e)
        this.game.interactions.offer({ id: `cargo-${e}`, label: storageVerb(sd.at), button: 'interact2', dist: da, run: () => this.openCargo(e) });
      // the other lid shows the engine
      const engineLid = up ? (v.model.trunk ? 'trunk' : undefined) : v.model.hood ? 'hood' : undefined;
      const de = up ? dr : df;
      if (engineLid && engineLid !== lid && de < 1.6) {
        const k = engineLid === 'hood' ? 'hoodGoal' : 'trunkGoal';
        const what = up ? 'engine cover' : 'hood';
        this.game.interactions.offer({ id: `engine-${e}`, label: v[k] ? `Close the ${what}` : `Open the ${what}`, button: 'interact2', dist: de, run: () => (v[k] = v[k] ? 0 : 1) });
      }
    }
  }

  /** Which lid opens to reach the cargo (none for open beds and boxes). */
  private cargoLid(v: Vehicle): 'trunk' | 'hood' | undefined {
    const at = storageDef(v.model).at;
    if (at === 'frunk') return v.model.hood ? 'hood' : undefined;
    if (at === 'trunk' || at === 'cargo') return v.model.trunk ? 'trunk' : undefined;
    return undefined;
  }

  /** Waiting for a lid to swing open before the grid shows. */
  pending: { e: Entity; t: number } | null = null;

  private openCargo(e: Entity): void {
    const v = this.game.ecs.get(e, 'vehicle');
    if (!v?.storage) return;
    const lid = this.cargoLid(v);
    if (lid === 'trunk') v.trunkGoal = 1;
    else if (lid === 'hood') v.hoodGoal = 1;
    this.pending = { e, t: 0 };
    this.mgr.audio.hit('door', 0.4, 0, 0);
  }

  /** Per frame: show the grid once the lid is up; close it when the player walks off. */
  private cargoUpdate(dt: number): void {
    const { ecs } = this.game;
    const p = this.player;
    if (p === undefined) return;
    const pt = ecs.req(p, 'transform');
    if (this.pending) {
      const { e } = this.pending;
      const v = ecs.get(e, 'vehicle');
      const t = ecs.get(e, 'transform');
      this.pending.t += dt;
      if (!v?.storage || !t) {
        this.pending = null;
        return;
      }
      const lid = this.cargoLid(v);
      const k = lid === 'trunk' ? v.rig.trunk : lid === 'hood' ? v.rig.hood : 1;
      if (k > 0.85 || this.pending.t > 1.5) {
        const sd = storageDef(v.model);
        const at = toWorld(t.x, t.y, t.angle, [(sd.at === 'frunk' ? 1 : -1) * (v.model.length / 2 + 0.5), 0]);
        inventory.open({ grid: v.storage, title: `${v.model.name} · ${STORAGE_NAME[sd.at]}`, vehicle: e, lid, at });
        this.pending = null;
      }
    }
    const c = inventory.container;
    if (c?.vehicle !== undefined) {
      const t = ecs.get(c.vehicle, 'transform');
      const v = ecs.get(c.vehicle, 'vehicle');
      const sd = v && storageDef(v.model);
      const at = t && sd ? toWorld(t.x, t.y, t.angle, [(sd.at === 'frunk' ? 1 : -1) * (v.model.length / 2 + 0.5), 0]) : null;
      if (!at || Math.hypot(at[0] - pt.x, at[1] - pt.y) > 2.6 || (v && v.speed > 1.5)) inventory.close();
    }
  }

  /** Inventory closed with a car's cargo open: shut the lid. */
  closeCargoLid(e: Entity, lid?: 'trunk' | 'hood'): void {
    const v = this.game.ecs.get(e, 'vehicle');
    if (!v) return;
    if (lid === 'trunk') v.trunkGoal = 0;
    else if (lid === 'hood') v.hoodGoal = 0;
    this.mgr.audio.hit('door', 0.5, 0, 0);
  }

  /** Quiet way in: a lockpick (they snap now and then). No alarm. */
  private pickLock(e: Entity, door: number): void {
    const v = this.game.ecs.get(e, 'vehicle');
    if (!v) return;
    const hard = v.model.class === 'super' || v.model.class === 'sports' ? 0.8 : v.model.bike ? 0.1 : 0.4;
    this.game.crime?.pickLock(v.model.bike ? 1 : 2, hard, `Pick the ${v.model.name}'s lock`, () => {
      v.locked = false;
      this.mgr.audio.hit('door', 0.3, 0, 0);
      this.start(e, door);
    });
  }

  private breakIn(e: Entity, door: number): void {
    const v = this.game.ecs.get(e, 'vehicle');
    const t = this.game.ecs.get(e, 'transform');
    if (!v || !t) return;
    v.locked = false;
    v.windowBroken = true;
    v.alarm = 14;
    const { out } = this.points(e, door);
    this.game.peds?.crime('break_in', out, 1.5);
    this.mgr.effects.emit('glass', out[0], out[1], 0, 0, 18);
    this.mgr.audio.hit('glass', 1, out[0], out[1]);
    this.start(e, door);
  }

  private start(e: Entity, door: number): void {
    this.vehicle = e;
    this.door = door;
    this.phase = 'approach';
    this.approachT = 0;
    this.t = 0;
  }

  // --- fixed step: move the player through the sequence -------------------------------------

  fixed(dt: number): void {
    const { ecs } = this.game;
    const p = this.player;
    if (p === undefined || this.vehicle === null) return;
    const v = this.veh();
    if (!v) return this.reset();
    const body = ecs.req(p, 'body');
    const c = ecs.req(p, 'character');
    const { out, seat, angle } = this.points(this.vehicle, this.phase.startsWith('exit') ? 0 : this.door);
    if (this.phase === 'approach') {
      this.approachT += dt;
      const pos = body.getPosition();
      const dx = out[0] - pos.x, dy = out[1] - pos.y;
      const d = Math.hypot(dx, dy);
      const sp = Math.min(c.runSpeed, d * 6);
      body.setLinearVelocity({ x: (dx / (d || 1)) * sp, y: (dy / (d || 1)) * sp });
      c.facing = lerpAngle(c.facing, d > 0.3 ? Math.atan2(dy, dx) : angle + Math.PI / 2 * (v.model.doors[this.door].side === -1 ? 1 : -1), 1 - Math.exp(-14 * dt));
      c.moveState = sp > c.walkSpeed + 0.3 ? 'run' : sp > 0.2 ? 'walk' : 'idle';
      if (d < 0.25 || (this.approachT > 0.6 && d < 0.6)) {
        body.setLinearVelocity({ x: 0, y: 0 });
        this.phase = 'open';
        v.doorGoal[this.door] = 1;
        v.doorFree[this.door] = false;
        this.mgr.audio.hit('door', 0.6, out[0], out[1]);
      } else if (this.approachT > 3) this.reset();
      return;
    }
    if (this.phase === 'driving' || this.phase === 'stopping' || this.phase === 'enter' || this.phase === 'close' || this.phase === 'exitOpen') {
      // carried by the car
      const at = this.phase === 'enter' ? lerpV(out, seat, Math.min(1, this.t / 0.45)) : seat;
      body.setPosition({ x: at[0], y: at[1] });
      const tr = ecs.req(p, 'transform');
      tr.px = tr.x = at[0];
      tr.py = tr.y = at[1];
      if (this.phase !== 'enter') c.facing = angle;
    }
    if (this.phase === 'exitStep') {
      const at = lerpV(seat, out, Math.min(1, this.t / 0.4));
      body.setPosition({ x: at[0], y: at[1] });
    }
  }

  // --- per frame: timings, keys while driving --------------------------------------------

  update(dt: number): void {
    const { ecs, input } = this.game;
    this.cargoUpdate(dt);
    if (this.phase === 'none') {
      if (!inventory.visible && !modal.open) this.offers();
      return;
    }
    const p = this.player;
    const e = this.vehicle;
    const v = this.veh();
    if (p === undefined || e === null || !v) return this.reset();
    const view = ecs.req(p, 'view');
    const body = ecs.req(p, 'body');
    this.t += dt;
    const d = this.door;
    switch (this.phase) {
      case 'open':
        if (v.rig.doors[d] > 0.85) {
          this.t = 0;
          this.phase = v.driver !== null && v.driver !== p ? 'jack' : 'enter';
          if (this.phase === 'enter') body.setActive(false);
        }
        break;
      case 'jack': {
        // drag the driver out onto the road, then climb in
        if (this.t > 0.25 && v.driver !== null) {
          const drv = v.driver;
          const { out } = this.points(e, d);
          const t = ecs.req(e, 'transform');
          const side = v.model.doors[d].side;
          // off a boat the helmsman lands on the shore beside it
          const throwTo = v.model.boat ? out : toWorld(t.x, t.y, t.angle, [0, side * (v.model.width / 2 + 1.4)]);
          unseatNpc(this.game, drv, throwTo[0], throwTo[1], t.angle);
          ecs.get(drv, 'rig')?.fall(1.4);
          const npc = ecs.get(drv, 'npc');
          if (npc) (npc.mode = 'flee'), (npc.t = 10), (npc.from = p), (npc.heading = Math.atan2(throwTo[1] - out[1], throwTo[0] - out[0]));
          v.occupants.delete(drv);
          v.driver = null;
          this.mgr.audio.hit('thud', 0.7, throwTo[0], throwTo[1]);
        }
        if (this.t > 0.6) {
          this.t = 0;
          this.phase = 'enter';
          body.setActive(false);
        }
        break;
      }
      case 'enter': {
        const k = Math.min(1, this.t / 0.45);
        view.alpha = 1 - k;
        view.scale.set(v.model.bike ? 1 : 1 - k * 0.15);
        if (v.model.bike) view.alpha = 1;
        if (k >= 1) {
          view.visible = !!v.model.bike;
          view.alpha = 1;
          view.scale.set(1);
          v.driver = p;
          v.occupants.add(p);
          for (const o of ecs.query('vehicle')) ecs.req(o, 'vehicle').keep = false;
          v.keep = true;
          // keys in it (engine running, or the player's own car): it starts; otherwise hotwire it
          if (v.sim.engineOn || v.owned) v.hotwired = true;
          v.hotwire = !v.hotwired;
          v.sim.engineOn = !v.burnt && !v.hotwire;
          if (v.hotwire) this.game.interactions.toast('No keys. Press W to hotwire it.');
          v.alarm = 0;
          ecs.remove(p, 'cameraTarget');
          ecs.add(e, 'cameraTarget', true);
          v.doorGoal[d] = 0;
          this.phase = 'close';
          this.t = 0;
        }
        break;
      }
      case 'close':
        if (v.rig.doors[d] < 0.05) {
          this.mgr.audio.hit('door', 0.8, 0, 0);
          this.phase = 'driving';
          this.door = 0;
        }
        break;
      case 'driving':
      case 'stopping': {
        if (input.pressed('interact') && v.model.boat && !this.shoreSpot(e, this.points(e, 0).seat)) {
          this.game.interactions.toast('Bring it alongside the shore to get off.');
        } else if (input.pressed('interact')) {
          if (v.speed > BAIL_SPEED && !v.model.boat) this.eject(false);
          else if (this.phase === 'driving') (this.phase = 'stopping'), (this.t = 0);
          // pressing again while pulling up, or the car on fire: dive out now
          else this.eject(false);
          if ((this.phase as string) === 'none') break;
        }
        if (this.phase === 'stopping') {
          if (v.speed < 1.2 || v.fire > 0) {
            this.phase = 'exitOpen';
            this.t = 0;
            v.doorGoal[0] = 1;
            this.mgr.audio.hit('door', 0.6, 0, 0);
          } else if (this.t > 2.5) {
            // still rolling (a slope, a push, no brakes left): get out anyway
            this.eject(false);
            break;
          }
        }
        if (this.phase === 'driving') this.carKeys(v);
        break;
      }
      case 'exitOpen':
        // (a door torn off or jammed shut by a crash never opens: don't wait on it)
        if (v.rig.doors[0] > 0.85 || this.t > 0.7) {
          this.leaveSeat(v, e, p);
          this.phase = 'exitStep';
          this.t = 0;
        }
        break;
      case 'exitStep': {
        const k = Math.min(1, this.t / 0.4);
        view.alpha = v.model.bike ? 1 : k;
        if (k >= 1) {
          body.setActive(true);
          v.doorGoal[0] = 0;
          this.phase = 'exitClose';
          this.t = 0;
        }
        break;
      }
      case 'exitClose':
        if (v.rig.doors[0] < 0.05 || this.t > 1) {
          this.mgr.audio.hit('door', 0.8, 0, 0);
          v.sim.engineOn = false;
          v.indicator = v.indicator === 'hazard' ? 'hazard' : 'off';
          this.reset();
        }
        break;
    }
  }

  private carKeys(v: Vehicle): void {
    const { input } = this.game;
    v.horn = input.held('horn');
    if (input.pressed('lights')) v.headlights = !v.headlights;
    if (input.pressed('indLeft')) v.indicator = v.indicator === 'left' ? 'off' : 'left';
    if (input.pressed('indRight')) v.indicator = v.indicator === 'right' ? 'off' : 'right';
    if (input.pressed('hazard')) v.indicator = v.indicator === 'hazard' ? 'off' : 'hazard';
    if (input.pressed('siren') && v.model.lightbar) v.siren = !v.siren;
    // indicators cancel themselves after the turn
    if ((v.indicator === 'left' && v.sim.steerAngle < -0.25) || (v.indicator === 'right' && v.sim.steerAngle > 0.25)) this.cancelArm = true;
    if (this.cancelArm && Math.abs(v.sim.steerAngle) < 0.05) {
      if (v.indicator === 'left' || v.indicator === 'right') v.indicator = 'off';
      this.cancelArm = false;
    }
  }
  private cancelArm = false;

  /** Driver leaves the seat (shared by normal exits and bail-outs). */
  private leaveSeat(v: Vehicle, e: Entity, p: Entity): void {
    const { ecs } = this.game;
    const view = ecs.req(p, 'view');
    view.visible = true;
    view.alpha = 0;
    v.driver = null;
    v.occupants.delete(p);
    v.horn = false;
    ecs.remove(e, 'cameraTarget');
    ecs.add(p, 'cameraTarget', true);
  }

  /** Dive out (bail at speed, or thrown out by an explosion). */
  eject(blast: boolean): void {
    const { ecs } = this.game;
    const p = this.player;
    const e = this.vehicle;
    const v = this.veh();
    if (p === undefined || e === null || !v) return this.reset();
    if (this.phase === 'driving' || this.phase === 'stopping' || this.phase === 'close' || this.phase === 'enter') this.leaveSeat(v, e, p);
    const body = ecs.req(p, 'body');
    const view = ecs.req(p, 'view');
    const t = ecs.req(e, 'transform');
    const vb = ecs.req(e, 'body').getLinearVelocity();
    const side = -1;
    let out = toWorld(t.x, t.y, t.angle, [0.1, side * (v.model.width / 2 + 0.6)]);
    // off a boat: onto the shore if it is in reach, otherwise swim for the nearest dry land
    let swim = false;
    if (v.model.boat) {
      const s = this.shoreSpot(e, [t.x, t.y]);
      if (s) out = s;
      else swim = true;
    }
    const n: Vec = [Math.cos(t.angle - Math.PI / 2), Math.sin(t.angle - Math.PI / 2)];
    body.setActive(true);
    body.setPosition({ x: out[0], y: out[1] });
    const push = blast ? 9 : 3;
    body.setLinearVelocity({ x: vb.x * 0.8 + n[0] * push, y: vb.y * 0.8 + n[1] * push });
    view.visible = true;
    view.alpha = 1;
    view.scale.set(1);
    ecs.get(p, 'rig')?.fall(blast ? 2.6 : 1.4);
    v.doorGoal[0] = 1;
    v.rig.doors[0] = Math.max(v.rig.doors[0], 0.9);
    v.doorFree[0] = true;
    v.controls.throttle = 0;
    this.game.camera.shake(blast ? 0.6 : 0.25);
    this.reset();
    if (swim) teleport(this.game, out);
  }

  private reset(): void {
    const { ecs } = this.game;
    const p = this.player;
    if (p !== undefined) {
      const b = ecs.get(p, 'body');
      if (b && !b.isActive()) b.setActive(true);
      const view = ecs.get(p, 'view');
      if (view) (view.visible = true), (view.alpha = 1), view.scale.set(1);
      if (!ecs.has(p, 'cameraTarget')) {
        for (const e of ecs.query('cameraTarget')) ecs.remove(e, 'cameraTarget');
        ecs.add(p, 'cameraTarget', true);
      }
    }
    const v = this.veh();
    if (v) v.horn = false;
    this.phase = 'none';
    this.vehicle = null;
    this.t = 0;
  }
}

const lerpV = (a: Vec, b: Vec, k: number): Vec => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
