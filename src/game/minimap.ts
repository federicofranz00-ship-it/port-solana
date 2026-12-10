import type { Game } from './Game';
import type { MapGeometry } from '../map/build';
import { LAYER, shapeBox } from '../map/build';
import { bbox } from '../map/geom';
import type { Building, Vec } from '../map/types';
import type { RoadGraph } from '../traffic/graph';
import { uiStore } from '../ui/store';

/** Flat minimap colours per ground material. */
const COLORS: Record<string, string> = {
  grass: '#5d7d3b',
  dirt: '#7d6b4d',
  concrete: '#8f8a80',
  plaza: '#a49883',
  parking: '#4a4a4f',
  sand: '#cdb987',
  water: '#2a6f8c',
  asphalt: '#2b2b30',
  alley: '#3a3735',
  sidewalk: '#9d978b',
  marsh: '#4f6a3f',
  mangrove: '#34502d',
  crops: '#7a8b46',
  shallows: '#2f82a0',
  shoal: '#3f97aa',
  pool: '#4fc3d9',
  lake: '#2f6f7a',
  barrier: '#8f8a80',
};

const BUILDING: Partial<Record<Building['type'], string>> = {
  gunshop: '#c0563b',
  minimarket: '#d39a2e',
  gas_store: '#d39a2e',
  police: '#3b6fc0',
  clinic: '#d8d8d8',
};

/** Overview pixels per meter (the whole map is pre-rendered once). */
const MAP_PPM = 0.32;
/** The sharper local map around the player: size (m) and resolution. */
const LOCAL_M = 1000;
const LOCAL_PPM = 1.4;
/** On-screen meters shown across the minimap diameter. */
const VIEW_M = 260;
/** CSS size of the minimap. */
const SIZE = 190;

const ROUTE = '#c77dff';

/**
 * North-up circular minimap in the bottom-right corner. The whole district is drawn once into an
 * offscreen canvas; each frame copies the window around the player and draws a facing arrow.
 * M opens the full map, where a click sets a GPS waypoint; the route is drawn on both.
 */
export class Minimap {
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private overview: HTMLCanvasElement;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private timer = 0;
  waypoint: Vec | null = null;
  route: Vec[][] | null = null;
  private routeT = 0;
  private bigT = 0;
  private big = document.createElement('canvas');
  bigOpen = false;
  private player: Vec = [0, 0];
  private index: ShapeGrid;
  private local: { cv: HTMLCanvasElement; x0: number; y0: number } | null = null;

  /** A sharper map of the area around the player, redrawn when they get near its edge. */
  private localAround(x: number, y: number): { cv: HTMLCanvasElement; x0: number; y0: number } | null {
    const L = this.local;
    if (L && Math.abs(x - (L.x0 + LOCAL_M / 2)) < LOCAL_M / 2 - VIEW_M && Math.abs(y - (L.y0 + LOCAL_M / 2)) < LOCAL_M / 2 - VIEW_M) return L;
    const x0 = x - LOCAL_M / 2, y0 = y - LOCAL_M / 2;
    this.local = { cv: renderArea(this.geo, this.index, x0, y0, x0 + LOCAL_M, y0 + LOCAL_M, LOCAL_PPM, L?.cv), x0, y0 };
    return this.local;
  }
  /** Police search circle and police car positions (from game.police), for both maps. */
  private cops: { zone: { c: Vec; r: number } | null; lostK: number; cars: Vec[]; heli: Vec | null } = { zone: null, lostK: 0, cars: [], heli: null };
  private facing = 0;

