import type { Body } from 'planck';
import type { Container } from 'pixi.js';
import type { ECS } from '../engine/ecs';
import type { CharacterRig, Pose } from './rig';
import type { Vehicle } from '../vehicles/vehicle';
import type { Npc } from './npc';

/** World-space pose in meters / radians, with the previous fixed-step pose for interpolation. */
export interface Transform {
  x: number;
  y: number;
  angle: number;
  px: number;
  py: number;
  pangle: number;
}

export type MoveState = 'idle' | 'walk' | 'run' | 'sprint';

export interface Character {
  walkSpeed: number;
  runSpeed: number;
  sprintSpeed: number;
  accel: number;
  /** Direction the character faces (radians, 0 = +x). Rendered instead of the body angle. */
  facing: number;
  turnRate: number;
  moveState: MoveState;
  crouch: boolean;
  handsUp: boolean;
  /** Facing on the previous frame (for the turn rate). */
  prevFacing: number;
  /** Building level the character is on: 0 = ground, n = floor n, -1 = outdoors. */
  level: number;
  /** Activity pose (NPCs: phone, filming, carrying...). */
  pose?: Pose;
}

/** Everything a component can be. Add new component types here. */
export interface Components {
  transform: Transform;
  body: Body;
  view: Container;
  character: Character;
  player: true;
  cameraTarget: true;
  /** Rotate the view by `character.facing` instead of the physics angle. */
  faceView: true;
  rig: CharacterRig;
  vehicle: Vehicle;
  npc: Npc;
}

export type GameECS = ECS<Components>;

export function makeTransform(x: number, y: number, angle = 0): Transform {
  return { x, y, angle, px: x, py: y, pangle: angle };
}
