import { Container, Graphics } from 'pixi.js';
import type { Game } from './Game';
import { makeTransform } from './components';
import { CAT } from '../engine/physics';

/**
 * Placeholder grey-box city used until the real map system (Step 3) exists:
 * a grid of streets, sidewalks, static "buildings", and pushable crates and barrels.
 */
const HALF = 150; // world spans -150..150 m
const ROAD_SPACING = 60;
const ROAD_W = 12;
const SIDEWALK = 3;

export function buildTestWorld(game: Game): void {
  const rand = mulberry32(1337);
  drawGround(game);
  addBoundary(game);

  const roads: number[] = [];
  for (let r = -HALF + ROAD_SPACING / 2; r < HALF; r += ROAD_SPACING) roads.push(r);

  // Buildings inside each block.
  for (let i = 0; i < roads.length - 1; i++) {
    for (let j = 0; j < roads.length - 1; j++) {
      const x0 = roads[i] + ROAD_W / 2 + SIDEWALK + 1;
      const x1 = roads[i + 1] - ROAD_W / 2 - SIDEWALK - 1;
      const y0 = roads[j] + ROAD_W / 2 + SIDEWALK + 1;
      const y1 = roads[j + 1] - ROAD_W / 2 - SIDEWALK - 1;
      fillBlock(game, rand, x0, y0, x1, y1);
    }
  }

  // Props scattered on sidewalks and in the central plaza.
  for (let n = 0; n < 40; n++) {
    const x = (rand() - 0.5) * 30;
    const y = (rand() - 0.5) * 30;
    if (Math.abs(x) < 3 && Math.abs(y) < 3) continue; // keep spawn clear
    if (rand() < 0.6) addCrate(game, x, y, rand() * Math.PI);
    else addBarrel(game, x, y);
  }

  addPlayer(game, 0, 0);
}

// ---------------------------------------------------------------------------

function drawGround(game: Game): void {
  const g = new Graphics();
  const size = HALF * 2;
  g.rect(-HALF, -HALF, size, size).fill(0x3b4048);

  for (let r = -HALF + ROAD_SPACING / 2; r < HALF; r += ROAD_SPACING) {
    // sidewalks
    g.rect(r - ROAD_W / 2 - SIDEWALK, -HALF, ROAD_W + SIDEWALK * 2, size).fill(0x5a5f68);
    g.rect(-HALF, r - ROAD_W / 2 - SIDEWALK, size, ROAD_W + SIDEWALK * 2).fill(0x5a5f68);
  }
  for (let r = -HALF + ROAD_SPACING / 2; r < HALF; r += ROAD_SPACING) {
    g.rect(r - ROAD_W / 2, -HALF, ROAD_W, size).fill(0x2a2c31);
    g.rect(-HALF, r - ROAD_W / 2, size, ROAD_W).fill(0x2a2c31);
  }
  // dashed centre lines (skipping intersections)
  for (let r = -HALF + ROAD_SPACING / 2; r < HALF; r += ROAD_SPACING) {
    for (let s = -HALF; s < HALF; s += 4) {
      if (nearRoad(s + 1, ROAD_W / 2 + 0.5)) continue;
      g.rect(r - 0.08, s, 0.16, 2).fill(0xd9b44a);
      g.rect(s, r - 0.08, 2, 0.16).fill(0xd9b44a);
    }
  }
  // 10 m scale grid
  for (let v = -HALF; v <= HALF; v += 10) {
    g.moveTo(v, -HALF).lineTo(v, HALF);
    g.moveTo(-HALF, v).lineTo(HALF, v);
  }
  g.stroke({ width: 0.05, color: 0xffffff, alpha: 0.05 });
  game.groundLayer.addChild(g);
}

function nearRoad(v: number, half: number): boolean {
  const off = (((v + HALF - ROAD_SPACING / 2) % ROAD_SPACING) + ROAD_SPACING) % ROAD_SPACING;
  return off < half || off > ROAD_SPACING - half;
}

function addBoundary(game: Game): void {
  const t = 2;
  game.physics.staticBox(0, -HALF - t / 2, HALF * 2 + t * 2, t);
  game.physics.staticBox(0, HALF + t / 2, HALF * 2 + t * 2, t);
  game.physics.staticBox(-HALF - t / 2, 0, t, HALF * 2);
  game.physics.staticBox(HALF + t / 2, 0, t, HALF * 2);
}

const ROOF_COLORS = [0x8a8f99, 0x9c8f7d, 0x7d8a99, 0xa39a8a, 0x6f7680, 0x8f7d7d];

