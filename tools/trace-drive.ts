/**
 * Step-by-step trace of one manoeuvre, for tuning the handling:
 *
 *   npx tsx tools/trace-drive.ts <model> <km/h> <hold|lift|brake|flick|drift>
 *
 * hold: full lock after 0.5 s on 60 % throttle. brake: keyboard-style brake squeeze with full lock.
 * flick: handbrake and full lock for 0.4 s, then hands off. drift: flick, then full throttle and
 * a scripted driver holding 30°. lift: as hold, then the throttle lifted at 1.5 s.
 */
import { readFileSync } from 'node:fs';
import { World, Polygon } from 'planck';
import { VehicleSim, type Controls } from '../src/vehicles/sim';
import { collisionShape, type VehicleModel } from '../src/vehicles/model';

const id = process.argv[2] ?? 'sedan';
const kmh = +(process.argv[3] ?? 100);
const mode = process.argv[4] ?? 'hold';
const m = JSON.parse(readFileSync(new URL(`../public/vehicles/${id}.json`, import.meta.url), 'utf8')) as VehicleModel;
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
const DT = 1 / 60;
body.setLinearVelocity({ x: kmh / 3.6, y: 0 });
const deg = (r: number) => ((r * 180) / Math.PI).toFixed(1);

for (let i = 0; i < 300; i++) {
  const t = i / 60;
  let c: Controls;
  if (mode === 'brake') c = { throttle: 0, brake: Math.min(1, 0.6 + t * 4), steer: 1, handbrake: false };
  else if (mode === 'flick') c = { throttle: t < 0.4 ? 0 : 0.4, brake: 0, steer: t < 0.4 ? -1 : 0, handbrake: t < 0.4 };
  else if (mode === 'drift') c = { throttle: t < 0.35 ? 0 : Math.max(0.3, Math.min(1, 1 - (sim.slip - 0.52) * 3)), brake: 0, steer: t < 0.35 ? -1 : Math.max(-1, Math.min(1, -(0.52 - sim.slip) * 3)), handbrake: t < 0.35 };
  else if (mode === 'lift') c = { throttle: t < 1.5 ? 0.6 : 0, brake: 0, steer: t > 0.5 ? -1 : 0, handbrake: false };
  else c = { throttle: 0.6, brake: 0, steer: t > 0.5 ? -1 : 0, handbrake: false };
  sim.step(body, c, DT);
  world.step(DT, 8, 3);
  if (i % 6 === 0) {
    const s = sim as unknown as { steerIn: number; slipLag: number[] };
    console.log(
      `${t.toFixed(2)} ${(sim.speed * 3.6).toFixed(0)}km/h slip ${deg(sim.slip)} w ${body.getAngularVelocity().toFixed(2)} steer ${deg(sim.steerAngle)} (in ${deg(s.steerIn)}) ` +
        `F ${sim.dbg.map((d) => (d[1] / 1000).toFixed(1) + '/' + (d[2] / 1000).toFixed(1)).join(' ')} alpha ${s.slipLag.map(deg).join(' ')} load ${sim.wheels.map((w) => (w.load / 1000).toFixed(1)).join(' ')} slide ${sim.wheels.map((w) => w.slide.toFixed(0)).join(' ')}`,
    );
  }
}
