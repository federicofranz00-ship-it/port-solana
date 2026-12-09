import { Graphics } from 'pixi.js';
import type { Body } from 'planck';
import type { Game } from './Game';
import { buildMap, type MapGeometry } from '../map/build';
import { MapArt } from '../map/art';
import { MapRenderer } from '../map/render';
import { rectPoly } from '../map/geom';
import type { MapData, Prop } from '../map/types';

/** The loaded map: data + generated geometry + art + renderer. */
export class MapWorld {
  readonly laneDebug = new Graphics();
  /** Solid footprint body per building; switched off while its interior is built. */
  readonly footprints = new Map<string, Body>();
  showLanes = false;

  private constructor(
    readonly geo: MapGeometry,
    readonly art: MapArt,
    readonly renderer: MapRenderer,
  ) {}

  static async load(game: Game, name = new URLSearchParams(location.search).get('map') ?? 'district1'): Promise<MapWorld> {
    const base = import.meta.env.BASE_URL;
    const [data, art] = await Promise.all([
      fetch(`${base}maps/${name}.json`).then((r) => r.json() as Promise<MapData>),
      MapArt.load(base),
    ]);
    const geo = buildMap(data);
    const renderer = new MapRenderer(game.app.renderer, geo, art, game.objectLayer);
    game.groundLayer.addChild(renderer.ground);
    const world = new MapWorld(geo, art, renderer);
    world.addColliders(game);
    world.laneDebug.visible = false;
    game.debugLayer.addChild(world.laneDebug);
    return world;
  }

  private addColliders(game: Game): void {
    const { data } = this.geo;
    const P = game.physics;
    for (const b of data.buildings) this.footprints.set(b.id, P.staticPolygon(b.poly, { kind: 'building', id: b.id }));
    for (const lot of data.lots) if (lot.surface === 'water') P.staticPolygon(lot.poly, { kind: 'water' });
    for (const p of [...data.props, ...this.geo.decor]) addPropCollider(game, p);
    const { x0, y0, x1, y1 } = data.bounds;
    const t = 4;
    P.staticBox((x0 + x1) / 2, y0 - t / 2, x1 - x0 + 2 * t, t);
    P.staticBox((x0 + x1) / 2, y1 + t / 2, x1 - x0 + 2 * t, t);
    P.staticBox(x0 - t / 2, (y0 + y1) / 2, t, y1 - y0);
    P.staticBox(x1 + t / 2, (y0 + y1) / 2, t, y1 - y0);
  }

  update(game: Game): void {
    const view = game.camera.viewRect();
    this.renderer.update(view, game.camera.scale * game.app.renderer.resolution);
    if (this.showLanes) this.drawLanes(view, game.camera.scale);
  }

  toggleLanes(): void {
    this.showLanes = !this.showLanes;
    this.laneDebug.visible = this.showLanes;
    this.laneDebug.clear();
  }

  /** F4: lanes (cyan), turn connectors (left pink, right green, straight yellow), stop lines. */
  private drawLanes(v: { x0: number; y0: number; x1: number; y1: number }, ppm: number): void {
    const g = this.laneDebug;
    g.clear();
    const w = 1.6 / ppm;
    const near = (pts: [number, number][]) => pts.some(([x, y]) => x > v.x0 - 5 && x < v.x1 + 5 && y > v.y0 - 5 && y < v.y1 + 5);
    for (const l of this.geo.lanes.lanes.values()) {
      if (!near(l.line.pts)) continue;
      g.poly(l.line.pts.flat(), false).stroke({ width: w, color: 0x00e5ff, alpha: 0.85 });
      // direction chevrons
      for (let s = 4; s < l.line.length; s += 8) {
        const { p, t } = l.line.at(s);
        const a = 0.6;
        g.moveTo(p[0] - t[0] * a - t[1] * a * 0.6, p[1] - t[1] * a + t[0] * a * 0.6)
          .lineTo(p[0], p[1])
          .lineTo(p[0] - t[0] * a + t[1] * a * 0.6, p[1] - t[1] * a - t[0] * a * 0.6)
          .stroke({ width: w, color: 0x00e5ff });
      }
      if (l.stopBeforeEnd !== undefined) {
        const { p, t } = l.line.at(l.line.length - l.stopBeforeEnd);
        g.circle(p[0], p[1], 0.35).fill(0xff3b3b);
        void t;
      }
    }
    for (const c of this.geo.lanes.connectors) {
      if (!near(c.line.pts)) continue;
      const color = c.turn === 'left' ? 0xff4fa3 : c.turn === 'right' ? 0x7dff4f : c.turn === 'straight' ? 0xffd166 : 0xffffff;
      g.poly(c.line.pts.flat(), false).stroke({ width: w * 0.8, color, alpha: 0.75 });
    }
  }
}

const RADIUS: Partial<Record<Prop['type'], number>> = {
  palm: 0.35,
  tree: 0.4,
  streetlight: 0.16,
  traffic_light: 0.2,
  stop_sign: 0.08,
  hydrant: 0.22,
  bin: 0.32,
};

function addPropCollider(game: Game, p: Prop): void {
  const r = RADIUS[p.type];
  if (r) {
    game.physics.staticCircle(p.x, p.y, r, { kind: 'prop', id: p.id });
    return;
  }
  const box = (w: number, h: number) => game.physics.staticPolygon(rectPoly([p.x, p.y], w, h, p.rot ?? 0), { kind: 'prop', id: p.id });
  if (p.type === 'bench') box(1.7, 0.5);
  else if (p.type === 'gas_pump') box(2.4, 0.9);
  else if (p.type === 'bus_stop') box(4.2, 1.5);
  // parked cars are real vehicles, spawned by the vehicle manager
}
