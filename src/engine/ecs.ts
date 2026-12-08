/**
 * Minimal entity/component store.
 * Components are plain objects keyed by name; `C` maps component names to their types.
 */
export type Entity = number;

export class ECS<C extends object> {
  private nextId: Entity = 1;
  private stores = new Map<keyof C, Map<Entity, unknown>>();
  readonly alive = new Set<Entity>();
  private pendingDestroy: Entity[] = [];
  /** Called for every component removed (including on destroy), so systems can free resources. */
  onRemove: (<K extends keyof C>(e: Entity, key: K, value: C[K]) => void) | null = null;

  create(): Entity {
    const e = this.nextId++;
    this.alive.add(e);
    return e;
  }

  add<K extends keyof C>(e: Entity, key: K, value: C[K]): C[K] {
    let store = this.stores.get(key);
    if (!store) {
      store = new Map();
      this.stores.set(key, store);
    }
    store.set(e, value);
    return value;
  }

  get<K extends keyof C>(e: Entity, key: K): C[K] | undefined {
    return this.stores.get(key)?.get(e) as C[K] | undefined;
  }

  /** Like get, but throws when missing. Use only where the component is guaranteed. */
  req<K extends keyof C>(e: Entity, key: K): C[K] {
    const v = this.get(e, key);
    if (v === undefined) throw new Error(`Entity ${e} has no component "${String(key)}"`);
    return v;
  }

  has<K extends keyof C>(e: Entity, key: K): boolean {
    return this.stores.get(key)?.has(e) ?? false;
  }

  remove<K extends keyof C>(e: Entity, key: K): void {
    const store = this.stores.get(key);
    if (!store || !store.has(e)) return;
    const v = store.get(e) as C[K];
    store.delete(e);
    this.onRemove?.(e, key, v);
  }

  /** Destruction is deferred to the end of the frame so systems can iterate safely. */
  destroy(e: Entity): void {
    this.pendingDestroy.push(e);
  }

  flush(): void {
    for (const e of this.pendingDestroy) {
      if (!this.alive.has(e)) continue;
      for (const key of this.stores.keys()) this.remove(e, key);
      this.alive.delete(e);
    }
    this.pendingDestroy.length = 0;
  }

  /** All entities that have every listed component. Iterates the smallest store. */
  query<K extends keyof C>(...keys: K[]): Entity[] {
    let smallest: Map<Entity, unknown> | undefined;
    for (const k of keys) {
      const s = this.stores.get(k);
      if (!s) return [];
      if (!smallest || s.size < smallest.size) smallest = s;
    }
    if (!smallest) return [];
    const out: Entity[] = [];
    outer: for (const e of smallest.keys()) {
      for (const k of keys) if (!this.stores.get(k)!.has(e)) continue outer;
      out.push(e);
    }
    return out;
  }

  count(): number {
    return this.alive.size;
  }
}
