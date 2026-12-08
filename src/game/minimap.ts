import type { Game } from './Game';
import type { MapGeometry } from '../map/build';
import { LAYER } from '../map/build';
import type { Building } from '../map/types';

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
};

const BUILDING: Partial<Record<Building['type'], string>> = {
  gunshop: '#c0563b',
  minimarket: '#d39a2e',
  gas_store: '#d39a2e',
  police: '#3b6fc0',
  clinic: '#d8d8d8',
};

/** Overview pixels per meter (the whole map is pre-rendered once). */
const MAP_PPM = 0.75;
/** On-screen meters shown across the minimap diameter. */
const VIEW_M = 260;
/** CSS size of the minimap. */
const SIZE = 190;

/**
 * North-up circular minimap in the bottom-right corner. The whole district is drawn once into an
 * offscreen canvas; each frame copies the window around the player and draws a facing arrow.
 */
export class Minimap {
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private overview: HTMLCanvasElement;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private timer = 0;

  constructor(
    mount: HTMLElement,
    private geo: MapGeometry,
  ) {
    this.canvas.className = 'minimap';
    this.canvas.width = this.canvas.height = Math.round(SIZE * this.dpr);
    this.canvas.style.width = this.canvas.style.height = `${SIZE}px`;
    mount.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.overview = renderOverview(geo);
  }

  update(game: Game, dt: number): void {
    this.timer += dt;
    if (this.timer < 1 / 30) return;
    this.timer = 0;
    const player = game.ecs.query('player', 'transform')[0];
    if (player === undefined) return;
    const t = game.ecs.get(player, 'transform')!;
    const c = game.ecs.get(player, 'character');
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
    // Copy the overview window centred on the player.
    const k = scale / MAP_PPM;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.overview, px / 2 - (t.x - x0) * MAP_PPM * k, px / 2 - (t.y - y0) * MAP_PPM * k, this.overview.width * k, this.overview.height * k);
    // Facing arrow.
    ctx.translate(px / 2, px / 2);
    ctx.rotate(c?.facing ?? t.angle);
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
  }
}

/** Draws ground, lots, roads and buildings of the whole map into one canvas. */
function renderOverview(geo: MapGeometry): HTMLCanvasElement {
  const { x0, y0, x1, y1 } = geo.data.bounds;
  const cv = document.createElement('canvas');
  cv.width = Math.ceil((x1 - x0) * MAP_PPM);
  cv.height = Math.ceil((y1 - y0) * MAP_PPM);
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(MAP_PPM, 0, 0, MAP_PPM, -x0 * MAP_PPM, -y0 * MAP_PPM);
  ctx.fillStyle = COLORS[geo.data.ground] ?? COLORS.grass;
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  const poly = (pts: [number, number][]) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  };
  for (const s of geo.shapes) {
    if (s.layer > LAYER.ISLAND || s.layer === LAYER.CURB) continue;
    const col = COLORS[s.mat];
    if (!col) continue;
    poly(s.pts);
    ctx.fillStyle = col;
    ctx.fill();
  }
  for (const b of geo.data.buildings) {
    poly(b.poly);
    ctx.fillStyle = BUILDING[b.type] ?? '#b9b2a6';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  return cv;
}