  constructor(
    mount: HTMLElement,
    private geo: MapGeometry,
    private graph: RoadGraph,
  ) {
    this.canvas.className = 'minimap';
    this.canvas.width = this.canvas.height = Math.round(SIZE * this.dpr);
    this.canvas.style.width = this.canvas.style.height = `${SIZE}px`;
    mount.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.index = new ShapeGrid(geo);
    this.overview = renderOverview(geo, this.index);
    this.big.className = 'bigmap';
    this.big.style.display = 'none';
    mount.appendChild(this.big);
    this.big.addEventListener('contextmenu', (e) => e.preventDefault());
    this.big.addEventListener('mousedown', (e) => {
      const w = this.fromBig(e.offsetX * this.dpr, e.offsetY * this.dpr);
      if (e.button === 2 || (this.waypoint && Math.hypot(w[0] - this.waypoint[0], w[1] - this.waypoint[1]) < 12)) this.setWaypoint(null);
      else this.setWaypoint(w);
      this.drawBig();
    });
  }

  setWaypoint(p: Vec | null): void {
    this.waypoint = p;
    this.route = null;
    this.routeT = 0;
    if (p) this.findRoute();
  }

  toggleBig(open = !this.bigOpen): void {
    this.bigOpen = open;
    this.big.style.display = open ? 'block' : 'none';
    if (open) this.drawBig();
  }

  /** Shortest drive from the player to the waypoint over the lane graph. */
  private findRoute(): void {
    if (!this.waypoint) return;
    const from = this.graph.nearest(this.player, this.facing, 40) ?? this.graph.nearest(this.player, undefined, 80);
    const to = this.graph.nearest(this.waypoint, undefined, 80);
    this.route = from && to ? this.graph.route(from, to) : null;
  }

  // full map: the district fitted to the window
  private bigFit(): { k: number; ox: number; oy: number } {
    const { x0, y0, x1, y1 } = this.geo.data.bounds;
    const W = this.big.width, H = this.big.height;
    const k = Math.min(W / (x1 - x0), (H - 40 * this.dpr) / (y1 - y0)) * 0.94;
    return { k, ox: (W - (x1 - x0) * k) / 2 - x0 * k, oy: (H - (y1 - y0) * k) / 2 - y0 * k };
  }

  private fromBig(x: number, y: number): Vec {
    const f = this.bigFit();
    return [(x - f.ox) / f.k, (y - f.oy) / f.k];
  }

