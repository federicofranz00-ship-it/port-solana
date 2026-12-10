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
  // high speed: a quick steering tap, then a held turn. Max body slip angle (deg); > 50 = spun out
  const hs = (kmh: number, steerFor: number) => {
    const c = make(m);
    c.body.setLinearVelocity({ x: kmh / 3.6, y: 0 });
    let beta = 0;
    // let the gearbox settle into the right gear first
    for (let i = 0; i < 30; i++) {
      c.sim.step(c.body, { throttle: 0.6, brake: 0, steer: 0, handbrake: false }, DT);
      c.world.step(DT, 8, 3);
    }
    for (let i = 0; i < 240; i++) {
      c.sim.step(c.body, { throttle: 0.6, brake: 0, steer: i < steerFor * 60 ? 1 : 0, handbrake: false }, DT);
      c.world.step(DT, 8, 3);
      const v = c.body.getLinearVelocity();
      if (Math.hypot(v.x, v.y) < 3) continue;
      const d = Math.atan2(v.y, v.x) - c.body.getAngle();
      beta = Math.max(beta, Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180 / Math.PI);
    }
    return beta;
  };
  const vHigh = Math.min(top * 0.9, 230);
  const tap = hs(vHigh, 0.25);
  const hold = hs(Math.min(top * 0.8, 160), 2);
  // turn-in: full steering step at 70 km/h, time to reach 63 % of the yaw rate it settles at
  let turnIn = 0;
  {
    const c = make(m);
    c.body.setLinearVelocity({ x: 70 / 3.6, y: 0 });
    const wr: number[] = [];
    for (let i = 0; i < 90; i++) {
      c.sim.step(c.body, { throttle: 0.35, brake: 0, steer: i >= 6 ? 0.5 : 0, handbrake: false }, DT);
      c.world.step(DT, 8, 3);
      wr.push(Math.abs(c.body.getAngularVelocity()));
    }
    const goal = wr[wr.length - 1] * 0.63;
    turnIn = (wr.findIndex((x) => x >= goal) - 6) / 60;
  }
  // braking from 110 with full steering, the brake squeezed on as the keyboard does: max sideslip
  // (stability control keeps normal cars under ~10°, the muscle cars ~20°)
  let brakeSlip = 0;
  {
    const c = make(m);
    c.body.setLinearVelocity({ x: Math.min(110, top * 0.8) / 3.6, y: 0 });
    let br = 0;
    for (let i = 0; i < 300 && (i < 5 || c.sim.speed > 2); i++) {
      br = Math.min(1, Math.max(0.25, br) + DT * 2.5);
      c.sim.step(c.body, { throttle: 0, brake: br, steer: 1, handbrake: false }, DT);
      c.world.step(DT, 8, 3);
      const v = c.body.getLinearVelocity();
      if (Math.hypot(v.x, v.y) < 7) continue; // below ~25 km/h full lock turns the car round its rear axle: not a slide
      const d = Math.atan2(v.y, v.x) - c.body.getAngle();
      brakeSlip = Math.max(brakeSlip, (Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * 180) / Math.PI);
    }
  }
  // burnout: brake + throttle from a standstill for 3 s: rear tyre slip speed (m/s) and creep (m)
  let burn = 0, creep = 0;
  {
    const c = make(m);
    for (let i = 0; i < 180; i++) {
      c.sim.step(c.body, { throttle: 1, brake: 1, steer: 0, handbrake: false }, DT);
      c.world.step(DT, 8, 3);
      if (i > 60) burn = Math.max(burn, c.sim.wheels[2].spin);
    }
    creep = Math.hypot(c.body.getPosition().x, c.body.getPosition().y);
  }
  // recover: handbrake flick with full lock at 80 km/h for 0.4 s, then hands off (light throttle).
  // Max sideslip, and seconds until it is back under 5° (99 = spun or never settled)
  let recMax = 0, recT = 99;
  {
    const c = make(m);
    c.body.setLinearVelocity({ x: Math.min(80, top * 0.7) / 3.6, y: 0 });
    for (let i = 0; i < 300; i++) {
      const t = i / 60;
      c.sim.step(c.body, { throttle: t < 0.4 ? 0 : 0.4, brake: 0, steer: t < 0.4 ? -1 : 0, handbrake: t < 0.4 }, DT);
      c.world.step(DT, 8, 3);
      const sl = Math.abs(c.sim.slip) * 180 / Math.PI;
      recMax = Math.max(recMax, sl);
      if (t > 0.4 && recT === 99 && sl < 5 && c.sim.speed > 2) recT = t - 0.4;
      if (t > 0.4 && sl > 5) recT = 99;
    }
  }
  // drift: a scripted driver kicks the tail out (handbrake 0.35 s) and tries to hold 30° on full
  // throttle by steering. Seconds held over 15° out of 4, and the speed kept (km/h)
  let held = 0, keep = 0;
  {
    const c = make(m);
    c.body.setLinearVelocity({ x: Math.min(75, top * 0.7) / 3.6, y: 0 });
    for (let i = 0; i < 270; i++) {
      const t = i / 60;
      const sl = c.sim.slip;
      const steer = t < 0.35 ? -1 : Math.max(-1, Math.min(1, -(0.52 - sl) * 3));
      c.sim.step(c.body, { throttle: t < 0.35 ? 0 : Math.max(0.3, Math.min(1, 1 - (sl - 0.52) * 3)), brake: 0, steer, handbrake: t < 0.35 }, DT);
      c.world.step(DT, 8, 3);
      if (t > 0.5 && sl > 0.26 && sl < 1.2) held += DT;
    }
    keep = c.sim.speed * 3.6;
  }
  // launch: time the driven wheels spend spinning from a standstill
  let spinT = 0;
  run(m, 6, (_t, s) => {
    if (s.wheels.some((w) => w.driven && w.spin > 0.5)) spinT += DT;
    return full;
  });
  rows.push(`${id.padEnd(10)} 0-100 ${isNaN(t100) ? '  -  ' : t100.toFixed(1).padStart(5)}s  top ${top.toFixed(0).padStart(3)}  brake ${dist.toFixed(1).padStart(5)} m  lat ${latG.toFixed(2)} g  hb ${yaw.toFixed(0).padStart(4)}°  spin ${spinT.toFixed(1)}s  tap@${vHigh.toFixed(0)} ${tap.toFixed(0).padStart(3)}°  hold@${Math.min(top * 0.8, 160).toFixed(0)} ${hold.toFixed(0).padStart(3)}°  turn-in ${turnIn.toFixed(2)}s  brake+steer ${brakeSlip.toFixed(0).padStart(2)}°  burnout ${burn.toFixed(0).padStart(2)} m/s ${creep.toFixed(1)} m  recover ${recMax.toFixed(0)}°/${recT === 99 ? ' no' : recT.toFixed(1) + 's'}  drift ${held.toFixed(1)}s ${keep.toFixed(0)}km/h`);
  if (only) console.log(trace.join('\n'));
}
console.log(rows.join('\n'));
