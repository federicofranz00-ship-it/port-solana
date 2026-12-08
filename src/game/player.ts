import { Container, Graphics, Sprite } from 'pixi.js';
import type { Game } from './Game';
import { makeTransform } from './components';
import { CAT } from '../engine/physics';

/**
 * The protagonist. Until the layered rig lands (Step 4) the body is the whole overhead sprite
 * (chr_hero_topdown, stored at 128 px/m, facing +x), or a vector stand-in if art is missing.
 */
export function addPlayer(game: Game, x: number, y: number): void {
  const body = game.physics.dynamicCircle(0.3, {
    x,
    y,
    density: 265, // ~75 kg
    fixedRotation: true,
    friction: 0,
    category: CAT.CHARACTER,
  });
  const view = new Container();
  const shadow = new Graphics().ellipse(0.08, 0.08, 0.3, 0.36).fill({ color: 0x000000, alpha: 0.28 });
  view.addChild(shadow);
  const tex = game.map?.art.sprite('chr_hero_topdown');
  if (tex) {
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    s.scale.set(1 / 128);
    view.addChild(s);
  } else {
    const g = new Graphics();
    g.ellipse(0, 0, 0.2, 0.32).fill(0x8fd3f4);
    g.circle(0.12, -0.24, 0.08).fill(0x8a5a3c);
    g.circle(0.12, 0.24, 0.08).fill(0x8a5a3c);
    g.circle(0.02, 0, 0.14).fill(0x1d1712);
    view.addChild(g);
  }
  view.zIndex = 20;
  game.objectLayer.addChild(view);

  const e = game.ecs.create();
  game.ecs.add(e, 'transform', makeTransform(x, y));
  game.ecs.add(e, 'body', body);
  game.ecs.add(e, 'view', view);
  game.ecs.add(e, 'character', {
    walkSpeed: 1.6,
    runSpeed: 3.6,
    sprintSpeed: 6.2,
    accel: 28,
    facing: 0,
    turnRate: 14,
    moveState: 'idle',
  });
  game.ecs.add(e, 'player', true);
  game.ecs.add(e, 'cameraTarget', true);
  game.ecs.add(e, 'faceView', true);
  game.camera.snapTo(x, y);
}
