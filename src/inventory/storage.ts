import type { VehicleClass, VehicleModel } from '../vehicles/model';
import { Grid } from './grid';

/** Where a vehicle keeps its cargo, and how it is reached. */
export type StorageAt = 'trunk' | 'frunk' | 'bed' | 'cargo' | 'case' | 'seat' | 'locker';

export interface StorageDef {
  cols: number;
  rows: number;
  maxWeight: number;
  at: StorageAt;
}

/** Cargo space by class; a model can override it with `storage` in its JSON. */
const BY_CLASS: Record<VehicleClass, StorageDef> = {
  compact: { cols: 6, rows: 4, maxWeight: 60, at: 'trunk' },
  sedan: { cols: 8, rows: 5, maxWeight: 90, at: 'trunk' },
  taxi: { cols: 8, rows: 5, maxWeight: 90, at: 'trunk' },
  muscle: { cols: 7, rows: 4, maxWeight: 70, at: 'trunk' },
  sports: { cols: 5, rows: 3, maxWeight: 40, at: 'trunk' },
  super: { cols: 4, rows: 3, maxWeight: 25, at: 'frunk' },
  suv: { cols: 9, rows: 6, maxWeight: 150, at: 'trunk' },
  pickup: { cols: 10, rows: 6, maxWeight: 450, at: 'bed' },
  police: { cols: 8, rows: 5, maxWeight: 90, at: 'trunk' },
  van: { cols: 12, rows: 8, maxWeight: 800, at: 'cargo' },
  truck: { cols: 16, rows: 9, maxWeight: 2500, at: 'cargo' },
  bus: { cols: 6, rows: 4, maxWeight: 120, at: 'cargo' },
  moto: { cols: 3, rows: 2, maxWeight: 8, at: 'case' },
  scooter: { cols: 3, rows: 2, maxWeight: 6, at: 'seat' },
  boat: { cols: 8, rows: 5, maxWeight: 200, at: 'locker' },
};

export function storageDef(m: VehicleModel): StorageDef {
  const base = m.storage ?? BY_CLASS[m.class] ?? BY_CLASS.sedan;
  // rear-engined cars carry luggage up front
  return m.frunk && !m.storage ? { ...base, at: 'frunk' } : base;
}

export const STORAGE_NAME: Record<StorageAt, string> = {
  trunk: 'Trunk',
  frunk: 'Frunk',
  bed: 'Truck bed',
  cargo: 'Cargo area',
  case: 'Top case',
  seat: 'Under-seat box',
  locker: 'Deck locker',
};

/** Verb for the prompt: "Open the trunk", "Search the truck bed". */
export function storageVerb(at: StorageAt): string {
  return at === 'bed' ? 'Search the truck bed' : at === 'case' ? 'Open the top case' : at === 'seat' ? 'Open the seat box' : at === 'cargo' ? 'Open the cargo doors' : at === 'locker' ? 'Open the deck locker' : `Open the ${at}`;
}

type Loot = [id: string, chance: number, min: number, max: number][];

const COMMON: Loot = [
  ['snack', 0.25, 1, 3],
  ['soda', 0.2, 1, 2],
  ['phone', 0.08, 1, 1],
  ['cash_stack', 0.12, 1, 2],
  ['medkit', 0.08, 1, 1],
];

const LOOT: Partial<Record<VehicleClass, Loot>> = {
  compact: [['laptop', 0.12, 1, 1], ['camera', 0.08, 1, 1]],
  sedan: [['laptop', 0.15, 1, 1], ['camera', 0.1, 1, 1], ['watch', 0.06, 1, 1]],
  taxi: [['phone', 0.3, 1, 2], ['cash_stack', 0.3, 1, 3]],
  muscle: [['bat', 0.25, 1, 1], ['crowbar', 0.15, 1, 1], ['pistol', 0.05, 1, 1], ['ammo_9mm', 0.08, 12, 30]],
  sports: [['watch', 0.2, 1, 2], ['necklace', 0.05, 1, 1]],
  super: [['watch', 0.35, 1, 2], ['necklace', 0.15, 1, 1], ['jewelry_box', 0.08, 1, 1]],
  suv: [['console', 0.1, 1, 1], ['laptop', 0.1, 1, 1], ['toolbox', 0.1, 1, 1]],
  pickup: [['toolbox', 0.45, 1, 1], ['gas_can', 0.35, 1, 1], ['crowbar', 0.3, 1, 1], ['bolt_cutters', 0.15, 1, 1], ['shotgun', 0.04, 1, 1]],
  police: [['shotgun', 0.7, 1, 1], ['ammo_shells', 0.8, 12, 24], ['medkit', 0.6, 1, 2], ['pistol', 0.15, 1, 1], ['ammo_9mm', 0.3, 15, 45]],
  van: [['tv', 0.3, 1, 2], ['console', 0.3, 1, 3], ['laptop', 0.25, 1, 3], ['toolbox', 0.3, 1, 1], ['drill', 0.15, 1, 1]],
  truck: [['tv', 0.5, 2, 5], ['console', 0.4, 2, 6], ['gas_can', 0.2, 1, 2]],
  bus: [['phone', 0.4, 1, 2], ['laptop', 0.2, 1, 1]],
  moto: [['phone', 0.2, 1, 1], ['knife', 0.1, 1, 1]],
  scooter: [['snack', 0.3, 1, 2], ['phone', 0.15, 1, 1]],
};

/** A car's cargo space with whatever its owner left in it (seeded, so a parked car is stable). */
export function makeStorage(m: VehicleModel, rand: () => number): Grid {
  const d = storageDef(m);
  const g = new Grid(STORAGE_NAME[d.at], d.cols, d.rows, d.maxWeight);
  for (const [id, chance, min, max] of [...(LOOT[m.class] ?? []), ...COMMON]) {
    if (rand() < chance) g.add(id, min + Math.floor(rand() * (max - min + 1)));
  }
  return g;
}
