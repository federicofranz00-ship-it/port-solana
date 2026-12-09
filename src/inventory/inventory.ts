import type { Entity } from '../engine/ecs';
import { Grid } from './grid';

/**
 * The player's carried items (pockets and a backpack) and whatever container is open next to
 * them (a car's trunk). The UI reads and edits this directly; `rev` bumps on every change.
 */

export interface OpenContainer {
  grid: Grid;
  title: string;
  /** The car whose storage this is, and which lid was opened for it. */
  vehicle?: Entity;
  lid?: 'trunk' | 'hood';
  /** World point the player must stay near. */
  at: [number, number];
}

type Listener = () => void;

export class Inventory {
  readonly pockets = new Grid('Pockets', 5, 2, 6);
  readonly bag = new Grid('Backpack', 6, 6, 25);
  /** Inventory screen visible. */
  visible = false;
  container: OpenContainer | null = null;
  rev = 0;
  private listeners = new Set<Listener>();
  /** Double-click on a carried item (eat, heal, wear, hold). */
  onUse?: (id: string) => void;
  /** Called when the screen closes with a container open (to shut the lid). */
  onClose?: (c: OpenContainer) => void;

  constructor() {
    this.pockets.add('phone');
    this.pockets.add('cash_stack', 2);
    this.pockets.add('lockpick', 3);
    this.bag.add('soda');
    this.bag.add('snack', 2);
    this.bag.add('medkit');
    this.bag.add('pistol');
    this.bag.add('ammo_9mm', 30);
  }

  get grids(): Grid[] {
    return this.container ? [this.pockets, this.bag, this.container.grid] : [this.pockets, this.bag];
  }

  /** Total carried weight (kg). */
  carried(): number {
    return this.pockets.weight() + this.bag.weight();
  }

  /** 0 = light, 1 = at the limit: slows the player down. */
  load(): number {
    return Math.max(0, Math.min(1, (this.carried() - 8) / (this.pockets.maxWeight + this.bag.maxWeight - 8)));
  }

  count(id: string): number {
    return this.pockets.count(id) + this.bag.count(id);
  }

  /** Remove items from what the player carries (pockets first). */
  use(id: string, qty = 1): number {
    const got = this.pockets.take(id, qty);
    return got + (got < qty ? this.bag.take(id, qty - got) : 0);
  }

  /** Give the player items: pockets, then the bag. Returns how many did not fit. */
  give(id: string, qty = 1): number {
    const left = this.pockets.add(id, qty);
    const rest = left ? this.bag.add(id, left) : 0;
    this.changed();
    return rest;
  }

  open(c: OpenContainer | null = null): void {
    if (this.container && this.container !== c) this.closeContainer();
    this.container = c;
    this.visible = true;
    this.changed();
  }

  close(): void {
    this.closeContainer();
    this.visible = false;
    this.changed();
  }

  toggle(): void {
    if (this.visible) this.close();
    else this.open();
  }

  private closeContainer(): void {
    const c = this.container;
    this.container = null;
    if (c) this.onClose?.(c);
  }

  changed(): void {
    this.rev++;
    for (const l of this.listeners) l();
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

/** One game per page: the UI and the game share this instance. */
export const inventory = new Inventory();
