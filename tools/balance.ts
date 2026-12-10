/**
 * Acceleration and braking balance for every model, as the player drives them (keyboard: full
 * throttle, the brake key's squeeze):
 *
 *   npx tsx tools/balance.ts
 *
 * Columns: power-to-weight (kW/t at peak torque), 0-50, 0-100 and 80-120 km/h (s), 100-0 and
 * 50-0 stopping distance (m), the 100-0 time (s), and the 100-0 distance travelled with full lock
 * held (braking while turning), its largest sideslip above 25 km/h, how far the car turned and the
 * share of that stop with a tyre skidding (from 100 and from 60 km/h), and coasting times with no
 * pedal pressed (100-50 and 50-20 km/h).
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

/** Seconds to roll from a to b km/h with no pedal pressed (engine braking, drag, rolling). */
function coast(m: VehicleModel, a: number, b: number): number {
  const c = make(m, a);
  for (let i = 0; i < 30; i++) (c.sim.step(c.body, { throttle: 0.3, brake: 0, steer: 0, handbrake: false, keys: true }, DT), c.world.step(DT, 8, 3), c.body.setLinearVelocity({ x: a / 3.6, y: 0 }));
  for (let t = 0; t < 60; t += DT) {
    c.sim.step(c.body, { throttle: 0, brake: 0, steer: 0, handbrake: false, keys: true }, DT);
    c.world.step(DT, 8, 3);
    if (c.body.getLinearVelocity().x * 3.6 <= b) return t;
  }
  return NaN;
}

/** Stopping distance (m) and time (s) from a speed, the brake key held (its squeeze included). */
function stop(m: VehicleModel, kmh: number, steer = 0): [number, number, number, number, number] {
  const c = make(m, kmh);
  let br = 0, t = 0, d = 0, slip = 0, skid = 0;
  const sp = () => { const v = c.body.getLinearVelocity(); return Math.hypot(v.x, v.y); };
  while (sp() > 0.3 && t < 20) {
    br = Math.min(1, Math.max(KEY0, br) + DT * KEYRATE);
    c.sim.step(c.body, { throttle: 0, brake: br, steer, handbrake: false, keys: true }, DT);
    c.world.step(DT, 8, 3);
    d += sp() * DT;
    if (sp() > 7) slip = Math.max(slip, Math.abs(c.sim.slip));
    if (sp() > 3 && c.sim.wheels.some((w) => w.slide > 0 || w.spin > 0)) skid += DT;
    t += DT;
  }
  return [d, t, (slip * 180) / Math.PI, (c.body.getAngle() * 180) / Math.PI, skid / t];
}
const KEY0 = +(process.env.KEY0 ?? 0.6);
/** Steering held while braking for the turning stop (1 = full lock, as a keyboard does). */
const STEER = +(process.env.STEER ?? 1);
const KEYRATE = +(process.env.KEYRATE ?? 4);

const f = (x: number, w = 5) => (isNaN(x) ? '-' : x.toFixed(1)).padStart(w);
console.log('model      class    kW/t   0-50  0-100  80-120  100-0 m  s    50-0 m  turning 100-0 m  slip°  turned°  skid%  skid%60  coast 100-50 50-20 s');
for (const id of index.models) {
  const m = JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8')) as VehicleModel;
  const h = m.handling;
  const kw = (h.peakTorque * h.peakRpm * 2 * Math.PI) / 60 / 1000;
  const [d100, t100] = stop(m, 100);
  const [d50] = stop(m, 50);
  const [dt, , st, turn, skid] = stop(m, 100, STEER);
  const [, , , , skid60] = stop(m, 60, STEER);
  const c1 = coast(m, 100, 50), c2 = coast(m, 50, 20);
  console.log(
    `${id.padEnd(10)} ${m.class.padEnd(8)} ${f(kw / (h.mass / 1000), 5)} ${f(accel(m, 0, 50))} ${f(accel(m, 0, 100))} ${f(accel(m, 80, 120), 7)} ${f(d100, 8)} ${f(t100, 4)} ${f(d50, 8)} ${f(dt, 16)} ${f(st, 6)} ${f(Math.abs(turn), 6)} ${f(skid * 100, 7)} ${f(skid60 * 100, 7)}   ${f(c1, 5)} ${f(c2, 5)}`,
  );
}
