import type { Body } from 'planck';
import type { Vec } from '../map/types';
import { wheelPositions, type Handling, type VehicleModel } from './model';

/**
 * Tyre and drivetrain model for one car, run every fixed step before the physics step.
 *
 * Each wheel works out its slip from the body's velocity at the wheel; lateral force follows the
 * slip angle up to the friction limit (load × grip × surface), then falls off into a slide. Drive
 * and brake forces share the same friction circle, so wheelspin and locked wheels steal cornering
 * grip. Loads shift with acceleration (weight transfer). The engine has a torque curve, an
 * automatic gearbox with shift time, and a rev limiter.
 */

export interface Controls {
  throttle: number;
  brake: number;
  /** -1 left .. 1 right */
  steer: number;
  handbrake: boolean;
}

export interface WheelState {
  /** Local mount point. */
  pos: Vec;
  steer: boolean;
  driven: boolean;
  load: number;
  /** Sideways sliding speed (m/s) and longitudinal slip (m/s), for skid marks and smoke. */
  slide: number;
  spin: number;
  popped: boolean;
  /** Surface grip under the wheel (1 = asphalt). */
  surface: number;
}

const G = 9.81;

/** Suspension and tyre feel by class: [springHz, damping, yawInertia, relax m, roll m/g]. */
const FEEL: Record<string, [number, number, number, number, number]> = {
  super: [2.4, 0.65, 1.0, 0.35, 0.03],
  sports: [2.1, 0.6, 1.0, 0.4, 0.04],
  muscle: [1.5, 0.45, 1.1, 0.6, 0.07],
  sedan: [1.6, 0.5, 1.1, 0.6, 0.06],
  taxi: [1.5, 0.45, 1.1, 0.65, 0.065],
  police: [1.8, 0.55, 1.1, 0.55, 0.055],
  compact: [1.7, 0.5, 1.05, 0.55, 0.06],
  suv: [1.15, 0.42, 1.3, 1.0, 0.1],
  pickup: [1.2, 0.4, 1.3, 1.0, 0.1],
  van: [1.15, 0.4, 1.35, 1.1, 0.11],
  truck: [1.0, 0.4, 1.5, 1.4, 0.12],
  bus: [0.9, 0.4, 1.6, 1.5, 0.12],
  moto: [2.0, 0.6, 1.0, 0.3, 0],
  scooter: [2.0, 0.6, 1.0, 0.3, 0],
};

export class VehicleSim {
  readonly h: Handling;
  readonly wheels: WheelState[];
  steerAngle = 0;
  /** 1..n forward, -1 reverse, 0 neutral. */
  gear = 1;
  rpm: number;
  shiftT = 0;
  /** Engine health 0..1 scales torque (damage). */
  power = 1;
  engineOn = true;
  /** Forward speed (m/s, signed), local lateral speed and accelerations. */
  vLong = 0;
  vLat = 0;
  private ax = 0;
  private ay = 0;
  private prevVx = 0;
  private prevVy = 0;
  readonly a: number; // cg -> front axle
  readonly b: number; // cg -> rear axle
  readonly L: number;
  braking = false;
  reversing = false;
  /** Seconds since the handbrake was let go (stability control waits for drifts to finish). */
  private hbT = 99;
  /** Sprung body: the acceleration the springs have taken up so far (m/s²) and its rate. */
  private sx = 0;
  private sy = 0;
  private svx = 0;
  private svy = 0;
  /** Body sway for drawing (m, car frame): + x = toward the nose, + y = toward the right side. */
  pitch = 0;
  roll = 0;
  /** Tyre slip angles as the tyres have built them up (relaxation). */
  private slipLag = [0, 0, 0, 0];
  private inertiaSet = -1;
  readonly springHz: number;
  readonly damping: number;
  readonly yawInertia: number;
  readonly relax: number;
  readonly rollGain: number;
  /** Surface grip lookup (world point -> multiplier). */
  surfaceAt: (x: number, y: number) => number = () => 1;

  constructor(readonly model: VehicleModel) {
    this.h = model.handling;
    const pos = wheelPositions(model);
    const d = this.h.drivetrain;
    this.wheels = pos.map((p, i) => ({
      pos: p,
      steer: i < 2,
      driven: d === 'AWD' || (d === 'FWD' ? i < 2 : i >= 2),
      load: 0,
      slide: 0,
      spin: 0,
      popped: false,
      surface: 1,
    }));
    this.a = model.axles.front;
    this.b = -model.axles.rear;
    this.L = this.a + this.b;
    this.rpm = this.h.idleRpm;
    const f = FEEL[model.class] ?? FEEL.sedan;
    this.springHz = this.h.springHz ?? f[0];
    this.damping = this.h.damping ?? f[1];
    this.yawInertia = this.h.yawInertia ?? f[2];
    this.relax = this.h.relax ?? f[3];
    this.rollGain = model.bike ? 0 : (this.h.roll ?? f[4]);
  }

