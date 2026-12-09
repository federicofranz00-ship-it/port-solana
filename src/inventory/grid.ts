import { item, type ItemDef } from './items';

/**
 * A grid container (pockets, bag, a car's trunk). Items take a w×h block of cells, may be turned
 * 90°, and stack up to their `stack` size. A weight limit stops overloading. Plain data, so a
 * save game can store it as JSON.
 */

export interface Stack {
  uid: number;
  id: string;
  x: number;
  y: number;
  /** Turned 90° (w and h swapped). */
  rot: boolean;
  qty: number;
}

export interface GridData {
  name: string;
  cols: number;
  rows: number;
  maxWeight: number;
  items: Stack[];
}

let nextUid = 1;

export class Grid implements GridData {
  items: Stack[] = [];
  /** Bumped on every change (the UI re-renders on it). */
  version = 0;

  constructor(
    public name: string,
    public cols: number,
    public rows: number,
    public maxWeight: number,
  ) {}

  static from(d: GridData): Grid {
    const g = new Grid(d.name, d.cols, d.rows, d.maxWeight);
    g.items = d.items.map((s) => ({ ...s, uid: nextUid++ }));
    return g;
  }

  toJSON(): GridData {
    return { name: this.name, cols: this.cols, rows: this.rows, maxWeight: this.maxWeight, items: this.items.map((s) => ({ ...s })) };
  }

  static size(d: ItemDef, rot: boolean): [number, number] {
    return rot ? [d.h, d.w] : [d.w, d.h];
  }

  weight(): number {
    return this.items.reduce((a, s) => a + item(s.id).weight * s.qty, 0);
  }

  value(): number {
    return this.items.reduce((a, s) => a + item(s.id).value * s.qty, 0);
  }

  count(id: string): number {
    return this.items.reduce((a, s) => a + (s.id === id ? s.qty : 0), 0);
  }

  at(x: number, y: number): Stack | undefined {
    return this.items.find((s) => {
      const [w, h] = Grid.size(item(s.id), s.rot);
      return x >= s.x && x < s.x + w && y >= s.y && y < s.y + h;
    });
  }

  /** Does a w×h block at (x, y) fit, ignoring one stack (the one being moved)? */
  fits(d: ItemDef, x: number, y: number, rot: boolean, ignore?: number): boolean {
    const [w, h] = Grid.size(d, rot);
    if (x < 0 || y < 0 || x + w > this.cols || y + h > this.rows) return false;
    for (const s of this.items) {
      if (s.uid === ignore) continue;
      const [sw, sh] = Grid.size(item(s.id), s.rot);
      if (x < s.x + sw && s.x < x + w && y < s.y + sh && s.y < y + h) return false;
    }
    return true;
  }

  /** First free spot for an item, trying both orientations. */
  findSpot(d: ItemDef, ignore?: number): { x: number; y: number; rot: boolean } | null {
    for (const rot of d.w === d.h ? [false] : [false, true])
      for (let y = 0; y < this.rows; y++) for (let x = 0; x < this.cols; x++) if (this.fits(d, x, y, rot, ignore)) return { x, y, rot };
    return null;
  }

  /** How many of an item the weight limit still allows. */
  roomByWeight(id: string): number {
    const w = item(id).weight;
    if (w <= 0) return Infinity;
    return Math.max(0, Math.floor((this.maxWeight - this.weight()) / w + 1e-6));
  }

  /** Add items anywhere they fit (topping up stacks first). Returns how many did not fit. */
  add(id: string, qty = 1): number {
    const d = item(id);
    let left = Math.min(qty, this.roomByWeight(id));
    const refused = qty - left;
    const cap = d.stack ?? 1;
    for (const s of this.items) {
      if (left <= 0) break;
      if (s.id !== id || s.qty >= cap) continue;
      const n = Math.min(cap - s.qty, left);
      s.qty += n;
      left -= n;
    }
    while (left > 0) {
      const spot = this.findSpot(d);
      if (!spot) break;
      const n = Math.min(cap, left);
      this.items.push({ uid: nextUid++, id, ...spot, qty: n });
      left -= n;
    }
    this.version++;
    return left + refused;
  }

  /** Take up to qty of an item out (from any stacks). Returns how many were taken. */
  take(id: string, qty = 1): number {
    let got = 0;
    for (const s of [...this.items]) {
      if (got >= qty) break;
      if (s.id !== id) continue;
      const n = Math.min(s.qty, qty - got);
      s.qty -= n;
      got += n;
      if (s.qty <= 0) this.items.splice(this.items.indexOf(s), 1);
    }
    if (got) this.version++;
    return got;
  }

  remove(uid: number): Stack | undefined {
    const i = this.items.findIndex((s) => s.uid === uid);
    if (i < 0) return undefined;
    this.version++;
    return this.items.splice(i, 1)[0];
  }

  /**
   * Move a stack (from this grid or another) to (x, y). Dropping onto the same item type merges
   * stacks. Returns false (and changes nothing) when it does not fit or is too heavy.
   */
  static move(from: Grid, uid: number, to: Grid, x: number, y: number, rot: boolean): boolean {
    const s = from.items.find((q) => q.uid === uid);
    if (!s) return false;
    const d = item(s.id);
    if (from !== to && to.roomByWeight(s.id) < 1) return false;
    // merge into a matching stack under the cursor
    const target = to.at(x, y);
    if (target && target.uid !== uid && target.id === s.id && (d.stack ?? 1) > target.qty) {
      const room = (d.stack ?? 1) - target.qty;
      const n = Math.min(room, s.qty, from === to ? s.qty : to.roomByWeight(s.id));
      target.qty += n;
      s.qty -= n;
      if (s.qty <= 0) from.items.splice(from.items.indexOf(s), 1);
      from.version++;
      to.version++;
      return true;
    }
    if (!to.fits(d, x, y, rot, from === to ? uid : undefined)) return false;
    if (from !== to) {
      // only as many as the weight limit allows; the rest stays behind
      const n = Math.min(s.qty, to.roomByWeight(s.id));
      if (n < s.qty) {
        s.qty -= n;
        to.items.push({ uid: nextUid++, id: s.id, x, y, rot, qty: n });
        from.version++;
        to.version++;
        return true;
      }
      from.items.splice(from.items.indexOf(s), 1);
      to.items.push(s);
    }
    s.x = x;
    s.y = y;
    s.rot = rot;
    from.version++;
    to.version++;
    return true;
  }

  /** Move a whole stack into the first spot that fits in another grid (quick transfer). */
  static transfer(from: Grid, uid: number, to: Grid): boolean {
    const s = from.items.find((q) => q.uid === uid);
    if (!s) return false;
    const before = s.qty;
    const left = to.add(s.id, s.qty);
    const moved = before - left;
    if (moved <= 0) return false;
    s.qty = left;
    if (s.qty <= 0) from.items.splice(from.items.indexOf(s), 1);
    from.version++;
    return true;
  }

  /** Split half of a stack into a free spot of the same grid. */
  split(uid: number): boolean {
    const s = this.items.find((q) => q.uid === uid);
    if (!s || s.qty < 2) return false;
    const d = item(s.id);
    const spot = this.findSpot(d);
    if (!spot) return false;
    const n = Math.floor(s.qty / 2);
    s.qty -= n;
    this.items.push({ uid: nextUid++, id: s.id, ...spot, qty: n });
    this.version++;
    return true;
  }
}
