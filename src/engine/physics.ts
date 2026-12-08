import { World, Box, Circle, type Polygon, type Body, type Fixture } from 'planck';
import { Graphics } from 'pixi.js';

/** Collision categories (bit flags). Extend as systems are added. */
export const CAT = {
  STATIC: 0x0001,
  CHARACTER: 0x0002,
  PROP: 0x0004,
  VEHICLE: 0x0008,
  SENSOR: 0x0010,
} as const;

export interface BodyOpts {
  x: number;
  y: number;
  angle?: number;
  linearDamping?: number;
  angularDamping?: number;
  fixedRotation?: boolean;
  bullet?: boolean;
  density?: number;
  friction?: number;
  restitution?: number;
  category?: number;
  mask?: number;
  userData?: unknown;
}

/** Thin wrapper over a zero-gravity planck world (top-down view). */
export class Physics {
  readonly world = new World({ gravity: { x: 0, y: 0 } });
  velocityIterations = 8;
  positionIterations = 3;

  step(dt: number): void {
    this.world.step(dt, this.velocityIterations, this.positionIterations);
  }

  staticBox(x: number, y: number, w: number, h: number, angle = 0, userData?: unknown): Body {
    const b = this.world.createBody({ type: 'static', position: { x, y }, angle, userData });
    b.createFixture({
      shape: new Box(w / 2, h / 2),
      friction: 0.6,
      filterCategoryBits: CAT.STATIC,
    });
    return b;
  }

  dynamicBox(w: number, h: number, o: BodyOpts): Body {
    const b = this.createDynamic(o);
    b.createFixture({
      shape: new Box(w / 2, h / 2),
      density: o.density ?? 1,
      friction: o.friction ?? 0.4,
      restitution: o.restitution ?? 0.1,
      filterCategoryBits: o.category ?? CAT.PROP,
      filterMaskBits: o.mask ?? 0xffff,
    });
    return b;
  }

  dynamicCircle(r: number, o: BodyOpts): Body {
    const b = this.createDynamic(o);
    b.createFixture({
      shape: new Circle(r),
      density: o.density ?? 1,
      friction: o.friction ?? 0.3,
      restitution: o.restitution ?? 0.1,
      filterCategoryBits: o.category ?? CAT.PROP,
      filterMaskBits: o.mask ?? 0xffff,
    });
    return b;
  }

  private createDynamic(o: BodyOpts): Body {
    return this.world.createBody({
      type: 'dynamic',
      position: { x: o.x, y: o.y },
      angle: o.angle ?? 0,
      linearDamping: o.linearDamping ?? 0,
      angularDamping: o.angularDamping ?? 0,
      fixedRotation: o.fixedRotation ?? false,
      bullet: o.bullet ?? false,
      userData: o.userData,
    });
  }

  remove(b: Body): void {
    this.world.destroyBody(b);
  }

  bodyCount(): number {
    return this.world.getBodyCount();
  }
}

/** Draws every fixture as an outline. Lives inside the scaled world container (meters). */
export class PhysicsDebugDraw {
  readonly g = new Graphics();

  constructor(private physics: Physics) {
    this.g.visible = false;
  }

  draw(pxPerMeter: number, view?: { x0: number; y0: number; x1: number; y1: number }): void {
    const g = this.g;
    g.clear();
    if (!g.visible) return;
    const lw = 1.5 / pxPerMeter;
    for (let b = this.physics.world.getBodyList(); b; b = b.getNext()) {
      const p = b.getPosition();
      if (view && (p.x < view.x0 - 10 || p.x > view.x1 + 10 || p.y < view.y0 - 10 || p.y > view.y1 + 10))
        continue;
      const color = b.isStatic() ? 0x55ff88 : b.isAwake() ? 0xff66cc : 0x8888aa;
      for (let f: Fixture | null = b.getFixtureList(); f; f = f.getNext()) {
        const shape = f.getShape();
        if (shape.getType() === 'circle') {
          const c = shape as Circle;
          const center = b.getWorldPoint(c.getCenter());
          const r = c.getRadius();
          g.circle(center.x, center.y, r).stroke({ width: lw, color });
          const a = b.getAngle();
          g.moveTo(center.x, center.y)
            .lineTo(center.x + Math.cos(a) * r, center.y + Math.sin(a) * r)
            .stroke({ width: lw, color });
        } else if (shape.getType() === 'polygon') {
          const poly = shape as Polygon;
          const verts = poly.m_vertices;
          const pts: number[] = [];
          for (let i = 0; i < verts.length; i++) {
            const v = b.getWorldPoint(verts[i]);
            pts.push(v.x, v.y);
          }
          g.poly(pts, true).stroke({ width: lw, color });
        }
      }
      // body origin
      g.circle(p.x, p.y, 2.5 / pxPerMeter).fill(0xffffff);
    }
  }
}