  /** Scale the body's yaw inertia about its centre of mass (re-applied if the shape changes). */
  private setInertia(body: Body): void {
    const cur = body.getInertia();
    if (Math.abs(cur - this.inertiaSet) < 1e-6 * cur || this.yawInertia === 1) return;
    const md = { mass: 0, center: { x: 0, y: 0 }, I: 0 };
    body.resetMassData();
    body.getMassData(md);
    const c2 = md.center.x * md.center.x + md.center.y * md.center.y;
    md.I = (md.I - md.mass * c2) * this.yawInertia + md.mass * c2;
    body.setMassData(md);
    this.inertiaSet = body.getInertia();
  }

  /** Engine torque at an rpm (fraction of peak), a smooth hump with a redline cut. */
  torqueAt(rpm: number): number {
    const h = this.h;
    if (rpm >= h.redline) return 0;
    const lo = h.idleRpm, pk = h.peakRpm;
    if (rpm <= pk) return 0.55 + 0.45 * Math.sin(((Math.max(rpm, lo) - lo) / (pk - lo)) * (Math.PI / 2));
    const t = (rpm - pk) / (h.redline - pk);
    return 1 - 0.3 * t * t;
  }

  step(body: Body, c: Controls, dt: number): void {
    const h = this.h;
    this.setInertia(body);
    const m = body.getMass();
    const ang = body.getAngle();
    const fx: Vec = [Math.cos(ang), Math.sin(ang)];
    const fy: Vec = [-fx[1], fx[0]];
    const v = body.getLinearVelocity();
    const w = body.getAngularVelocity();
    this.vLong = v.x * fx[0] + v.y * fx[1];
    this.vLat = v.x * fy[0] + v.y * fy[1];
    // real acceleration of the body (world velocity change), seen in the car's frame. Taking the
    // change of vLong instead reads the velocity turning into vLat during a slide as braking,
    // which loads the front, which yaws the car harder: a runaway spin.
    const awx = (v.x - this.prevVx) / dt, awy = (v.y - this.prevVy) / dt;
    this.prevVx = v.x;
    this.prevVy = v.y;
    const G2 = G * 1.6;
    const clampA = (x: number) => Math.max(-G2, Math.min(G2, x));
    this.ax = this.ax * 0.8 + clampA(awx * fx[0] + awy * fx[1]) * 0.2;
    this.ay = this.ay * 0.8 + clampA(awx * fy[0] + awy * fy[1]) * 0.2;
    const speed = Math.hypot(v.x, v.y);
    // springs and dampers: the body takes up the acceleration over a few tenths of a second
    // (with a little overshoot on soft cars), and the weight transfer follows the body
    const om = 2 * Math.PI * this.springHz, zeta = this.damping;
    this.svx += (om * om * (this.ax - this.sx) - 2 * zeta * om * this.svx) * dt;
    this.svy += (om * om * (this.ay - this.sy) - 2 * zeta * om * this.svy) * dt;
    this.sx += this.svx * dt;
    this.sy += this.svy * dt;
    // squat under power, dive under braking, lean out of the turn
    this.pitch = (-this.sx / G) * this.rollGain * 0.7;
    this.roll = (-this.sy / G) * this.rollGain;

    // --- gear selection: brake at a standstill engages reverse ------------------------------
    let throttle = this.engineOn ? c.throttle : 0;
    let brake = c.brake;
    if (this.gear === -1) {
      if (c.throttle > 0.1 && this.vLong > -0.6) this.gear = 1;
      else {
        throttle = this.engineOn ? c.brake : 0;
        brake = c.throttle;
      }
    } else if (c.brake > 0.1 && c.throttle < 0.1 && !c.handbrake && this.vLong < 0.6) this.gear = -1;
    this.reversing = this.gear === -1;
    this.braking = brake > 0.05;

    // --- engine and automatic gearbox -------------------------------------------------------
    const ratio = this.gear === -1 ? h.reverse : h.gears[this.gear - 1];
    const wheelRpm = (Math.abs(this.vLong) / h.wheelRadius) * (60 / (2 * Math.PI));
    const coupled = wheelRpm * ratio * h.finalDrive;
    // a slipping clutch keeps the revs up when pulling away
    const launch = h.idleRpm + throttle * (h.peakRpm - h.idleRpm) * 0.8;
    const goalRpm = Math.max(coupled, Math.min(launch, coupled + 2500 * throttle), h.idleRpm);
    this.rpm += (goalRpm - this.rpm) * Math.min(1, dt * 12);
    if (this.shiftT > 0) this.shiftT -= dt;
    else if (this.gear > 0) {
      if (this.rpm > h.redline * 0.93 && this.gear < h.gears.length && throttle > 0.2) this.shift(this.gear + 1);
      else if (this.gear > 1 && this.rpm < h.redline * 0.42) this.shift(this.gear - 1);
    }
    let engineT = 0;
    if (this.shiftT <= 0 && this.engineOn) {
      const limiter = this.rpm >= h.redline ? 0 : 1;
      engineT = h.peakTorque * this.torqueAt(this.rpm) * throttle * limiter * this.power;
    }
    const driveForce = (engineT * ratio * h.finalDrive * 0.88) / h.wheelRadius; // N at the road
    const dir = this.gear === -1 ? -1 : 1;

    // --- steering: less lock at speed --------------------------------------------------------
    // Past ~50 km/h the lock is what the tyres can use: the angle for a turn at the grip limit
    // plus a bit under the peak slip angle. A full keyboard press at 200 km/h is then a fast
    // lane change, not a 10° yank that spins the car.
    const muG = h.grip * G;
    const peakSlip = h.grip / h.cornering;
    const gripLock = (this.L * muG * 1.1) / Math.max(1, speed * speed) + peakSlip * 0.6;
    const lock = Math.min(h.steerLock / (1 + speed / 22), Math.max(gripLock, 0.035));
    const goal = c.steer * lock;
    const ds = goal - this.steerAngle;
    const rate = h.steerSpeed * Math.max(0.3, Math.min(1, lock / h.steerLock));
    const maxD = rate * dt * (Math.abs(goal) < Math.abs(this.steerAngle) ? 1.6 : 1);
    this.steerAngle += Math.max(-maxD, Math.min(maxD, ds));

    // --- loads with weight transfer ----------------------------------------------------------
    const wTot = m * G;
    const longT = (m * this.sx * h.cgHeight) / this.L;
    const front = Math.min(0.85 * wTot, Math.max(0.15 * wTot, (wTot * this.b) / this.L - longT));
    const rear = wTot - front;
    const track = this.model.axles.halfTrack * 2;
    const latT = (m * this.sy * h.cgHeight) / track;
    // lateral transfer split by axle, never lifting a wheel past its share
    const lf = Math.max(-front * 0.45, Math.min(front * 0.45, latT * (front / wTot)));
    const lr = Math.max(-rear * 0.45, Math.min(rear * 0.45, latT * (rear / wTot)));
    const loads = [front / 2 - lf, front / 2 + lf, rear / 2 - lr, rear / 2 + lr];

    const nDriven = this.wheels.filter((wh) => wh.driven).length;
    const tcs = h.tcs ?? true;
    const rearBias = h.drivetrain === 'AWD' ? (h.rearBias ?? 0.6) : 0;
    const p = body.getPosition();

    for (let i = 0; i < 4; i++) {
      const wh = this.wheels[i];
      wh.load = loads[i];
      const isRear = i >= 2;
      // world point and velocity of the contact patch
      const lx = wh.pos[0], ly = wh.pos[1];
      const wx = p.x + fx[0] * lx + fy[0] * ly;
      const wy = p.y + fx[1] * lx + fy[1] * ly;
      const rx = wx - p.x, ry = wy - p.y;
      const pvx = v.x - w * ry, pvy = v.y + w * rx;
      const sa = wh.steer ? this.steerAngle : 0;
      const wa = ang + sa;
      const tx = Math.cos(wa), ty = Math.sin(wa);
      const nx = -ty, ny = tx;
      const vx = pvx * tx + pvy * ty; // along the wheel
      const vy = pvx * nx + pvy * ny; // sideways
      wh.surface = this.surfaceAt(wx, wy);
      let mu = h.grip * wh.surface * (isRear ? h.rearGrip : 1);
      // the rear tyres are a little stiffer: the car settles into understeer, not a spin
      const stiff = h.cornering * (isRear ? 1.25 : 1);
      if (wh.popped) mu *= 0.45;
      const maxF = mu * wh.load;

      // longitudinal: drive / brake / handbrake
      let fLong = 0;
      let locked = false;
      if (wh.driven) {
        const share = h.drivetrain === 'AWD' ? (isRear ? rearBias : 1 - rearBias) / 2 : 1 / nDriven;
        let drive = driveForce * share;
        if (tcs && !c.handbrake) {
          // traction control: keep the drive under what this tyre can take with the cornering it is doing
          const latUse = Math.min(maxF * 0.8, Math.abs(stiff * wh.load * Math.atan2(vy, Math.max(Math.abs(vx), 1.5))));
          const cap = Math.sqrt(Math.max(0, maxF * maxF - latUse * latUse)) * 0.96;
          drive = Math.min(drive, Math.max(cap, maxF * 0.3));
        } else if (!c.handbrake) {
          // no traction control: the tyres break loose, but a driver feathers it after a moment
          drive = Math.min(drive, maxF * (Math.abs(this.vLong) < 9 ? 1.12 : 1.04));
        }
        fLong += dir * drive;
      }
      const brakeShare = (isRear ? 1 - h.brakeBias : h.brakeBias) / 2;
      let brakeF = (brake * h.brakeTorque * brakeShare) / h.wheelRadius;
      if (isRear && c.handbrake) {
        brakeF = Math.max(brakeF, maxF * 1.2);
        locked = true;
      }
      if (brakeF > 0) {
        if (h.abs && !locked) brakeF = Math.min(brakeF, maxF * 0.97);
        else if (brakeF > maxF) locked = true;
        // brakes never push backwards: at a crawl they just hold the wheel
        const stop = (Math.abs(vx) * m) / 4 / dt;
        fLong -= Math.sign(vx) * Math.min(brakeF, stop);
      }
      // rolling resistance
      fLong -= Math.sign(vx) * Math.min(h.rolling * wh.load * (wh.popped ? 4 : 1), (Math.abs(vx) * m) / 4 / dt);

      // lateral: slip angle -> force, saturating into a slide. The tyre carcass has to wind up
      // before the force builds (relaxation length): soft, tall tyres turn in later.
      const slipNow = Math.atan2(vy, Math.max(Math.abs(vx), 1.5));
      const kRel = Math.min(1, (Math.max(Math.abs(vx), 4) * dt) / this.relax);
      const slip = (this.slipLag[i] += (slipNow - this.slipLag[i]) * kRel);
      let fLat = -stiff * wh.load * slip;
      let latMax = maxF;
      if (locked) latMax *= isRear && c.handbrake ? h.handbrakeGrip : 0.5;
      // friction circle: wheelspin or braking eats into cornering grip
      if (Math.abs(fLong) > maxF) {
        wh.spin = Math.min(12, (Math.abs(fLong) - maxF) / (m * 0.15));
        fLong = Math.sign(fLong) * maxF * (locked ? 0.75 : 0.92);
        latMax *= locked ? 1 : 0.55;
      } else {
        wh.spin = locked ? Math.min(12, Math.abs(vx)) : 0;
        latMax = Math.sqrt(Math.max(0, latMax * latMax - fLong * fLong));
      }
      if (Math.abs(fLat) > latMax) {
        // past the limit the tyre slides: force drops a little (the drift)
        fLat = Math.sign(fLat) * latMax * 0.9;
        wh.slide = Math.abs(vy);
      } else wh.slide = Math.abs(vy) > 2.5 ? Math.abs(vy) : 0;
      // low speed: kill sideways creep without fighting the solver
      if (speed < 1) fLat = (-vy * m) / 4 / dt * 0.5;

      const Fx = tx * fLong + nx * fLat;
      const Fy = ty * fLong + ny * fLat;
      body.applyForce({ x: Fx, y: Fy }, { x: wx, y: wy }, true);
    }

    // --- stability control: brake the yaw that goes past what the steering asks for -----------
    this.hbT = c.handbrake ? 0 : this.hbT + dt;
    const esc = h.esc ?? 1;
    if (esc > 0 && this.hbT > 1.2 && speed > 5 && this.vLong > 2) {
      const wCap = (muG * 1.15) / speed;
      const want = Math.max(-wCap, Math.min(wCap, (this.vLong * Math.tan(this.steerAngle)) / this.L));
      const err = w - want;
      // only against oversteer: the car rotating more (or the other way) than asked
      if (Math.abs(err) > 0.04 && (Math.sign(err) === Math.sign(w) || Math.abs(w) < 0.02)) {
        const I = body.getInertia();
        const T = Math.max(-m * G * 2, Math.min(m * G * 2, -I * (err - Math.sign(err) * 0.04) * 6 * esc));
        body.applyTorque(T, true);
      }
    }

    // aerodynamic drag
    if (speed > 0.01) body.applyForceToCenter({ x: -h.drag * v.x * speed, y: -h.drag * v.y * speed }, true);
    // parked and nobody pressing anything: settle completely
    body.setLinearDamping(speed < 0.4 && throttle < 0.05 ? 4 : 0.02);
    body.setAngularDamping(speed < 0.4 ? 6 : 0.4);
  }

  private shift(to: number): void {
    this.gear = to;
    this.shiftT = this.h.shiftTime;
  }

  get speed(): number {
    return Math.abs(this.vLong);
  }
}
