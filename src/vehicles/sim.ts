import type { Body } from 'planck';
import type { Vec } from '../map/types';
import { wheelPositions, type Handling, type VehicleModel } from './model';

/**
 * Tyre and drivetrain model for one car, run every fixed step before the physics step.
 *
 * Every wheel spins at its own speed. Engine torque (through the gearbox) and the brakes turn it;
 * the tyre pushes the car in proportion to how much faster or slower it spins than the road goes
 * by (slip ratio), and sideways in proportion to its slip angle. Both share one friction limit
 * (load × grip × surface): past it the tyre slides, so wheelspin and locked wheels steal cornering
 * grip. ABS and traction control hold the slip where the tyre still has grip to steer with. The
 * engine revs follow the driven wheels, so a burnout flares the revs and a launch climbs with the
 * speed. Loads shift with acceleration through springs (weight transfer).
 */

export interface Controls {
  throttle: number;
  brake: number;
  /** -1 left .. 1 right */
  steer: number;
  handbrake: boolean;
  /** The driver is on a keyboard (digital brake and steering): ABS is always on, and braking eases the steering. */
  keys?: boolean;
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
/** Every car's brakes are this much stronger than its brakeTorque. */
const BRAKE_TORQUE_K = 2;
/** Under braking the tyres take this much more force along their length (shorter stops). */
const BRAKE_GRIP = 1.5;
/** A keyboard driver braking hard gets this share of the steering lock. */
const KEY_BRAKE_STEER = 0.4;
/** Extra pull at low speed (fraction of engine torque), fading out by ~120 km/h: arcade punch. */
const PUNCH = 0.6;
/** Extra grip along the tyre (driving and braking) at a standstill, fading out by ~110 km/h. */
const TRACTION = 0.5;
/** Wheel substeps per fixed step (the spin of a wheel is stiff against the road). */
const NS = 4;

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
  /** Heading of the velocity last step, and how fast the path is turning (rad/s). */
  private prevVelAng = NaN;
  private pathRate = 0;
  /** Sprung body: the acceleration the springs have taken up so far (m/s²) and its rate. */
  private sx = 0;
  /** Two wheels: it leans into turns, so no load moves across (the four-wheel model's "track" is only the tyre width). */
  private bike = false;
  private sy = 0;
  private svx = 0;
  private svy = 0;
  /** Body sway for drawing (m, car frame): + x = toward the nose, + y = toward the right side. */
  pitch = 0;
  roll = 0;
  /** Tyre slip angles as the tyres have built them up (relaxation). */
  private slipLag = [0, 0, 0, 0];
  private inertiaSet = -1;
  /** Wheel spin (rad/s, + = rolling forward). */
  readonly omega = [0, 0, 0, 0];
  private omegaInit = false;
  /** Wheel + tyre inertia, and the engine's (seen through the gearbox by the driven wheels). */
  private readonly Iw: number;
  private readonly Ie: number;
  /** The clutch is slipping (pulling away). */
  clutchSlip = false;
  /** Brake + throttle on a rear-drive car without traction control: fronts held, rears spinning. */
  lineLock = false;
  /** Driver aids forced on (AI drivers): traction control, brake override, no burnouts. */
  assist = false;
  /** Seconds the driven tyres have been spinning on full throttle (the driver catches it after ~1 s). */
  private spinT = 0;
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
    this.bike = !!model.bike;
    this.Iw = 0.01 * this.h.mass * this.h.wheelRadius * this.h.wheelRadius;
    this.Ie = 0.00012 * this.h.mass;
  }

  /** Match the wheels to the body's speed (after it was moved or launched by hand). */
  syncWheels(body: Body): void {
    const v = body.getLinearVelocity(), a = body.getAngle();
    const vl = v.x * Math.cos(a) + v.y * Math.sin(a);
    this.omega.fill(vl / this.h.wheelRadius);
    this.omegaInit = true;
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
    const velAng = Math.atan2(v.y, v.x);
    if (speed > 3 && !Number.isNaN(this.prevVelAng)) {
      const dA = Math.atan2(Math.sin(velAng - this.prevVelAng), Math.cos(velAng - this.prevVelAng));
      this.pathRate = this.pathRate * 0.7 + (dA / dt) * 0.3;
    } else this.pathRate = 0;
    this.prevVelAng = velAng;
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

    // --- engine, clutch and automatic gearbox ---------------------------------------------
    if (!this.omegaInit) this.syncWheels(body);
    const tcs = (h.tcs ?? true) || this.assist;
    // brake and throttle together: a burnout on a rear-drive car with no traction control (the
    // front brakes hold it); anywhere else the brake wins
    this.lineLock = !tcs && h.drivetrain === 'RWD' && this.gear === 1 && c.throttle > 0.5 && c.brake > 0.5 && !c.handbrake && this.vLong < 6;
    if (!this.lineLock && this.gear === 1 && brake > 0.1 && (tcs || this.vLong >= 6)) throttle = 0;
    const r = h.wheelRadius;
    const gr = (this.gear === -1 ? h.reverse : h.gears[this.gear - 1]) * h.finalDrive;
    const dir = this.gear === -1 ? -1 : 1;
    const driven = this.wheels.map((wh, i) => (wh.driven ? i : -1)).filter((i) => i >= 0);
    let meanOm = 0;
    for (const i of driven) meanOm += this.omega[i] / driven.length;
    const toRpm = (60 / (2 * Math.PI)) * gr;
    const wheelRpm = Math.abs(meanOm) * toRpm;
    const roadRpm = (Math.abs(this.vLong) / r) * toRpm;
    // the clutch slips only until the wheels catch up with a modest launch rpm
    const launch = h.idleRpm + throttle * (h.peakRpm - h.idleRpm) * 0.5;
    this.clutchSlip = throttle > 0.05 && wheelRpm < launch;
    const goalRpm = Math.max(this.clutchSlip ? launch : wheelRpm, h.idleRpm);
    this.rpm += (goalRpm - this.rpm) * Math.min(1, dt * 18);
    // the gearbox goes by road speed, so a burnout holds first gear on the limiter
    if (this.shiftT > 0) this.shiftT -= dt;
    else if (this.gear > 0 && !this.lineLock) {
      const up = roadRpm > h.redline * 0.9 || (wheelRpm > h.redline * 0.97 && wheelRpm < roadRpm * 1.15);
      if (up && this.gear < h.gears.length && throttle > 0.2) this.shift(this.gear + 1);
      else if (this.gear > 1 && roadRpm < h.redline * 0.42) this.shift(this.gear - 1);
    }
    let engineT = 0;
    if (this.engineOn) {
      const limiter = this.rpm >= h.redline ? 0 : 1;
      engineT = h.peakTorque * this.torqueAt(this.rpm) * throttle * limiter * this.power;
      // a shift only dips the drive
      if (this.shiftT > 0) engineT *= 0.35;
    }
    const punch = 1 + PUNCH * Math.max(0, 1 - speed / 33);
    let wheelT = engineT * gr * 0.88 * punch * dir; // total at the driven wheels, N·m
    // engine braking off the throttle
    if (this.engineOn && throttle < 0.05 && !this.clutchSlip)
      wheelT -= Math.sign(meanOm) * h.peakTorque * 0.05 * (0.4 + this.rpm / h.redline) * gr;
    const coupled = !this.clutchSlip && this.shiftT <= 0 && this.engineOn;
    const IeWheel = coupled ? (this.Ie * gr * gr) / driven.length : 0;

    // --- steering: less lock at speed --------------------------------------------------------
    // Past ~50 km/h the lock is what the tyres can use: the angle for a turn at the grip limit
    // plus a bit under the peak slip angle. A full keyboard press at 200 km/h is then a fast
    // lane change, not a 10° yank that spins the car.
    const muG = h.grip * G;
    const peakSlip = h.grip / h.cornering;
    const gripLock = (this.L * muG * 1.1) / Math.max(1, speed * speed) + peakSlip * 0.6;
    const lock = Math.min(h.steerLock / (1 + speed / 22), Math.max(gripLock, 0.035));
    const keyBrake = !!c.keys && this.braking && this.gear > 0 && !c.handbrake;
    const goal = c.steer * lock * (keyBrake ? 1 - (1 - KEY_BRAKE_STEER) * Math.min(1, brake) : 1);
    const ds = goal - this.steerAngle;
    const rate = h.steerSpeed * Math.max(0.3, Math.min(1, lock / h.steerLock));
    const maxD = rate * dt * (Math.abs(goal) < Math.abs(this.steerAngle) ? 1.6 : 1);
    this.steerAngle += Math.max(-maxD, Math.min(maxD, ds));

    // --- loads with weight transfer ----------------------------------------------------------
    // (the strong arcade brakes shift no more weight than a 0.5 g stop would: the rears keep
    // enough grip to hold the tail in line while braking into a turn)
    const brakingFwd = this.braking && !this.lineLock && !c.handbrake && this.gear > 0;
    const wTot = m * G;
    const sxT = brakingFwd ? Math.max(this.sx, -0.5 * G) : this.sx;
    const longT = (m * sxT * h.cgHeight) / this.L;
    const front = Math.min(0.85 * wTot, Math.max(0.15 * wTot, (wTot * this.b) / this.L - longT));
    const rear = wTot - front;
    const track = this.model.axles.halfTrack * 2;
    const latT = this.bike ? 0 : (m * this.sy * h.cgHeight) / track;
    // lateral transfer split by axle, never lifting a wheel past its share
    const lf = Math.max(-front * 0.45, Math.min(front * 0.45, latT * (front / wTot)));
    const lr = Math.max(-rear * 0.45, Math.min(rear * 0.45, latT * (rear / wTot)));
    const loads = [front / 2 - lf, front / 2 + lf, rear / 2 - lr, rear / 2 + lr];

    const rearBias = h.drivetrain === 'AWD' ? (h.rearBias ?? 0.6) : 0;
    const p = body.getPosition();
    const absOn = h.abs || this.assist || !!c.keys;
    const kx = (1 + TRACTION * Math.max(0, 1 - speed / 30)) * (brakingFwd ? BRAKE_GRIP : 1);
    // no traction control: the tyres light up when you floor it, and after about a second the
    // driver feathers the throttle so it hooks up (a burnout on the brake is never caught)
    const spinning = this.wheels.some((wh) => wh.driven && wh.spin > 3);
    // (once caught it stays hooked up until the throttle is lifted)
    if (throttle < 0.3 || tcs || this.lineLock) this.spinT = 0;
    else if (spinning || this.spinT > 1) this.spinT += dt;
    const feather = !tcs && !this.lineLock && this.spinT > 1;

    for (let i = 0; i < 4; i++) {
      const wh = this.wheels[i];
      const load = (wh.load = loads[i]);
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
      // the rear tyres are a little stiffer: the car settles into understeer, not a spin
      const stiff = h.cornering * (isRear ? 1.25 : 1);
      const hbLocked = isRear && c.handbrake;
      const lim = mu * load * (hbLocked ? 0.75 + 0.25 * h.handbrakeGrip : 1);

      // slip angle, built up over the tyre's relaxation length
      const slipNow = Math.atan2(vy, Math.max(Math.abs(vx), 1.5));
      const kRel = Math.min(1, (Math.max(Math.abs(vx), 4) * dt) / this.relax);
      const alpha = (this.slipLag[i] += (slipNow - this.slipLag[i]) * kRel);
      const Fy0 = -stiff * load * alpha;
      const V = Math.max(Math.abs(vx), 3);
      // longitudinal stiffness equals the cornering one: a sliding tyre then pushes against its
      // sliding direction, as a real one does
      const Cx = stiff * load;
      const tyre = (om: number): [number, number, boolean] => {
        const Fx0 = (Cx * (om * r - vx)) / V;
        // friction ellipse: a little more grip along the tyre than across it at low speed
        const e = Math.hypot(Fx0 / kx, Fy0) / lim;
        if (e <= 1) return [Fx0, Fy0, false];
        const k = (1 / e) * (1 - 0.1 * Math.min(1, e - 1));
        return [Fx0 * k, Fy0 * k, true];
      };

      // torques on this wheel
      let Td = 0;
      if (wh.driven) Td = wheelT * (h.drivetrain === 'AWD' ? (isRear ? rearBias : 1 - rearBias) / 2 : 1 / driven.length);
      const brakeShare = (isRear ? 1 - h.brakeBias : h.brakeBias) / 2;
      let Tb = this.lineLock && isRear ? 0 : (brake * h.brakeTorque * BRAKE_TORQUE_K * brakeShare) * (this.lineLock ? 1.6 : 1);
      if (hbLocked) Tb = Math.max(Tb, h.brakeTorque * 0.6);
      const Iw = this.Iw + (wh.driven ? IeWheel : 0);
      // ABS / traction control: the largest slip ratio allowed, leaving grip to steer with
      // (braking hard, the brakes come first: less of the grip is kept back for steering)
      const keep = brakingFwd ? 0.8 - 0.3 * Math.min(1, brake) : 0.8;
      const fxRoom = kx * Math.sqrt(Math.max(0, lim * lim - Math.min(Fy0 * Fy0, (keep * lim) ** 2)));
      let kMax = Infinity;
      if (absOn && brake > 0.05 && !hbLocked && Math.abs(vx) > 2) {
        // the rears put cornering first (they are light under braking): their brakes let off as
        // far as it takes to keep the tail in line
        // (on a keyboard, braking in a turn, the rears hold back further still: no spinning out)
        const rearK = c.keys && Math.abs(this.steerAngle) > 0.01 ? 0.15 : 0.8;
        const room = isRear ? kx * Math.sqrt(Math.max(0, lim * lim - Fy0 * Fy0)) * rearK : fxRoom;
        kMax = (0.9 * room) / Cx;
      }
      if ((tcs || feather) && wh.driven && !c.handbrake) kMax = Math.min(kMax, ((feather ? 0.96 : 0.92) * fxRoom) / Cx);

      let sFx = 0, sFy = 0, sat = false;
      const hs = dt / NS;
      for (let k = 0; k < NS; k++) {
        const om = this.omega[i];
        const [Fx] = tyre(om);
        // implicit in the tyre's grip so a stiff tyre doesn't make the wheel ring
        const K = Math.hypot(Fx / kx, Fy0) < lim * 0.999 ? (Cx * r * r) / V : 0;
        let om2 = om + (hs * (Td - Fx * r)) / (Iw + hs * K);
        // brakes: friction toward zero, holding the wheel still if they can
        if (Tb > 0) {
          const dOm = (hs * Tb) / (Iw + hs * K);
          om2 = Math.abs(om2) <= dOm ? 0 : om2 - Math.sign(om2) * dOm;
        }
        if (kMax < Infinity) {
          const sLim = kMax * V;
          const sl = om2 * r - vx;
          if (sl > sLim) om2 = (vx + sLim) / r;
          else if (sl < -sLim) om2 = (vx - sLim) / r;
        }
        this.omega[i] = om2;
        const [fX, fY, st] = tyre(om2);
        sFx += fX / NS;
        sFy += fY / NS;
        sat ||= st;
      }
      let fLong = sFx;
      let fLat = sFy;
      // rolling resistance
      fLong -= Math.sign(vx) * Math.min(h.rolling * load * (wh.popped ? 4 : 1), (Math.abs(vx) * m) / 4 / dt);
      // smoke and marks only when the tyre really is past its grip
      const sWheel = Math.abs(this.omega[i] * r - vx);
      wh.spin = sat && sWheel > 1 ? Math.min(30, sWheel) : 0;
      wh.slide = sat ? Math.abs(vy) : 0;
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
      const I = body.getInertia();
      let T = 0;
      if (Math.abs(err) > 0.04 && (Math.sign(err) === Math.sign(w) || Math.abs(w) < 0.02))
        T = -I * (err - Math.sign(err) * 0.04) * 8 * esc;
      // sideslip: the nose swinging out past the path (beyond ~6°, which normal cornering never
      // reaches) is pulled back toward it, as braking the outer front wheel does
      const slipB = Math.atan2(Math.sin(ang - velAng), Math.cos(ang - velAng));
      // (a weaker setting, the muscle cars, lets the tail hang out to ~20° first)
      const over = Math.abs(slipB) - (0.1 + (1 - esc) * 0.6);
      if (over > 0) {
        const goalW = this.pathRate - Math.sign(slipB) * over * 4;
        const e2 = w - goalW;
        if (Math.sign(e2) === Math.sign(slipB)) T += -I * e2 * 14 * esc;
      }
      if (T) body.applyTorque(Math.max(-m * G * 3, Math.min(m * G * 3, T)), true);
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
