import type { MapGeometry } from '../map/build';
import { LAYER } from '../map/build';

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
};

export class SurfaceMap {
  private grid: Uint8Array;
  private w: number;
  private h: number;
  private x0: number;
  private y0: number;

  constructor(geo: MapGeometry) {
    const B = geo.data.bounds;
    this.x0 = Math.floor(B.x0);
    this.y0 = Math.floor(B.y0);
    this.w = Math.ceil(B.x1) - this.x0;
    this.h = Math.ceil(B.y1) - this.y0;
    this.grid = new Uint8Array(this.w * this.h).fill(MAT[geo.data.ground] ?? 2);
    const shapes = geo.shapes.filter((s) => s.layer <= LAYER.ISLAND && MAT[s.mat] !== undefined).sort((a, b) => a.layer - b.layer);
    for (const s of shapes) this.fill(s.pts, MAT[s.mat]);
  }

  /** Scanline polygon fill at cell centres. */
  private fill(pts: [number, number][], code: number): void {
    let ymin = Infinity, ymax = -Infinity;
    for (const p of pts) {
      ymin = Math.min(ymin, p[1]);
      ymax = Math.max(ymax, p[1]);
    }
    const r0 = Math.max(0, Math.floor(ymin - this.y0)), r1 = Math.min(this.h - 1, Math.ceil(ymax - this.y0));
    const xs: number[] = [];
    for (let r = r0; r <= r1; r++) {
      const y = this.y0 + r + 0.5;
      xs.length = 0;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[i], b = pts[j];
        if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil(xs[k] - this.x0 - 0.5)), c1 = Math.min(this.w - 1, Math.floor(xs[k + 1] - this.x0 - 0.5));
        if (c1 >= c0) this.grid.fill(code, r * this.w + c0, r * this.w + c1 + 1);
      }
    }
  }

  kind(x: number, y: number): SurfaceKind {
    const c = Math.floor(x - this.x0), r = Math.floor(y - this.y0);
    if (c < 0 || r < 0 || c >= this.w || r >= this.h) return 'grass';
    return KINDS[this.grid[r * this.w + c]];
  }

  grip(x: number, y: number): number {
    return SURFACE_GRIP[this.kind(x, y)];
  }
}
