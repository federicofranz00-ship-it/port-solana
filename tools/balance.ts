/**
 * Acceleration and braking balance for every model, as the player drives them (keyboard: full
 * throttle, the brake key's squeeze):
 *
 *   npx tsx tools/balance.ts
 *
 * Columns: power-to-weight (kW/t at peak torque), 0-50, 0-100 and 80-120 km/h (s), 100-0 and
 * 50-0 stopping distance (m), and the 100-0 time (s).
 */
import { readFileSync } from 'node:fs';
import { World, Polygon } from 'planck';
import { VehicleSim, type Controls } from '../src/vehicles/sim';
import { collisionShape, type VehicleModel } from '../src/vehicles/model';

const dir = new URL('../public/vehicles/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')) as { models: string[] };
const DT = 1 / 60;

function make(m: VehicleModel, kmh = 0) {
  const world = new World({ gravity: { x: 0, y: 0 } });
  const body = world.createBody({ type: 'dynamic', position: { x: 0, y: 0 } });
  const shape = collisionShape(m);
  let area = 0;
  for (let i = 0; i < shape.length; i++) {
    const j = (i + 1) % shape.length;
    area += shape[i][0] * shape[j][1] - shape[j][0] * shape[i][1];
  }
  body.createFixture({ shape: new Polygon(shape.map(([x, y]) => ({ x, y }))), density: m.handling.mass / Math.abs(area / 2) });
  body.setLinearVelocity({ x: kmh / 3.6, y: 0 });
  return { world, body, sim: new VehicleSim(m) };
}

/** Seconds to go from a to b km/h on full throttle (NaN if never). */
function accel(m: VehicleModel, a: number, b: number): number {
  const c = make(m, a);
  const k: Controls = { throttle: 1, brake: 0, steer: 0, handbrake: false, keys: true };
  // settle into the right gear first
  if (a > 0) for (let i = 0; i < 20; i++) (c.sim.step(c.body, { ...k, throttle: 0.3 }, DT), c.world.step(DT, 8, 3), c.body.setLinearVelocity({ x: a / 3.6, y: 0 }));
  for (let t = 0; t < 40; t += DT) {
    c.sim.step(c.body, k, DT);
    c.world.step(DT, 8, 3);
    if (c.sim.speed * 3.6 >= b) return t;
  }
  return NaN;
}

/** Stopping distance (m) and time (s) from a speed, the brake key held (its squeeze included). */
function stop(m: VehicleModel, kmh: number): [number, number] {
  const c = make(m, kmh);
  let br = 0, t = 0;
  while (c.body.getLinearVelocity().x > 0.3 && t < 20) {
    br = Math.min(1, Math.max(KEY0, br) + DT * KEYRATE);
    c.sim.step(c.body, { throttle: 0, brake: br, steer: 0, handbrake: false, keys: true }, DT);
    c.world.step(DT, 8, 3);
    t += DT;
  }
  return [c.body.getPosition().x, t];
}
const KEY0 = +(process.env.KEY0 ?? 0.6);
const KEYRATE = +(process.env.KEYRATE ?? 4);

const f = (x: number, w = 5) => (isNaN(x) ? '-' : x.toFixed(1)).padStart(w);
console.log('model      class    kW/t   0-50  0-100  80-120  100-0 m  s    50-0 m');
for (const id of index.models) {
  const m = JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8')) as VehicleModel;
  const h = m.handling;
  const kw = (h.peakTorque * h.peakRpm * 2 * Math.PI) / 60 / 1000;
  const [d100, t100] = stop(m, 100);
  const [d50] = stop(m, 50);
  console.log(
    `${id.padEnd(10)} ${m.class.padEnd(8)} ${f(kw / (h.mass / 1000), 5)} ${f(accel(m, 0, 50))} ${f(accel(m, 0, 100))} ${f(accel(m, 80, 120), 7)} ${f(d100, 8)} ${f(t100, 4)} ${f(d50, 8)}`,
  );
}
