import type { Body } from 'planck';
import type { Vec } from '../map/types';
import { wheelPositions, type Handling, type VehicleModel } from './model';

/**
 * Driving model for one vehicle, run every fixed step before the physics step (see
 * docs/vehicles.md, "Handling").
 *
 * Built to be easy to drive and hard to master:
 *
 * - Tyres grip progressively up to a peak slip angle, then let go a little (`falloff`): a slide is
 *   a state you hold with throttle and steering, not an instant spin.
 * - Each tyre has one friction budget (load × grip × surface) shared between driving or braking
 *   and cornering. Power on a rear-drive car eats the rears' cornering grip (power oversteer);
 *   on a front-drive car the fronts' (understeer). Locked wheels (handbrake, or brakes without
 *   ABS) slide against their direction of travel.
 * - Weight moves with the body on its springs, and a loaded tyre grips less per kilo: braking
 *   into a turn lightens the rear and rotates the car, power settles it.
 * - The front wheels follow the slide (`align`, like the caster of a real car): steering is about
 *   where the car is going, not where it points. Let go in a drift and it straightens; steer
 *   into the slide to hold it; steer away to tighten it.
 * - A spin guard pulls the car back past a sideslip that depends on the class (`guard`): wide
 *   for SUVs and family cars, loose for muscle cars, which can be spun.
 */

