import type { BuildingType, RoofMaterial } from './types';

/** Roof material for a building type when the map doesn't set one. */
export function defaultRoof(t: BuildingType): RoofMaterial {
  switch (t) {
    case 'house':
    case 'motel':
      return 'terracotta';
    case 'warehouse':
    case 'workshop':
    case 'garage':
      return 'metal';
    case 'office':
    case 'hotel':
      return 'gravel';
    case 'apartment':
      return 'tar';
    default:
      return 'membrane';
  }
}
