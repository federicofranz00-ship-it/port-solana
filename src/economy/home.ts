import type { Building } from '../map/types';

/**
 * Which building is the player's safehouse (a lock-up workshop near the start, converted: a
 * bedroom in the office, the floor of the garage cleared for cars). The floor plan reads this, so
 * it is set before any interior is built.
 */
let homeId: string | null = null;

export function setHome(id: string | null): void {
  homeId = id;
}

export function isHome(b: Building): boolean {
  return b.id === homeId;
}
