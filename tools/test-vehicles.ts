/**
 * Headless handling test for every vehicle model: 0-100 km/h, top speed, braking from 100,
 * steady cornering grip and a handbrake turn. Prints one table row per car.
 *
 *   npx tsx tools/test-vehicles.ts            all models
 *   npx tsx tools/test-vehicles.ts sedan      one model, with traces
 */
import { readFileSync } from 'node:fs';
import { World, Polygon } from 'planck';
import { VehicleSim, type Controls } from '../src/vehicles/sim';
import { collisionShape, type VehicleModel } from '../src/vehicles/model';

const dir = new URL('../public/vehicles/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')) as { models: string[] };
const only = process.argv[2];
const DT = 1 / 60;

function make(m: VehicleModel) {
  const world = new World({ gravity: { x: 0, y: 0 } });
  const body = world.createBody({ type: 'dynamic', position: { x: 0, y: 0 } });
  const shape = collisionShape(m);
  let area = 0;
  for (let i = 0; i < shape.length; i++) {
    const j = (i + 1) % shape.length;
    area += shape[i][0] * shape[j][1] - shape[j][0] * shape[i][1];
  }
  body.createFixture({ shape: new Polygon(shape.map(([x, y]) => ({ x, y }))), density: m.handling.mass / Math.abs(area / 2) });
  const sim = new VehicleSim(m);
  return { world, body, sim };
}

function run(m: VehicleModel, seconds: number, ctl: (t: number, s: VehicleSim) => Controls | null, setup?: (b: ReturnType<typeof make>) => void) {
  const c = make(m);
  setup?.(c);
  let t = 0;
  while (t < seconds) {
    const k = ctl(t, c.sim);
    if (!k) break;
    c.sim.step(c.body, k, DT);
    c.world.step(DT, 8, 3);
    t += DT;
  }
  return { ...c, t };
}

const rows: string[] = [];
for (const id of index.models) {
  if (only && id !== only) continue;
  const m = JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8')) as VehicleModel;
  const full: Controls = { throttle: 1, brake: 0, steer: 0, handbrake: false };
  // 0-100
  let t100 = NaN;
  const trace: string[] = [];
  run(m, 30, (t, s) => {
    if (s.speed * 3.6 >= 100 && isNaN(t100)) t100 = t;
    if (only && Math.round(t * 60) % 30 === 0) trace.push(`${t.toFixed(1)}s ${(s.speed * 3.6).toFixed(0)}km/h g${s.gear} ${Math.round(s.rpm)}rpm`);
    return isNaN(t100) ? full : null;
  });
  // top speed
  const top = run(m, 70, () => full).sim.speed * 3.6;
  // braking from 100
  let dist = 0;
  run(m, 20, (_t, s) => (s.speed > 0.3 ? { throttle: 0, brake: 1, steer: 0, handbrake: false } : null), (c) => c.body.setLinearVelocity({ x: 100 / 3.6, y: 0 }));
  {
    const c = make(m);
    c.body.setLinearVelocity({ x: 100 / 3.6, y: 0 });
    while (c.sim.speed > 0.3 || c.body.getLinearVelocity().x > 0.3) {
      c.sim.step(c.body, { throttle: 0, brake: 1, steer: 0, handbrake: false }, DT);
      c.world.step(DT, 8, 3);
      if (c.body.getPosition().x > 200) break;
    }
    dist = c.body.getPosition().x;
  }
  // cornering: hold 60 km/h and full lock, measure lateral g
  let latG = 0;
  {
    const c = make(m);
    c.body.setLinearVelocity({ x: 60 / 3.6, y: 0 });
    for (let i = 0; i < 360; i++) {
      const thr = c.sim.speed < 60 / 3.6 ? 0.7 : 0.2;
      c.sim.step(c.body, { throttle: thr, brake: 0, steer: 1, handbrake: false }, DT);
      c.world.step(DT, 8, 3);
      if (i > 180) latG = Math.max(latG, (c.sim.speed * Math.abs(c.body.getAngularVelocity())) / 9.81);
    }
  }
  // handbrake turn from 70 km/h: yaw achieved in 1.5 s
  let yaw = 0;
  {
    const c = make(m);
    c.body.setLinearVelocity({ x: 70 / 3.6, y: 0 });
    for (let i = 0; i < 90; i++) {
      c.sim.step(c.body, { throttle: 0, brake: 0, steer: 1, handbrake: i < 50 }, DT);
      c.world.step(DT, 8, 3);
    }
    yaw = (c.body.getAngle() * 180) / Math.PI;
  }
  rows.push(`${id.padEnd(10)} 0-100 ${isNaN(t100) ? '  -  ' : t100.toFixed(1).padStart(5)}s  top ${top.toFixed(0).padStart(3)} km/h  brake100 ${dist.toFixed(1).padStart(5)} m  lat ${latG.toFixed(2)} g  handbrake yaw ${yaw.toFixed(0).padStart(4)}°`);
  if (only) console.log(trace.join('\n'));
}
console.log(rows.join('\n'));