export interface Controls {
  throttle: number;
  brake: number;
  /** -1 left .. 1 right */
  steer: number;
  handbrake: boolean;
  /** The driver is on a keyboard (digital brake and steering): ABS is always on. */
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
const BRAKE_TORQUE_K = 3;
/** Under braking the tyres take this much more force along their length (short arcade stops). */
const BRAKE_GRIP = 2;
/** Shape of a braking tyre's grip limit: 2 = circle (braking takes cornering grip one for one), more = squarer. */
const BRAKE_P = 3;
/** Engine braking with no pedal pressed, in g (at about half the rev range). */
const ENGINE_BRAKE = 0.16;
/** Share of the engine braking that goes through the driven tyres. */
const LIFT_SHARE = 0.2;
/** Extra pull at low speed (fraction of engine torque), fading out by ~120 km/h: arcade punch. */
const PUNCH = 0.3;
/** Extra grip along the tyre (driving and braking) at a standstill, fading out by ~110 km/h. */
const TRACTION = 0.45;
/** Grip lost per unit of load above a tyre's static share (tyre load sensitivity). */
const LOAD_SENS = 0.12;
/** The rear tyres have this much more grip than the front: at the limit the front lets go first
 * (gentle understeer), unless the model's rearGrip takes it back (the muscle cars). */
const REAR_MARGIN = 1.1;
/** Sideslip (rad) that counts as a drift (HUD, score, smoke). */
export const DRIFT_ANGLE = 0.2;

/**
 * Class feel: springHz, damping, yawInertia, relax (m), roll (m/g), falloff (grip lost past the
 * peak slip), align (how far the front wheels follow the slide), guard (sideslip, degrees, where
 * the spin guard steps in).
 */
type Feel = [number, number, number, number, number, number, number, number];
const FEEL: Record<string, Feel> = {
  super: [2.4, 0.65, 1.0, 0.3, 0.053, 0.12, 0.85, 55],
  sports: [2.1, 0.6, 1.0, 0.32, 0.068, 0.15, 0.85, 60],
  muscle: [1.5, 0.45, 1.1, 0.45, 0.112, 0.22, 0.72, 65],
  sedan: [1.6, 0.5, 1.1, 0.4, 0.098, 0.12, 0.95, 42],
  taxi: [1.5, 0.45, 1.1, 0.45, 0.105, 0.12, 0.95, 42],
  police: [1.8, 0.55, 1.1, 0.4, 0.09, 0.13, 0.9, 50],
  compact: [1.7, 0.5, 1.05, 0.38, 0.098, 0.1, 0.95, 42],
  suv: [1.15, 0.42, 1.3, 0.6, 0.165, 0.1, 0.95, 34],
  pickup: [1.2, 0.4, 1.3, 0.6, 0.165, 0.15, 0.85, 50],
  van: [1.15, 0.4, 1.35, 0.65, 0.18, 0.1, 0.95, 30],
  truck: [1.0, 0.4, 1.5, 0.8, 0.195, 0.08, 1, 24],
  bus: [0.9, 0.4, 1.6, 0.9, 0.195, 0.08, 1, 20],
  moto: [2.0, 0.6, 1.0, 0.25, 0, 0.15, 0.55, 35],
  scooter: [2.0, 0.6, 1.0, 0.25, 0, 0.1, 0.6, 28],
};

/** Steering lock (rad) an AI driver can count on at a speed (the player gets a little more at speed). */
export function steerLockAt(h: Handling, speed: number): number {
  return h.steerLock / (1 + speed / 22);
}

/** Lateral force of a tyre as a share of its grip, by slip over the peak slip: progressive, then a gentle drop. */
function curve(x: number, falloff: number): number {
  if (x <= 1) return x * (2 - x);
  const t = Math.min(1, (x - 1) / 2);
  return 1 - falloff * t * (2 - t);
}

export class VehicleSim {
  readonly h: Handling;
  readonly wheels: WheelState[];
  steerAngle = 0;
  /** The steering the driver asked for (rate limited), without the wheels following the slide. */
  private steerIn = 0;
  /** 1..n forward, -1 reverse, 0 neutral. */
  gear = 1;
  rpm: number;
  shiftT = 0;
  /** Engine health 0..1 scales torque (damage). */
  power = 1;
  engineOn = true;
  /** Forward speed (m/s, signed), local lateral speed. */
  vLong = 0;
  vLat = 0;
  /** Sideslip: angle of the velocity off the car's heading (rad, + = sliding toward the right side). */
  slip = 0;
  private ax = 0;
  private ay = 0;
  private prevVx = 0;
  private prevVy = 0;
  readonly a: number; // cg -> front axle
  readonly b: number; // cg -> rear axle
  readonly L: number;
  braking = false;
  reversing = false;
  /** Seconds since the handbrake was let go (the spin guard waits for a handbrake turn to finish). */
  private hbT = 99;
  private prevVelAng = NaN;
  private pathRate = 0;
  /** Sprung body: the acceleration the springs have taken up so far (m/s²) and its rate. */
  private sx = 0;
  private sy = 0;
  private svx = 0;
  private svy = 0;
  /** Two wheels: it leans into turns, so no load moves across. */
  private bike = false;
  /** Body sway for drawing (m, car frame): + x = toward the nose, + y = toward the right side. */
  pitch = 0;
  roll = 0;
  /** Lean of a bike into the turn (rad, + = right), for drawing. */
  lean = 0;
  /** Tyre slip angles as the tyres have built them up (relaxation). */
  private slipLag = [0, 0, 0, 0];
  /** Grip left along each tyre after cornering, and its whole grip along (for ABS). */
  private room = [0, 0, 0, 0];
  private capX = [0, 0, 0, 0];
  /** Last tyre forces (along, across, grip limit), for tools/trace-drive.ts. */
  readonly dbg: [number, number, number][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  private inertiaSet = -1;
  /** How much faster the driven tyres turn than the road (m/s): wheelspin. */
  private wspin = 0;
  /** The clutch is slipping (pulling away). */
  clutchSlip = false;
  /** Brake + throttle on a rear-drive car without traction control: fronts held, rears spinning. */
  lineLock = false;
  /** Driver aids forced on (AI drivers): traction control, ABS, stability control, no burnouts. */
  assist = false;
  /** Seconds the driven tyres have been spinning on full throttle (the driver catches it after ~1 s). */
  private spinT = 0;
  readonly springHz: number;
  readonly damping: number;
  readonly yawInertia: number;
  readonly relax: number;
  readonly rollGain: number;
  readonly falloff: number;
  readonly align: number;
  readonly guard: number;
  /** Peak slip angle of the front and rear tyres (rad). */
  private readonly peakF: number;
  private readonly peakR: number;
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
    const h = this.h;
    this.springHz = h.springHz ?? f[0];
    this.damping = h.damping ?? f[1];
    this.yawInertia = h.yawInertia ?? f[2];
    this.relax = h.relax ?? f[3];
    this.rollGain = model.bike ? 0 : (h.roll ?? f[4]);
    this.falloff = h.falloff ?? f[5];
    this.align = h.align ?? f[6];
    this.guard = ((h.guard ?? f[7]) * Math.PI) / 180;
    this.bike = !!model.bike;
    // the tyre's cornering stiffness sets how soon it peaks; the rears a little sooner (stiffer),
    // so cars settle into mild understeer at the limit
    this.peakF = (2 * h.grip) / h.cornering;
    this.peakR = this.peakF / 1.2;
  }