  private drawBig(): void {
    const cv = this.big;
    cv.width = Math.round(window.innerWidth * this.dpr);
    cv.height = Math.round(window.innerHeight * this.dpr);
    const ctx = cv.getContext('2d')!;
    const f = this.bigFit();
    const { x0, y0, x1, y1 } = this.geo.data.bounds;
    ctx.fillStyle = 'rgba(8,10,14,0.92)';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.overview, f.ox + x0 * f.k, f.oy + y0 * f.k, (x1 - x0) * f.k, (y1 - y0) * f.k);
    ctx.save();
    ctx.setTransform(f.k, 0, 0, f.k, f.ox, f.oy);
    this.drawRoute(ctx, 5 * this.dpr / f.k);
    this.drawMarkers(ctx, f.k, true);
    this.drawPolice(ctx, f.k, performance.now() / 1000);
    ctx.restore();
    const toS = (p: Vec): Vec => [f.ox + p[0] * f.k, f.oy + p[1] * f.k];
    if (this.waypoint) drawPin(ctx, toS(this.waypoint), this.dpr * 1.3);
    drawArrow(ctx, toS(this.player), this.facing, 8 * this.dpr);
    ctx.font = `${13 * this.dpr}px system-ui, sans-serif`;
    ctx.fillStyle = '#c8ccd4';
    ctx.textAlign = 'center';
    ctx.fillText('Click to set a waypoint  ·  right-click or click the pin to clear  ·  M or Esc to close', cv.width / 2, cv.height - 16 * this.dpr);
  }

  /**
   * The police search area: a circle flashing red and blue (it fades as the police are about to
   * give up), and a blip for every police car. Drawn in world coordinates; `k` is px per metre.
   */
  private markers: { p: Vec; glyph: string; color: string; big?: boolean }[] = [];

  /** Map icons: pawn shops, the fence, ATMs (`big`: full map only). */
  setMarkers(m: { p: Vec; glyph: string; color: string; big?: boolean }[]): void {
    this.markers = m;
  }

  private drawMarkers(ctx: CanvasRenderingContext2D, k: number, big: boolean): void {
    const r = ((big ? 6.5 : 5.5) * this.dpr) / k;
    ctx.font = `bold ${(big ? 9 : 8) * this.dpr / k}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const m of this.markers) {
      if (m.big && !big) continue;
      ctx.beginPath();
      ctx.arc(m.p[0], m.p[1], m.big ? r * 0.75 : r, 0, Math.PI * 2);
      ctx.fillStyle = m.color;
      ctx.fill();
      ctx.lineWidth = (1.2 * this.dpr) / k;
      ctx.strokeStyle = '#0b0d12';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillText(m.glyph, m.p[0], m.p[1] + 0.3 / k);
    }
  }

  private drawPolice(ctx: CanvasRenderingContext2D, k: number, time: number): void {
    const { zone, lostK, cars, heli } = this.cops;
    const red = Math.floor(time * 2.5) % 2 === 0;
    if (zone) {
      const a = 1 - lostK * 0.6;
      ctx.beginPath();
      ctx.arc(zone.c[0], zone.c[1], zone.r, 0, Math.PI * 2);
      ctx.fillStyle = red ? `rgba(230,57,70,${0.2 * a})` : `rgba(69,123,227,${0.2 * a})`;
      ctx.fill();
      ctx.lineWidth = (2.5 * this.dpr) / k;
      ctx.setLineDash([(7 * this.dpr) / k, (5 * this.dpr) / k]);
      ctx.strokeStyle = red ? `rgba(255,90,100,${0.95 * a})` : `rgba(110,160,255,${0.95 * a})`;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const dot = (p: Vec, r: number, fill: string) => {
      ctx.beginPath();
      ctx.arc(p[0], p[1], (r * this.dpr) / k, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = (1.5 * this.dpr) / k;
      ctx.strokeStyle = '#0b0d12';
      ctx.stroke();
    };
    cars.forEach((p, i) => dot(p, 4, (Math.floor(time * 4) + i) % 2 ? '#ff4d5a' : '#4d8dff'));
    if (heli) dot(heli, 5.5, '#ffffff');
  }

  private drawRoute(ctx: CanvasRenderingContext2D, w: number): void {
    if (!this.route) return;
    ctx.lineJoin = ctx.lineCap = 'round';
    for (const [col, lw] of [
      ['rgba(20,10,30,0.8)', w * 1.7],
      [ROUTE, w],
    ] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath();
      for (const piece of this.route) piece.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
  }

  update(game: Game, dt: number): void {
    this.timer += dt;
    if (this.timer < 1 / 30) return;
    this.timer = 0;
    const player = game.ecs.query('player', 'transform')[0];
    if (player === undefined) return;
    const t = game.ecs.get(player, 'transform')!;
    const c = game.ecs.get(player, 'character');
    const bd = game.vehicles?.boarding;
    const car = bd?.driving && bd.vehicle !== null ? game.ecs.get(bd.vehicle, 'transform') : undefined;
    this.player = [t.x, t.y];
    const pol = game.police;
    this.cops.zone = pol && pol.stars > 0 && pol.searching ? pol.zone : null;
    this.cops.lostK = pol?.lostK ?? 0;
    this.cops.cars = [];
    if (pol && pol.stars > 0)
      for (const u of pol.units) {
        if (u.mode === 'leave') continue;
        const ct = game.ecs.get(u.car, 'transform');
        if (ct) this.cops.cars.push([ct.x, ct.y]);
      }
    this.cops.heli = pol?.stars ? pol.heliPos : null;
    this.facing = car ? car.angle : (c?.facing ?? t.angle);
    // GPS: re-route now and then, and clear the waypoint on arrival
    if (this.waypoint) {
      if (Math.hypot(this.waypoint[0] - t.x, this.waypoint[1] - t.y) < 18) {
        this.setWaypoint(null);
        uiStore.set({ toast: { text: 'You have arrived', id: Date.now() } });
      } else if ((this.routeT -= 1 / 30) <= 0) {
        this.routeT = 1;
        this.findRoute();
      }
    }
    if (this.bigOpen) {
      // keep the police circle and blips moving while the full map is open
      if (this.cops.zone || this.cops.cars.length) {
        if ((this.bigT -= 1 / 30) <= 0) (this.bigT = 0.25), this.drawBig();
      }
      return;
    }
    const ctx = this.ctx;
    const px = this.canvas.width;
    const scale = px / VIEW_M; // canvas px per meter
    const { x0, y0 } = this.geo.data.bounds;
    ctx.save();
    ctx.clearRect(0, 0, px, px);
    ctx.beginPath();
    ctx.arc(px / 2, px / 2, px / 2 - 2 * this.dpr, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#1d3f52';
    ctx.fillRect(0, 0, px, px);
    // Copy the detailed local window (redrawn as the player moves on), else the overview.
    ctx.imageSmoothingEnabled = true;
    const loc = this.localAround(t.x, t.y);
    if (loc) {
      const k = scale / LOCAL_PPM;
      ctx.drawImage(loc.cv, px / 2 - (t.x - loc.x0) * scale, px / 2 - (t.y - loc.y0) * scale, loc.cv.width * k, loc.cv.height * k);
    } else {
      const k = scale / MAP_PPM;
      ctx.drawImage(this.overview, px / 2 - (t.x - x0) * MAP_PPM * k, px / 2 - (t.y - y0) * MAP_PPM * k, this.overview.width * k, this.overview.height * k);
    }
    // GPS route and waypoint.
    ctx.save();
    ctx.translate(px / 2, px / 2);
    ctx.scale(scale, scale);
    ctx.translate(-t.x, -t.y);
    this.drawRoute(ctx, 4.5 * this.dpr / scale);
    this.drawMarkers(ctx, scale, false);
    this.drawPolice(ctx, scale, performance.now() / 1000);
    ctx.restore();
    if (this.waypoint) {
      let wx = (this.waypoint[0] - t.x) * scale, wy = (this.waypoint[1] - t.y) * scale;
      const r = px / 2 - 12 * this.dpr;
      const d = Math.hypot(wx, wy);
      if (d > r) (wx *= r / d), (wy *= r / d);
      drawPin(ctx, [px / 2 + wx, px / 2 + wy], this.dpr);
    }
    // Facing arrow.
    ctx.translate(px / 2, px / 2);
    ctx.rotate(this.facing);
    const a = 7 * this.dpr;
    ctx.beginPath();
    ctx.moveTo(a * 1.3, 0);
    ctx.lineTo(-a * 0.8, a * 0.8);
    ctx.lineTo(-a * 0.4, 0);
    ctx.lineTo(-a * 0.8, -a * 0.8);
    ctx.closePath();
    ctx.fillStyle = '#ffd34d';
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1.5 * this.dpr;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    // Rim and north marker.
    ctx.beginPath();
    ctx.arc(px / 2, px / 2, px / 2 - 2 * this.dpr, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(10,10,14,0.85)';
    ctx.lineWidth = 4 * this.dpr;
    ctx.stroke();
    ctx.font = `bold ${11 * this.dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(px / 2, 9 * this.dpr, 8 * this.dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText('N', px / 2, 9.5 * this.dpr);
  }

  destroy(): void {
    this.canvas.remove();
    this.big.remove();
  }
}

function drawPin(ctx: CanvasRenderingContext2D, [x, y]: Vec, k: number): void {
  ctx.beginPath();
  ctx.arc(x, y - 9 * k, 6 * k, Math.PI * 0.85, Math.PI * 0.15, false);
  ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = ROUTE;
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 1.5 * k;
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y - 9 * k, 2.3 * k, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
}

function drawArrow(ctx: CanvasRenderingContext2D, [x, y]: Vec, rot: number, a: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(a * 1.3, 0);
  ctx.lineTo(-a * 0.8, a * 0.8);
  ctx.lineTo(-a * 0.4, 0);
  ctx.lineTo(-a * 0.8, -a * 0.8);
  ctx.closePath();
  ctx.fillStyle = '#ffd34d';
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Draws ground, lots, roads and buildings of the whole map into one canvas. */
function renderOverview(geo: MapGeometry, index: ShapeGrid): HTMLCanvasElement {
  const { x0, y0, x1, y1 } = geo.data.bounds;
  return renderArea(geo, index, x0, y0, x1, y1, MAP_PPM);
}

/** Shapes and buildings bucketed in coarse cells, for drawing parts of the map. */
class ShapeGrid {
  static CELL = 256;
  shapes = new Map<string, number[]>();
  buildings = new Map<string, number[]>();
  constructor(geo: MapGeometry) {
    const C = ShapeGrid.CELL;
    const put = (m: Map<string, number[]>, i: number, b: { x0: number; y0: number; x1: number; y1: number }) => {
      for (let x = Math.floor(b.x0 / C); x <= Math.floor(b.x1 / C); x++)
        for (let y = Math.floor(b.y0 / C); y <= Math.floor(b.y1 / C); y++) {
          const k = `${x},${y}`;
          const l = m.get(k);
          if (!l) m.set(k, [i]);
          else l.push(i);
        }
    };
    geo.shapes.forEach((s, i) => {
      if (s.layer > LAYER.ISLAND || s.layer === LAYER.CURB || !COLORS[s.mat]) return;
      put(this.shapes, i, shapeBox(s));
    });
    geo.data.buildings.forEach((b, i) => put(this.buildings, i, bbox(b.poly)));
  }
  /** Indices in draw order (a shape spanning several cells appears once). */
  query(m: Map<string, number[]>, x0: number, y0: number, x1: number, y1: number): number[] {
    const C = ShapeGrid.CELL;
    const out = new Set<number>();
    for (let x = Math.floor(x0 / C); x <= Math.floor(x1 / C); x++)
      for (let y = Math.floor(y0 / C); y <= Math.floor(y1 / C); y++) for (const i of m.get(`${x},${y}`) ?? []) out.add(i);
    return [...out].sort((a, b) => a - b);
  }
}

function renderArea(geo: MapGeometry, index: ShapeGrid, x0: number, y0: number, x1: number, y1: number, ppm: number, reuse?: HTMLCanvasElement): HTMLCanvasElement {
  const cv = reuse ?? document.createElement('canvas');
  cv.width = Math.ceil((x1 - x0) * ppm);
  cv.height = Math.ceil((y1 - y0) * ppm);
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(ppm, 0, 0, ppm, -x0 * ppm, -y0 * ppm);
  ctx.fillStyle = COLORS[geo.data.ground] ?? COLORS.grass;
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  const poly = (pts: [number, number][]) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  };
  for (const i of index.query(index.shapes, x0, y0, x1, y1)) {
    const s = geo.shapes[i];
    if (s.layer === LAYER.GROUND && s.mat === geo.data.ground) continue;
    poly(s.pts);
    ctx.fillStyle = COLORS[s.mat];
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 0.8;
  for (const i of index.query(index.buildings, x0, y0, x1, y1)) {
    const b = geo.data.buildings[i];
    poly(b.poly);
    ctx.fillStyle = BUILDING[b.type] ?? '#b9b2a6';
    ctx.fill();
    if (ppm > 0.6) ctx.stroke();
  }
  return cv;
}
