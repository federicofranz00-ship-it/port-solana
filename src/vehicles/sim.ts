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
  private prevVLong = 0;
  private prevVLat = 0;
  readonly a: number; // cg -> front axle
  readonly b: number; // cg -> rear axle
  readonly L: number;
  braking = false;
  reversing = false;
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
    const m = body.getMass();
    const ang = body.getAngle();
    const fx: Vec = [Math.cos(ang), Math.sin(ang)];
    const fy: Vec = [-fx[1], fx[0]];
    const v = body.getLinearVelocity();
    const w = body.getAngularVelocity();
    this.vLong = v.x * fx[0] + v.y * fx[1];
    this.vLat = v.x * fy[0] + v.y * fy[1];
    this.ax = this.ax * 0.8 + ((this.vLong - this.prevVLong) / dt) * 0.2;
    this.ay = this.ay * 0.8 + ((this.vLat - this.prevVLat) / dt + w * this.vLong) * 0.2;
    this.prevVLong = this.vLong;
    this.prevVLat = this.vLat;
    const speed = Math.hypot(v.x, v.y);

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
    const lock = h.steerLock / (1 + speed / 22);
    const goal = c.steer * lock;
    const ds = goal - this.steerAngle;
    const maxD = h.steerSpeed * dt * (Math.abs(goal) < Math.abs(this.steerAngle) ? 1.6 : 1);
    this.steerAngle += Math.max(-maxD, Math.min(maxD, ds));

    // --- loads with weight transfer ----------------------------------------------------------
    const wTot = m * G;
    const longT = (m * this.ax * h.cgHeight) / this.L;
    const front = Math.max(0.15 * wTot, (wTot * this.b) / this.L - longT);
    const rear = Math.max(0.15 * wTot, wTot - front);
    const track = this.model.axles.halfTrack * 2;
    const latT = (m * this.ay * h.cgHeight) / track;
    const loads = [front / 2 - latT * 0.5, front / 2 + latT * 0.5, rear / 2 - latT * 0.5, rear / 2 + latT * 0.5].map((l) => Math.max(l, 0.05 * wTot));

    const nDriven = this.wheels.filter((wh) => wh.driven).length;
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
      if (wh.popped) mu *= 0.45;
      const maxF = mu * wh.load;

      // longitudinal: drive / brake / handbrake
      let fLong = 0;
      let locked = false;
      if (wh.driven) {
        const share = h.drivetrain === 'AWD' ? (isRear ? rearBias : 1 - rearBias) / 2 : 1 / nDriven;
        fLong += dir * driveForce * share;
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

      // lateral: slip angle -> force, saturating into a slide
      const slip = Math.atan2(vy, Math.max(Math.abs(vx), 1.5));
      let fLat = -h.cornering * wh.load * slip;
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
