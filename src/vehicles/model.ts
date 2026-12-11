import type { Vec } from '../map/types';

/**
 * Vehicle data files: `public/vehicles/<id>.json`, listed in `public/vehicles/index.json`.
 *
 * Local frame (meters): origin at the centre of the body sprite, +x forward (the nose), +y to the
 * car's right. The driver sits on the left (-y). Rig polygons are edited with /dev/rig; handling
 * numbers are edited by hand.
 */

export type Drivetrain = 'FWD' | 'RWD' | 'AWD';
export type VehicleClass = 'compact' | 'sedan' | 'muscle' | 'sports' | 'suv' | 'pickup' | 'police' | 'van' | 'truck' | 'bus' | 'taxi' | 'super' | 'moto' | 'scooter' | 'boat';

export interface Handling {
  /** kg */
  mass: number;
  drivetrain: Drivetrain;
  /** AWD: share of drive torque sent to the rear axle. */
  rearBias?: number;
  /** Nm at the crank, at `peakRpm`. */
  peakTorque: number;
  peakRpm: number;
  idleRpm: number;
  redline: number;
  /** Forward gear ratios, first to top. */
  gears: number[];
  reverse: number;
  finalDrive: number;
  /** Seconds the drive is cut while shifting. */
  shiftTime: number;
  wheelRadius: number;
  /** Total brake torque at full pedal, N·m (all wheels). */
  brakeTorque: number;
  /** Front share of the brake torque. */
  brakeBias: number;
  abs: boolean;
  /** Traction control: drive force held to what the tyres can take (default on). */
  tcs?: boolean;
  /** Stability control strength: 1 = full (default), 0 = off. Cuts yaw past what the steering asks. */
  esc?: number;
  /** Tyre friction coefficient on dry asphalt. */
  grip: number;
  /** Rear grip relative to the front (<1 = tail-happy). */
  rearGrip: number;
  /** Lateral stiffness: force per unit load per radian of slip. */
  cornering: number;
  /** Max front-wheel angle (rad) and how fast the wheel turns (rad/s). */
  steerLock: number;
  steerSpeed: number;
  /** Rear grip multiplier with the handbrake pulled. */
  handbrakeGrip: number;
  /** Centre of gravity height (m): more = more weight transfer. */
  cgHeight: number;
  /** Aerodynamic drag, N per (m/s)². */
  drag: number;
  /** Rolling resistance coefficient. */
  rolling: number;
  /** Damage taken per unit impact (1 = normal). */
  fragility: number;
  /** Body bounce frequency on the springs, Hz (soft SUV ~1.1, race car ~2.4). Defaults by class. */
  springHz?: number;
  /** Spring damping ratio (0.3 floaty .. 0.7 tight). Defaults by class. */
  damping?: number;
  /** Yaw inertia multiplier over a uniform slab of the car's shape: heavier = slower to turn in. */
  yawInertia?: number;
  /** Tyre relaxation length (m): distance a tyre rolls before its cornering force builds up. */
  relax?: number;
  /** Body sway drawn per g of acceleration (m). */
  roll?: number;
  /** Share of cornering grip a tyre loses well past its peak slip (0.08 forgiving .. 0.25 snappy). Defaults by class. */
  falloff?: number;
  /** How far the front wheels follow a slide on their own, 0..1 (1 = easiest to catch). Defaults by class. */
  align?: number;
  /** Sideslip (degrees) past which the spin guard pulls the car back. Defaults by class. */
  guard?: number;
}

/** A hinged door: its polygon swings about `hinge` up to `open` radians (signed). */
export interface DoorDef {
  id: string;
  poly: Vec[];
  hinge: Vec;
  open: number;
  /** -1 = left side, 1 = right side. */
  side: -1 | 1;
  /** Seat behind this door (front doors only). */
  seat?: Vec;
}

/** Hood or trunk lid: hinged along the line x = hingeX, it flips up (drawn squashing toward it). */
export interface FlapDef {
  poly: Vec[];
  hingeX: number;
}

export interface VehicleModel {
  id: string;
  name: string;
  class: VehicleClass;
  /** Sprites; `ppm` is their pixels per metre when not the usual 64 (big ships are drawn coarser). */
  art: { body: string; interior?: string; engine?: string; trunk?: string; ppm?: number };
  /** Paintable (has a `__paint` mask). Police cars keep their livery. */
  paint: boolean;
  /** Body length and width used for physics (m). */
  length: number;
  width: number;
  /** Collision outline (local, convex). Defaults to a rounded box from length × width. */
  shape?: Vec[];
  /** Axle positions (x) and half track (y) of the wheels. */
  axles: { front: number; rear: number; halfTrack: number };
  tire: { w: number; d: number };
  doors: DoorDef[];
  hood?: FlapDef;
  trunk?: FlapDef;
  /** Mid-engine cars carry luggage under the front lid. */
  frunk?: boolean;
  lights: { head: Vec[]; tail: Vec[] };
  /** Police light bar: red and blue lamp positions. */
  lightbar?: { red: Vec; blue: Vec };
  exhaust: Vec;
  /** Engine position (smoke and fire). */
  engine: Vec;
  handling: Handling;
  /** Paint colours picked for spawned cars. */
  colors?: number[];
  /** Cargo grid; defaults by class (see inventory/storage.ts). */
  storage?: { cols: number; rows: number; maxWeight: number; at: 'trunk' | 'frunk' | 'bed' | 'cargo' | 'case' | 'seat' | 'locker' };
  /** Two-wheelers: no doors, the rider sits on top. */
  bike?: boolean;
  /** Water craft: driven by the boat model in sim.ts, kept to the water, boarded from the shore. */
  boat?: BoatDef;
}

export interface BoatDef {
  /** Forward acceleration at full throttle (m/s²); reverse gets 40 % of it. */
  accel: number;
  /** Top speed (m/s): the water drag balances the thrust there. */
  top: number;
  /** Yaw rate at full rudder once moving (rad/s). */
  turn: number;
  /** How fast sideways drift dies away (1/s): low = slides like a jet ski, high = tracks like a keel. */
  keel: number;
  /** Commercial vessel (AI traffic in the bay; the player can still take one). */
  ship?: boolean;
}

export const DEFAULT_COLORS = [0xf3f3f0, 0xc8102e, 0x1f4fa3, 0x2a2a2e, 0x8c9097, 0x2d6a4f, 0xd9a441, 0x6b2737, 0x9cc5e8, 0xe7e1d0, 0x3a3f47, 0xe86a1c];

/** Wheel positions in order FL, FR, RL, RR. */
export function wheelPositions(m: VehicleModel): Vec[] {
  const { front, rear, halfTrack } = m.axles;
  return [
    [front, -halfTrack],
    [front, halfTrack],
    [rear, -halfTrack],
    [rear, halfTrack],
  ];
}

export function collisionShape(m: VehicleModel): Vec[] {
  if (m.shape && m.shape.length >= 3) return m.shape;
  const hl = m.length / 2, hw = m.width / 2, c = Math.min(0.35, hw * 0.4);
  return [
    [hl, -hw + c],
    [hl, hw - c],
    [hl - c, hw],
    [-hl + c * 0.6, hw],
    [-hl, hw - c * 0.6],
    [-hl, -hw + c * 0.6],
    [-hl + c * 0.6, -hw],
    [hl - c, -hw],
  ];
}