function fillBlock(
  game: Game,
  rand: () => number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  // Split the block into 1-4 lots and put a building in each, leaving gaps (alleys).
  const splitX = rand() < 0.6;
  const splitY = rand() < 0.6;
  const xs = splitX ? [x0, x0 + (x1 - x0) * (0.35 + rand() * 0.3), x1] : [x0, x1];
  const ys = splitY ? [y0, y0 + (y1 - y0) * (0.35 + rand() * 0.3), y1] : [y0, y1];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      if (rand() < 0.12) continue; // empty lot
      const gap = 1.5;
      const bx0 = xs[i] + (i > 0 ? gap : 0);
      const bx1 = xs[i + 1] - (i < xs.length - 2 ? gap : 0);
      const by0 = ys[j] + (j > 0 ? gap : 0);
      const by1 = ys[j + 1] - (j < ys.length - 2 ? gap : 0);
      const w = (bx1 - bx0) * (0.75 + rand() * 0.25);
      const h = (by1 - by0) * (0.75 + rand() * 0.25);
      const cx = bx0 + w / 2 + rand() * (bx1 - bx0 - w);
      const cy = by0 + h / 2 + rand() * (by1 - by0 - h);
      addBuilding(game, cx, cy, w, h, ROOF_COLORS[Math.floor(rand() * ROOF_COLORS.length)]);
    }
  }
}

function addBuilding(game: Game, x: number, y: number, w: number, h: number, color: number): void {
  const body = game.physics.staticBox(x, y, w, h);
  const view = new Container();
  const g = new Graphics();
  // shadow (sun from the top-left)
  g.rect(-w / 2 + 0.8, -h / 2 + 0.8, w, h).fill({ color: 0x000000, alpha: 0.28 });
  g.rect(-w / 2, -h / 2, w, h).fill(color);
  g.rect(-w / 2, -h / 2, w, h).stroke({ width: 0.25, color: 0x000000, alpha: 0.35 });
  // roof details: a vent block and an AC unit
  g.rect(-w / 2 + w * 0.15, -h / 2 + h * 0.2, Math.min(3, w * 0.2), Math.min(2, h * 0.15)).fill({
    color: 0x000000,
    alpha: 0.15,
  });
  g.rect(w / 2 - w * 0.25, h / 2 - h * 0.3, 1.2, 1.2).fill(0xcfd3d9);
  view.addChild(g);
  view.zIndex = 10;
  game.objectLayer.addChild(view);
  const e = game.ecs.create();
  game.ecs.add(e, 'transform', makeTransform(x, y));
  game.ecs.add(e, 'view', view);
  game.ecs.add(e, 'body', body);
}

function addCrate(game: Game, x: number, y: number, angle: number): void {
  const s = 1;
  const body = game.physics.dynamicBox(s, s, {
    x,
    y,
    angle,
    density: 25,
    linearDamping: 4,
    angularDamping: 4,
    friction: 0.5,
  });
  const g = new Graphics();
  g.rect(-s / 2, -s / 2, s, s).fill(0x9a6b3c).stroke({ width: 0.06, color: 0x4a3018 });
  g.moveTo(-s / 2, -s / 2).lineTo(s / 2, s / 2).moveTo(s / 2, -s / 2).lineTo(-s / 2, s / 2);
  g.stroke({ width: 0.06, color: 0x4a3018 });
  g.zIndex = 5;
  game.objectLayer.addChild(g);
  const e = game.ecs.create();
  game.ecs.add(e, 'transform', makeTransform(x, y, angle));
  game.ecs.add(e, 'body', body);
  game.ecs.add(e, 'view', g);
}

function addBarrel(game: Game, x: number, y: number): void {
  const r = 0.3;
  const body = game.physics.dynamicCircle(r, {
    x,
    y,
    density: 150,
    linearDamping: 3,
    angularDamping: 3,
    restitution: 0.3,
  });
  const g = new Graphics();
  g.circle(0, 0, r).fill(0xb03a2e).stroke({ width: 0.05, color: 0x3a120e });
  g.circle(0, 0, r * 0.6).stroke({ width: 0.04, color: 0x3a120e, alpha: 0.6 });
  g.zIndex = 5;
  game.objectLayer.addChild(g);
  const e = game.ecs.create();
  game.ecs.add(e, 'transform', makeTransform(x, y));
  game.ecs.add(e, 'body', body);
  game.ecs.add(e, 'view', g);
}

function addPlayer(game: Game, x: number, y: number): void {
  const body = game.physics.dynamicCircle(0.3, {
    x,
    y,
    density: 265, // ~75 kg
    fixedRotation: true,
    friction: 0,
    category: CAT.CHARACTER,
  });
  // Placeholder top-down person facing +x: shadow, shoulders, arms, head.
  const view = new Container();
  const g = new Graphics();
  g.ellipse(0.06, 0.06, 0.34, 0.38).fill({ color: 0x000000, alpha: 0.3 });
  g.ellipse(0, 0, 0.2, 0.32).fill(0x2f6fd6); // shoulders / shirt
  g.circle(0.12, -0.24, 0.08).fill(0xc99a72); // hands
  g.circle(0.12, 0.24, 0.08).fill(0xc99a72);
  g.circle(0.02, 0, 0.15).fill(0x2b1d14); // hair
  g.circle(0.07, 0, 0.1).fill(0xc99a72); // face
  view.addChild(g);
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

/** Small deterministic RNG so the test world is the same every load. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