  /** Match the wheels to the body's speed (after it was moved or launched by hand). */
  syncWheels(_body?: Body): void {
    this.wspin = 0;
    this.slipLag.fill(0);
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

  /** Is the car sliding sideways (drifting)? */
  get drifting(): boolean {
    return Math.abs(this.slip) > DRIFT_ANGLE && Math.abs(this.slip) < 2 && this.vLong > 4;
  }

  /**
   * Boats: thrust along the hull, water drag that sets the top speed, a keel that bleeds off
   * sideways drift, and a rudder that only bites with water flowing past it (speed or prop wash).
   * Off the water (run aground) the hull just grinds to a stop.
   */
  private stepBoat(body: Body, c: Controls, dt: number): void {
    const B = this.model.boat!;
    const m = body.getMass();
    const I = body.getInertia();
    const ang = body.getAngle();
    const fx: Vec = [Math.cos(ang), Math.sin(ang)];
    const fy: Vec = [-fx[1], fx[0]];
    const v = body.getLinearVelocity();
    const w = body.getAngularVelocity();
    this.vLong = v.x * fx[0] + v.y * fx[1];
    this.vLat = v.x * fy[0] + v.y * fy[1];
    const speed = Math.hypot(v.x, v.y);
    this.slip = speed > 1 ? Math.atan2(this.vLat, Math.abs(this.vLong)) : 0;
    const p = body.getPosition();
    const afloat = this.surfaceAt(p.x + fx[0] * this.model.length * 0.3, p.y + fx[1] * this.model.length * 0.3) < 0.5;
    const on = this.engineOn ? 1 : 0;
    // throttle ahead, brake astern (the brake is the reverse lever)
    const lever = (c.throttle - c.brake * 0.4) * on * (afloat ? 1 : 0);
    this.reversing = lever < -0.05 && this.vLong < 0.8;
    this.braking = c.brake > 0.1 && this.vLong > 0.8;
    this.gear = this.reversing ? -1 : 1;
    const thrust = lever * B.accel * m * this.power;
    body.applyForceToCenter({ x: fx[0] * thrust, y: fx[1] * thrust }, true);
    // water drag along the hull: quadratic, balancing full thrust at the top speed (more astern)
    const k = (B.accel * m) / (B.top * B.top);
    const fl = -k * this.vLong * Math.abs(this.vLong) * (this.vLong < 0 ? 2.5 : 1) - m * 0.12 * this.vLong;
    body.applyForceToCenter({ x: fx[0] * fl, y: fx[1] * fl }, true);
    // the keel: sideways drift dies away
    const lat = -this.vLat * Math.min(1, B.keel * dt) * m;
    body.applyLinearImpulse({ x: fy[0] * lat, y: fy[1] * lat }, p, true);
    // rudder: wants a yaw rate that grows with the flow past it; backwards it steers the other way
    this.steerIn += Math.max(-dt * 3, Math.min(dt * 3, c.steer - this.steerIn));
    this.steerAngle = this.steerIn * 0.5;
    const flow = Math.min(1, (Math.abs(this.vLong) + Math.abs(lever) * 2.5) / Math.max(3, B.top * 0.35));
    const wWant = this.steerIn * B.turn * flow * (this.vLong < -0.3 ? -1 : 1);
    body.applyTorque(I * (wWant - w) * 3, true);
    if (!afloat) {
      // aground: the hull drags on the bottom
      body.setLinearDamping(3);
      body.setAngularDamping(4);
    } else {
      body.setLinearDamping(speed < 0.3 && Math.abs(lever) < 0.05 ? 0.6 : 0.05);
      body.setAngularDamping(0.8);
    }
    // the engine note follows the lever and the speed
    const h = this.h;
    const load = Math.min(1, 0.15 + Math.abs(lever) * 0.55 + (speed / B.top) * 0.35);
    this.rpm = this.engineOn ? h.idleRpm + (h.redline * 0.85 - h.idleRpm) * load : 0;
    // drawing: the bow lifts under power, the hull leans out of the turn
    this.pitch = this.pitch * 0.92 + lever * Math.min(1, speed / 4) * 0.003 * this.model.length;
    this.roll = this.roll * 0.9 - w * Math.min(1, speed / 6) * 0.012 * this.model.width;
    this.lean = 0;
    for (const wh of this.wheels) (wh.slide = 0), (wh.spin = 0), (wh.surface = 0);
  }

  step(body: Body, c: Controls, dt: number): void {
    if (this.model.boat) return this.stepBoat(body, c, dt);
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
    const speed = Math.hypot(v.x, v.y);
    this.slip = speed > 2 ? Math.atan2(this.vLat, Math.abs(this.vLong)) * (this.vLong < 0 ? -1 : 1) : 0;
    // real acceleration of the body (world velocity change), seen in the car's frame
    const awx = (v.x - this.prevVx) / dt, awy = (v.y - this.prevVy) / dt;
    this.prevVx = v.x;
    this.prevVy = v.y;
    const G2 = G * 1.6;
    const clampA = (x: number) => Math.max(-G2, Math.min(G2, x));
    this.ax = this.ax * 0.8 + clampA(awx * fx[0] + awy * fx[1]) * 0.2;
    this.ay = this.ay * 0.8 + clampA(awx * fy[0] + awy * fy[1]) * 0.2;
    const velAng = Math.atan2(v.y, v.x);
    if (speed > 3 && !Number.isNaN(this.prevVelAng)) {
      const dA = Math.atan2(Math.sin(velAng - this.prevVelAng), Math.cos(velAng - this.prevVelAng));
      this.pathRate = this.pathRate * 0.7 + (dA / dt) * 0.3;
    } else this.pathRate = 0;
    this.prevVelAng = velAng;
    // springs and dampers: the body takes up the acceleration over a few tenths of a second
    const om = 2 * Math.PI * this.springHz, zeta = this.damping;
    this.svx += (om * om * (this.ax - this.sx) - 2 * zeta * om * this.svx) * dt;
    this.svy += (om * om * (this.ay - this.sy) - 2 * zeta * om * this.svy) * dt;
    this.sx += this.svx * dt;
    this.sy += this.svy * dt;
    // squat under power, dive under braking, lean out of the turn (bikes lean in)
    this.pitch = (-this.sx / G) * this.rollGain * 0.7;
    this.roll = (-this.sy / G) * this.rollGain;
    this.lean = this.bike ? Math.max(-0.8, Math.min(0.8, Math.atan(this.sy / G))) : 0;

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
    const tcs = (h.tcs ?? true) || this.assist;
    this.lineLock = !tcs && h.drivetrain === 'RWD' && this.gear === 1 && c.throttle > 0.5 && c.brake > 0.5 && !c.handbrake && this.vLong < 6;
    if (!this.lineLock && this.gear === 1 && brake > 0.1 && (tcs || this.vLong >= 6)) throttle = 0;
    const r = h.wheelRadius;
    const gr = (this.gear === -1 ? h.reverse : h.gears[this.gear - 1]) * h.finalDrive;
    const dir = this.gear === -1 ? -1 : 1;
    const nDriven = this.wheels.filter((wh) => wh.driven).length;
    const toRpm = (60 / (2 * Math.PI)) * gr;
    const roadRpm = (Math.abs(this.vLong) / r) * toRpm;
    const wheelRpm = ((Math.abs(this.vLong) + this.wspin) / r) * toRpm;
    const launch = h.idleRpm + throttle * (h.peakRpm - h.idleRpm) * 0.5;
    this.clutchSlip = throttle > 0.05 && wheelRpm < launch;
    const goalRpm = Math.max(this.clutchSlip ? launch : wheelRpm, h.idleRpm);
    this.rpm += (goalRpm - this.rpm) * Math.min(1, dt * 18);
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
      if (this.shiftT > 0) engineT *= 0.35;
    }
    const punch = 1 + PUNCH * Math.max(0, 1 - speed / 33);
    let driveF = (engineT * gr * 0.88 * punch * dir) / r; // total at the driven wheels, N
    let coastF = 0;
    if (this.engineOn && throttle < 0.05 && !this.clutchSlip && Math.abs(this.vLong) > 0.5)
      // engine braking off the pedals: about the same for every car (ENGINE_BRAKE g, more at high
      // revs), fading out at walking pace. Only a share goes through the driven tyres (a hint of
      // lift-off rotation); the rest slows the whole car, so lifting mid-corner never spins it.
      coastF = m * G * ENGINE_BRAKE * (0.5 + 0.7 * Math.min(1, this.rpm / h.redline)) * Math.min(1, speed / 3);
      driveF -= Math.sign(this.vLong) * coastF * LIFT_SHARE;
      coastF *= 1 - LIFT_SHARE;

    // --- steering -------------------------------------------------------------------------------
    // the lock shrinks with speed, and past ~50 km/h to what the tyres can use; the driver's
    // wheel turns at steerSpeed
    const muG = h.grip * G;
    const gripLock = (this.L * muG * 1.1) / Math.max(1, speed * speed) + this.peakF * 0.3;
    const lockBase = h.steerLock / (1 + speed / 22);
    // sliding (or pulling the handbrake) the driver gets the whole lock back: drifting needs angle
    const loose = c.handbrake ? 1 : Math.max(0, Math.min(1, (Math.abs(this.slip) - 0.15) / 0.2));
    const lockGrip = Math.min(lockBase, Math.max(gripLock, 0.04));
    const lock = lockGrip + (lockBase - lockGrip) * loose;
    // a bike cannot brake hard and lean hard at once: braking takes the steering
    const goal = c.steer * lock * (this.bike && this.braking && this.gear > 0 ? 1 - 0.6 * Math.min(1, brake) : 1);
    const rate = h.steerSpeed * Math.max(0.3, Math.min(1, lock / h.steerLock));
    const maxD = rate * dt * (Math.abs(goal) < Math.abs(this.steerIn) || Math.sign(goal) !== Math.sign(this.steerIn) ? 1.8 : 1);
    this.steerIn += Math.max(-maxD, Math.min(maxD, goal - this.steerIn));
    // the front wheels follow the slide: past a few degrees of sideslip they turn toward where
    // the car is going (in a normal turn the sideslip stays under that)
    let follow = 0;
    if (this.gear > 0 && this.vLong > 2 && Math.abs(this.slip) < 1.7) {
      const k = (this.assist ? 0.6 : this.align) * Math.min(1, (speed - 2) / 5);
      follow = Math.sign(this.slip) * Math.max(0, Math.abs(this.slip) - 0.05) * k;
    }
    const want = Math.max(-h.steerLock, Math.min(h.steerLock, this.steerIn + follow));
    const fast = 9 * dt;
    this.steerAngle += Math.max(-fast, Math.min(fast, want - this.steerAngle));

    // --- loads with weight transfer ----------------------------------------------------------
    // (the strong arcade brakes shift no more weight than a 0.6 g stop would)
    const brakingFwd = this.braking && !this.lineLock && !c.handbrake && this.gear > 0;
    const wTot = m * G;
    const sxT = Math.max(this.sx, -0.5 * G);
    const longT = (m * sxT * h.cgHeight) / this.L;
    const front = Math.min(0.85 * wTot, Math.max(0.15 * wTot, (wTot * this.b) / this.L - longT));
    const rear = wTot - front;
    const track = this.model.axles.halfTrack * 2;
    const latT = this.bike ? 0 : (m * this.sy * h.cgHeight) / track;
    const lf = Math.max(-front * 0.45, Math.min(front * 0.45, latT * (front / wTot)));
    const lr = Math.max(-rear * 0.45, Math.min(rear * 0.45, latT * (rear / wTot)));
    // (sy is the acceleration toward the right side: the weight goes to the other side, the outside)
    const loads = [front / 2 + lf, front / 2 - lf, rear / 2 + lr, rear / 2 - lr];
    const N0 = wTot / 4;

    const rearBias = h.drivetrain === 'AWD' ? (h.rearBias ?? 0.6) : 0;
    const p = body.getPosition();
    const absOn = h.abs || this.assist || !!c.keys;
    const kx = brakingFwd ? BRAKE_GRIP : 1 + TRACTION * Math.max(0, 1 - speed / 30);
    // no traction control: flooring it lights the tyres; after about a second the driver feathers
    // the throttle so it hooks up (until the throttle is lifted). A burnout on the brake is never caught.
    if (throttle < 0.3 || tcs || this.lineLock) this.spinT = 0;
    else if (this.wspin > 3 || this.spinT > 0) this.spinT += dt;
    const feather = !tcs && !this.lineLock && this.spinT > 1;
    let spinDemand = 0;
    const drifting = Math.abs(this.slip) > 0.18 && this.vLong > 4;

    for (let i = 0; i < 4; i++) {
      const wh = this.wheels[i];
      const load = (wh.load = loads[i]);
      const isRear = i >= 2;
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
      let mu = h.grip * wh.surface * (isRear ? h.rearGrip * REAR_MARGIN : 1);
      if (wh.popped) mu *= 0.45;
      // a heavily loaded tyre grips a little less per kilo
      const cap = Math.max(0, mu * load * (1 - LOAD_SENS * (load / N0 - 1)));

      // slip angle, built up over the tyre's relaxation length
      const slipNow = Math.atan2(vy, Math.max(Math.abs(vx), 1.5));
      const kRel = Math.min(1, (Math.max(Math.abs(vx), 4) * dt) / this.relax);
      const alpha = (this.slipLag[i] += (slipNow - this.slipLag[i]) * kRel);
      const pk = isRear ? this.peakR : this.peakF;
      const x = Math.abs(alpha) / pk;
      let fLat = -Math.sign(alpha) * cap * curve(x, this.falloff);
      let fLong = 0;
      let sliding = x > 1.05;
      let spinOut = 0;

      const hbLocked = isRear && c.handbrake;
      const brakeShare = (isRear ? 1 - h.brakeBias : h.brakeBias) / 2;
      let Fb = (brake * h.brakeTorque * BRAKE_TORQUE_K * brakeShare) / r;
      if (this.lineLock) Fb = isRear ? 0 : Fb * 1.6;
      // never more than stops this wheel's share of the car this step
      const stopF = (Math.abs(vx) * m) / 4 / dt;
      let locked = hbLocked && Math.abs(vx) > 0.3;
      if (!hbLocked) {
        const Fd = wh.driven ? driveF * (h.drivetrain === 'AWD' ? (isRear ? rearBias : 1 - rearBias) / 2 : 1 / nDriven) : 0;
        const Fbr = Math.abs(vx) > 0.05 ? -Math.sign(vx) * Math.min(Fb, stopF) : 0;
        let F = Fd + Fbr;
        const capX = cap * kx;
        // grip left along the tyre once it corners (cornering comes first with the aids on). Under
        // braking the limit is squarer than a circle (BRAKE_P): a turning car still brakes well.
        const pw = brakingFwd ? BRAKE_P : 2;
        const room = kx * cap * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(fLat) / Math.max(1, cap)), pw)), 1 / pw);
        this.room[i] = room;
        this.capX[i] = capX;
        if (Fb > 0 && absOn && Math.abs(vx) > 2) {
          // ABS: braking as hard as the tyres allow next to their cornering (the fronts a third at
          // least; the rears, light under braking, put cornering first so the tail stays in line).
          // Both sides of an axle brake alike (their mean, last step): braking unevenly as the
          // weight rocks across makes the car wobble.
          const j = i ^ 1;
          const axRoom = room * 0.75 + this.room[j] * 0.25, axCap = (capX + this.capX[j]) / 2;
          const lim = isRear ? axRoom * 0.9 : Math.max(axRoom * 0.95, axCap * 0.33);
          // ...but never past what this tyre itself can take, so the light inside wheel of a turn
          // does not lock up
          const own = Math.max(room, capX * 0.1);
          const limW = Math.min(lim, own);
          if (Math.abs(F) > limW) F = Math.sign(F) * limW;
        }
        // (traction control backs off once the car is clearly drifting: the throttle holds the angle)
        if (Fd !== 0 && Fb <= 0 && (tcs || feather) && !c.handbrake && !(drifting && !this.assist)) {
          const lim = Math.max(room * (feather ? 0.97 : 0.93), capX * 0.15);
          if (Math.abs(F) > lim) F = Math.sign(F) * lim;
        }
        fLong = F;
        const e = Math.pow(Math.pow(Math.abs(fLong / kx), pw) + Math.pow(Math.abs(fLat), pw), 1 / pw) / Math.max(1, cap);
        if (e > 1) {
          // past the friction limit: a driven tyre spins, a braked one (no ABS) locks
          if (Fb > 0 && !absOn && Math.abs(F) >= Math.abs(Fd) && Math.abs(vx) > 0.3) locked = true;
          else {
            if (Fd !== 0) spinOut = Math.min(3, Math.abs(Fd) / Math.max(1, capX) - 0.6);
            if (Fd !== 0 && Fb <= 0 && this.wspin > 0.5) {
              // a spinning tyre pushes along its slip: mostly forward, so it can't hold the tail
              // in line (power oversteer, and how the throttle holds a drift)
              const sxv = this.wspin * Math.sign(Fd);
              const sl = Math.hypot(sxv, vy);
              const fr = cap * 0.95;
              fLong = (fr * kx * sxv) / sl;
              fLat = (-fr * vy) / sl;
            } else {
              const k = (1 / e) * (1 - 0.08 * Math.min(1, e - 1));
              fLong *= k;
              fLat *= k;
            }
            sliding = true;
          }
        }
      }
      if (locked) {
        // a locked tyre slides against its direction of travel and does not steer
        const sv = Math.hypot(vx, vy);
        // (brakes locked without ABS still stop well, just not as short as with it, and without steering)
        const fr = cap * (hbLocked ? 0.75 + 0.25 * h.handbrakeGrip : BRAKE_GRIP * 0.7);
        fLong = sv > 0.01 ? (-vx / sv) * fr : 0;
        fLat = sv > 0.01 ? (-vy / sv) * fr : 0;
        sliding = true;
      }
      if (wh.driven && spinOut > 0) spinDemand = Math.max(spinDemand, spinOut);
      // rolling resistance
      fLong -= Math.sign(vx) * Math.min(h.rolling * load * (wh.popped ? 4 : 1), stopF);
      wh.spin = locked ? Math.min(30, Math.abs(vx)) : wh.driven && this.wspin > 1 ? Math.min(30, this.wspin) : 0;
      wh.slide = sliding ? Math.abs(vy) : 0;
      // low speed: kill sideways creep without fighting the solver
      if (speed < 1) fLat = ((-vy * m) / 4 / dt) * 0.5;

      this.dbg[i] = [fLong, fLat, cap];
      const Fx = tx * fLong + nx * fLat;
      const Fy = ty * fLong + ny * fLat;
      body.applyForce({ x: Fx, y: Fy }, { x: wx, y: wy }, true);
    }

    // wheelspin: grows while the drive asks for more than the tyres take, settles when it doesn't
    const spinGoal = this.lineLock ? 14 + 12 * throttle : spinDemand > 0 ? 4 + spinDemand * 9 : 0;
    this.wspin += (spinGoal - this.wspin) * Math.min(1, dt * (spinGoal > this.wspin ? 5 : 3));
    if (this.wspin < 0.05) this.wspin = 0;

    // --- spin guard and stability control ---------------------------------------------------------
    this.hbT = c.handbrake ? 0 : this.hbT + dt;
    const I = body.getInertia();
    let T = 0;
    if (speed > 5 && this.vLong > 2) {
      if (this.assist || this.bike) {
        // AI drivers and bikes: full stability control, no rotation past what the steering asks for
        const wCap = (muG * 1.15) / speed;
        const wWant = Math.max(-wCap, Math.min(wCap, (this.vLong * Math.tan(this.steerAngle)) / this.L));
        const err = w - wWant;
        if (Math.abs(err) > 0.04 && (Math.sign(err) === Math.sign(w) || Math.abs(w) < 0.02)) T = -I * (err - Math.sign(err) * 0.04) * 8;
      }
      // the slide past the class's angle is pulled back (not while the handbrake turn plays out)
      const guard = this.assist ? 0.12 : this.guard;
      const over = Math.abs(this.slip) - guard;
      if (over > 0 && (this.hbT > 0.6 || this.bike)) {
        // heading must turn toward the velocity: yaw toward the slide side
        const goalW = this.pathRate + Math.sign(this.slip) * over * 5;
        const e2 = w - goalW;
        if (Math.sign(e2) === -Math.sign(this.slip)) T += -I * e2 * 12;
      }
      if (T) body.applyTorque(Math.max(-m * G * 3, Math.min(m * G * 3, T)), true);
    }

    // aerodynamic drag
    if (speed > 0.01) body.applyForceToCenter({ x: -h.drag * v.x * speed, y: -h.drag * v.y * speed }, true);
    // (and the engine braking that does not go through the tyres)
    if (coastF > 0 && speed > 0.01) body.applyForceToCenter({ x: (-v.x / speed) * coastF, y: (-v.y / speed) * coastF }, true);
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
