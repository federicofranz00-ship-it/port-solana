import type { Game } from './Game';
import { lerp, lerpAngle } from '../engine/units';

/** Copies physics state into transforms (keeping the previous pose for interpolation). */
export function physicsSystem(game: Game, dt: number): void {
  const { ecs, physics } = game;
  for (const e of ecs.query('transform', 'body')) {
    const t = ecs.req(e, 'transform');
    t.px = t.x;
    t.py = t.y;
    t.pangle = t.angle;
  }
  physics.step(dt);
  for (const e of ecs.query('transform', 'body')) {
    const t = ecs.req(e, 'transform');
    const b = ecs.req(e, 'body');
    const p = b.getPosition();
    t.x = p.x;
    t.y = p.y;
    t.angle = b.getAngle();
  }
}

/** On-foot movement for the player: accelerate toward the input direction. */
export function playerControlSystem(game: Game, dt: number): void {
  const { ecs, input, camera } = game;
  for (const e of ecs.query('player', 'character', 'body', 'transform')) {
    const c = ecs.req(e, 'character');
    const b = ecs.req(e, 'body');
    const t = ecs.req(e, 'transform');

    const move = input.moveAxis();
    const mag = Math.hypot(move.x, move.y);
    let speed = c.runSpeed;
    if (input.held('walk')) speed = c.walkSpeed;
    else if (input.held('sprint')) speed = c.sprintSpeed;
    const aiming = input.held('aim');
    if (aiming) speed = Math.min(speed, c.walkSpeed * 1.3);

    const v = b.getLinearVelocity();
    const goalX = move.x * speed;
    const goalY = move.y * speed;
    const maxDv = c.accel * dt;
    let dvx = goalX - v.x;
    let dvy = goalY - v.y;
    const dl = Math.hypot(dvx, dvy);
    if (dl > maxDv) {
      dvx = (dvx / dl) * maxDv;
      dvy = (dvy / dl) * maxDv;
    }
    b.setLinearVelocity({ x: v.x + dvx, y: v.y + dvy });

    // Facing: toward the aim point while aiming, otherwise toward movement.
    let goalFacing = c.facing;
    const padAim = input.padAim();
    if (padAim) {
      goalFacing = Math.atan2(padAim.y, padAim.x);
    } else if (aiming && input.lastDevice === 'kbm') {
      const m = camera.screenToWorld(input.mouseX, input.mouseY);
      goalFacing = Math.atan2(m.y - t.y, m.x - t.x);
    } else if (mag > 0.1) {
      goalFacing = Math.atan2(move.y, move.x);
    }
    c.facing = lerpAngle(c.facing, goalFacing, 1 - Math.exp(-c.turnRate * dt));

    const s = Math.hypot(v.x, v.y);
    c.moveState =
      s < 0.2 ? 'idle' : s < c.walkSpeed + 0.3 ? 'walk' : s < c.runSpeed + 0.5 ? 'run' : 'sprint';
  }
}

/** Interpolates transforms into Pixi views. Views live in the meter-scaled world container. */
export function renderSyncSystem(game: Game, alpha: number): void {
  const { ecs } = game;
  for (const e of ecs.query('transform', 'view')) {
    const t = ecs.req(e, 'transform');
    const v = ecs.req(e, 'view');
    v.position.set(lerp(t.px, t.x, alpha), lerp(t.py, t.y, alpha));
    const c = ecs.has(e, 'faceView') ? ecs.get(e, 'character') : undefined;
    v.rotation = c ? c.facing : lerpAngle(t.pangle, t.angle, alpha);
  }
}

export function cameraSystem(game: Game, dt: number, alpha: number): void {
  const { ecs, camera, input } = game;
  const zoomSteps =
    input.wheelDelta() + (input.held('zoomOut') ? dt * 8 : 0) - (input.held('zoomIn') ? dt * 8 : 0);
  if (zoomSteps) camera.zoomBy(zoomSteps);

  const target = ecs.query('cameraTarget', 'transform')[0];
  if (target !== undefined) {
    const t = ecs.req(target, 'transform');
    const b = ecs.get(target, 'body');
    const v = b ? b.getLinearVelocity() : { x: 0, y: 0 };
    const x = lerp(t.px, t.x, alpha);
    const y = lerp(t.py, t.y, alpha);
    // Lean slightly toward the mouse while aiming so you can see further.
    let ax = 0;
    let ay = 0;
    if (input.held('aim') && input.lastDevice === 'kbm') {
      ax = ((input.mouseX - camera.viewW / 2) / camera.scale) * 0.3;
      ay = ((input.mouseY - camera.viewH / 2) / camera.scale) * 0.3;
    }
    camera.follow(dt, x, y, v.x, v.y, ax, ay);
  }
  camera.apply(game.worldLayer);
}
