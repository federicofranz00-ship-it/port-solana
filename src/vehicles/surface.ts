import type { MapGeometry } from '../map/build';
import { LAYER, shapeBox, type Shape } from '../map/build';

/**
 * Ground surface under any point, rasterised once from the map shapes at 1 m. Used for tyre grip
 * (and later footstep sounds and dust).
 */
export type SurfaceKind = 'asphalt' | 'concrete' | 'grass' | 'dirt' | 'sand' | 'water';
const KINDS: SurfaceKind[] = ['asphalt', 'concrete', 'grass', 'dirt', 'sand', 'water'];

/** Tyre grip multiplier per surface. */
export const SURFACE_GRIP: Record<SurfaceKind, number> = {
  asphalt: 1,
  concrete: 0.95,
  grass: 0.62,
  dirt: 0.7,
  sand: 0.5,
  water: 0.3,
};

const MAT: Record<string, number> = {
  asphalt: 0,
  alley: 0,
  parking: 0,
  concrete: 1,
  sidewalk: 1,
  curb: 1,
  plaza: 1,
  grass: 2,
  dirt: 3,
  sand: 4,
  water: 5,
  marsh: 2,
  pool: 5,
  lake: 5,
  barrier: 1,
  pavers: 1,
  slab: 1,
  boardwalk: 1,
  asphalt_old: 0,
  gravel: 3,
  wetsand: 4,
};

/** Tiles of TILE x TILE metres are rasterised at 1 m the first time a wheel touches them. */
const TILE = 128;
const MAX_TILES = 160;

export class SurfaceMap {
  private index = new Map<string, Shape[]>();
  private tiles = new Map<string, Uint8Array>();
  private ground: number;

  constructor(geo: MapGeometry) {
    this.ground = MAT[geo.data.ground] ?? 2;
    const shapes = geo.shapes.filter((s) => !s.deck && s.layer <= LAYER.ISLAND && MAT[s.mat] !== undefined).sort((a, b) => a.layer - b.layer);
    for (const s of shapes) {
      const b = shapeBox(s);
      for (let tx = Math.floor(b.x0 / TILE); tx <= Math.floor(b.x1 / TILE); tx++)
        for (let ty = Math.floor(b.y0 / TILE); ty <= Math.floor(b.y1 / TILE); ty++) {
          const k = `${tx},${ty}`;
          let l = this.index.get(k);
          if (!l) this.index.set(k, (l = []));
          l.push(s);
        }
    }
  }

  private tile(tx: number, ty: number): Uint8Array {
    const k = `${tx},${ty}`;
    let t = this.tiles.get(k);
    if (t) {
      // keep recently used tiles at the end (LRU)
      this.tiles.delete(k);
      this.tiles.set(k, t);
      return t;
    }
    t = new Uint8Array(TILE * TILE).fill(this.ground);
    for (const s of this.index.get(k) ?? []) fill(t, tx * TILE, ty * TILE, s.pts, MAT[s.mat]);
    this.tiles.set(k, t);
    if (this.tiles.size > MAX_TILES) this.tiles.delete(this.tiles.keys().next().value!);
    return t;
  }

  kind(x: number, y: number): SurfaceKind {
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    const t = this.tile(tx, ty);
    const c = Math.floor(x - tx * TILE), r = Math.floor(y - ty * TILE);
    return KINDS[t[r * TILE + c]];
  }

  grip(x: number, y: number): number {
    return SURFACE_GRIP[this.kind(x, y)];
  }
}

/** Scanline polygon fill at cell centres into one tile. */
function fill(grid: Uint8Array, x0: number, y0: number, pts: [number, number][], code: number): void {
  let ymin = Infinity, ymax = -Infinity;
  for (const p of pts) {
    ymin = Math.min(ymin, p[1]);
    ymax = Math.max(ymax, p[1]);
  }
  const r0 = Math.max(0, Math.floor(ymin - y0)), r1 = Math.min(TILE - 1, Math.ceil(ymax - y0));
  const xs: number[] = [];
  for (let r = r0; r <= r1; r++) {
    const y = y0 + r + 0.5;
    xs.length = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil(xs[k] - x0 - 0.5)), c1 = Math.min(TILE - 1, Math.floor(xs[k + 1] - x0 - 0.5));
      if (c1 >= c0) grid.fill(code, r * TILE + c0, r * TILE + c1 + 1);
    }
  }
}
