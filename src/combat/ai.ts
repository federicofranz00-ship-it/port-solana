import type { Body } from 'planck';
import type { Game } from '../game/Game';
import type { Entity } from '../engine/ecs';
import type { Vec } from '../map/types';
import { WEAPONS } from './weapons';

/**
 * A gunfighter brain shared by armed civilians, cops and SWAT: keep to a preferred range, strafe,
 * crouch while reloading, react after a short delay, and fire in bursts with an aim error that
 * grows with distance and with how fast the target moves. Without a line of sight they head for
 * where they last saw the target.
 */
export interface Fighter {
  e: Entity;
  target: Entity | null;
  /** Seconds the target has been in sight. */
  seenT: number;
  lastSeen: Vec | null;
  /** Reaction time before the first shot. */
  react: number;
  burst: number;
  gap: number;
  strafe: number;
  strafeT: number;
  /** 0 (hopeless) .. 1 (marksman). */
  accuracy: number;
  range: [number, number];
  /** Holding fire (e.g. police trying to arrest). */
  hold: boolean;
}

export function makeFighter(e: Entity, accuracy: number, range: [number, number] = [6, 16]): Fighter {
  return { e, target: null, seenT: 0, lastSeen: null, react: 0.35 + Math.random() * 0.5, burst: 0, gap: 0, strafe: Math.random() < 0.5 ? -1 : 1, strafeT: 0, accuracy, range, hold: false };
}

const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

/** Where the target is (their car when they drive) and how fast it moves. */
export function targetPos(game: Game, e: Entity): { p: Vec; v: Vec; bodies: Body[] } | null {
  const { ecs } = game;
  const t = ecs.get(e, 'transform');
  if (!t) return null;
  const bodies: Body[] = [];
  const b = ecs.get(e, 'body');
  if (b) bodies.push(b);
  const car = game.combat!.carOf(e);
  if (car !== undefined) {
    const ct = ecs.req(car, 'transform');
    const cb = ecs.req(car, 'body');
    bodies.push(cb);
    const v = cb.getLinearVelocity();
    return { p: [ct.x, ct.y], v: [v.x, v.y], bodies };
  }
  const v = b?.getLinearVelocity() ?? { x: 0, y: 0 };
  return { p: [t.x, t.y], v: [v.x, v.y], bodies };
}

/** Can `from` see `to` (nothing static or a car in between)? */
export function canSee(game: Game, from: Vec, to: Vec, ignore: Body[]): boolean {
  const hit = game.combat!.ray(from, to, new Set(ignore));
  if (!hit) return true;
  const ud = hit.body.getUserData() as { kind?: string } | undefined;
  return ud?.kind === 'npc' || ud?.kind === 'player'; // people don't block sight
}

/**
 * One fixed step. Returns the velocity to steer toward and where to face; fires through
 * `game.combat`. `run` and `walk` are the person's speeds.
 */
export function fightStep(game: Game, f: Fighter, dt: number, run: number, walk: number): { vx: number; vy: number; face?: number; sees: boolean } {
  const { ecs } = game;
  const combat = game.combat!;
  const me = ecs.get(f.e, 'transform');
  const c = ecs.get(f.e, 'character');
  const body = ecs.get(f.e, 'body');
  if (!me || !c || !body || f.target === null) return { vx: 0, vy: 0, sees: false };
  const tg = targetPos(game, f.target);
  const th = ecs.get(f.target, 'health');
  if (!tg || th?.dead) {
    c.aim = false;
    return { vx: 0, vy: 0, sees: false };
  }
  const P: Vec = [me.x, me.y];
  const dx = tg.p[0] - P[0], dy = tg.p[1] - P[1];
  const d = Math.hypot(dx, dy) || 1e-3;
  // (never through a floor: different storeys of a building)
  const sameFloor = (ecs.get(f.target, 'character')?.level ?? 0) === (c.level ?? 0);
  const sees = sameFloor && d < 70 && canSee(game, P, tg.p, [body, ...tg.bodies]);
  if (sees) {
    f.seenT += dt;
    f.lastSeen = tg.p;
  } else f.seenT = 0;
  const a = combat.armsOf(f.e);
  const def = WEAPONS[a.weapon];
  const reloading = a.reloadT > 0;
  c.crouch = reloading && sees;
  c.aim = sees && d < def.range * 1.2 && !def.melee;

  // movement
  let vx = 0, vy = 0;
  if (!sees) {
    if (f.lastSeen) {
      // to where they were last seen, round walls and through doorways
      const dir = game.walker.toward(f.e, P, f.lastSeen, dt, 1.2);
      if (dir) (vx = dir[0] * run), (vy = dir[1] * run);
      else f.lastSeen = null;
    }
  } else if (d > f.range[1]) {
    vx = (dx / d) * run;
    vy = (dy / d) * run;
  } else if (d < f.range[0]) {
    vx = (-dx / d) * walk;
    vy = (-dy / d) * walk;
  } else {
    f.strafeT -= dt;
    if (f.strafeT <= 0) (f.strafeT = 1.2 + Math.random() * 2), (f.strafe = Math.random() < 0.3 ? 0 : Math.random() < 0.5 ? -1 : 1);
    vx = (-dy / d) * walk * f.strafe;
    vy = (dx / d) * walk * f.strafe;
  }
  if (reloading) (vx *= 0.3), (vy *= 0.3);
  const face = sees ? Math.atan2(dy, dx) : Math.hypot(vx, vy) > 0.2 ? Math.atan2(vy, vx) : undefined;

  // shooting
  if (sees && !f.hold && !def.melee && f.seenT > f.react && d < def.range) {
    if ((a.mag[def.id] ?? 0) <= 0) combat.reload(f.e);
    else {
      f.gap -= dt;
      if (f.gap <= 0) {
        if (f.burst <= 0) f.burst = def.auto ? 3 + Math.floor(Math.random() * 5) : 1 + Math.floor(Math.random() * 3);
        const tSpeed = Math.hypot(tg.v[0], tg.v[1]);
        const err = (1 - f.accuracy) * 0.14 + Math.min(0.12, tSpeed * 0.01) + (d / 50) * 0.03 + (c.crouch ? 0 : 0.01);
        const ang = Math.atan2(dy, dx) + gauss() * err;
        if (combat.fire(f.e, ang, def.spread)) {
          f.burst--;
          f.gap = f.burst > 0 ? (def.auto ? 0 : 0.3 + Math.random() * 0.35) : 0.6 + Math.random() * 0.9;
        }
      }
    }
  }
  return { vx, vy, face, sees };
}
