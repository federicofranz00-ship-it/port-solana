/**
 * Steering-tap trace for one model: yaw rate, sideslip, wheel loads and slides per few steps.
 *
 *   npx tsx tools/trace-vehicle.ts sports 200 0.25    model, km/h, seconds of full steer
 */
import { readFileSync } from 'node:fs';
import { World, Polygon } from 'planck';
import { VehicleSim } from '../src/vehicles/sim';
import { collisionShape, type VehicleModel } from '../src/vehicles/model';
const m = JSON.parse(readFileSync(new URL(`../public/vehicles/${process.argv[2] ?? 'sports'}.json`, import.meta.url), 'utf8')) as VehicleModel;
const kmh = +(process.argv[3] ?? 200), tapT = +(process.argv[4] ?? 0.25);
const world = new World({ gravity: { x: 0, y: 0 } });
const body = world.createBody({ type: 'dynamic', position: { x: 0, y: 0 } });
const shape = collisionShape(m);
let area = 0;
for (let i = 0; i < shape.length; i++) { const j = (i + 1) % shape.length; area += shape[i][0] * shape[j][1] - shape[j][0] * shape[i][1]; }
body.createFixture({ shape: new Polygon(shape.map(([x, y]) => ({ x, y }))), density: m.handling.mass / Math.abs(area / 2) });
console.log('mass', body.getMass().toFixed(0), 'I', body.getInertia().toFixed(0));
const sim = new VehicleSim(m);
body.setLinearVelocity({ x: kmh / 3.6, y: 0 });
const DT = 1 / 60;
for (let i = 0; i < 200; i++) {
  const steer = i >= 30 && i < 30 + tapT * 60 ? 1 : 0;
  sim.step(body, { throttle: 0.6, brake: 0, steer, handbrake: false }, DT);
  world.step(DT, 8, 3);
  if (i >= 28 && i % 3 === 0) {
    const v = body.getLinearVelocity();
    const d = Math.atan2(v.y, v.x) - body.getAngle();
    const beta = Math.atan2(Math.sin(d), Math.cos(d)) * 57.3;
    console.log(i, 'st', sim.steerAngle.toFixed(3), 'w', body.getAngularVelocity().toFixed(2), 'beta', beta.toFixed(1), 'v', (Math.hypot(v.x, v.y) * 3.6).toFixed(0), 'loads', sim.wheels.map((w) => (w.load / 1000).toFixed(1)).join(','), 'slide', sim.wheels.map((w) => w.slide.toFixed(1)).join(','));
  }
}
