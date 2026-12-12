import type { EditorModel, Sel } from './model';
import { centroid } from '../../map/geom';
import type { Vec } from '../../map/types';
import type { Building, Control, PropType } from '../../map/types';

export interface View {
  /** World point at the canvas centre. */
  cx: number;
  cy: number;
  /** Canvas pixels per meter. */
  ppm: number;
  w: number;
  h: number;
}

export const toScreen = (v: View, [x, y]: Vec): Vec => [(x - v.cx) * v.ppm + v.w / 2, (y - v.cy) * v.ppm + v.h / 2];
export const toWorld = (v: View, [sx, sy]: Vec): Vec => [(sx - v.w / 2) / v.ppm + v.cx, (sy - v.h / 2) / v.ppm + v.cy];

const FILL: Record<string, string> = {
  grass: '#6b8f42',
  dirt: '#8f7a58',
  concrete: '#b3ada2',
  plaza: '#cdbfa6',
  parking: '#4a4a4f',
  sand: '#e2cf9c',
  water: '#2b86a8',
  asphalt: '#38383d',
  alley: '#403d3b',
  sidewalk: '#c8c2b5',
  curb: '#e1ddd3',
  pavers: '#b36b4f',
  gravel: '#aaa497',
  slab: '#a9a59b',
  asphalt_old: '#4a4a4c',
  boardwalk: '#9c8a70',
  wetsand: '#c6b07c',
  mark_white: 'rgba(243,241,234,0.9)',
  mark_yellow: 'rgba(241,195,60,0.9)',
  shadow: 'rgba(11,13,20,0.25)',
};

const BUILDING_FILL: Partial<Record<Building['type'], string>> = {
  house: '#c9a27e',
  apartment: '#a9a39a',
  store: '#d7c59c',
  minimarket: '#e0a53a',
  gunshop: '#c0563b',
  gas_store: '#e0a53a',
  restaurant: '#d98f6a',
  bar: '#8f5a7a',
  office: '#8d9cb0',
  warehouse: '#8a8a7c',
  garage: '#7d7d82',
  motel: '#d3b27a',
  workshop: '#8d7f6c',
  hotel: '#c4b7d6',
  police: '#3b6fc0',
  clinic: '#e8e8e8',
};

const PROP_COLOR: Partial<Record<PropType, string>> = {
  palm: '#3f8a3a',
  tree: '#2f6f2f',
  bush: '#4e8a3a',
  bench: '#8a5a32',
  bin: '#2c5d3a',
  hydrant: '#d33',
  streetlight: '#ddd',
  traffic_light: '#222',
  stop_sign: '#c00',
  gas_pump: '#e44',
  gas_canopy: 'rgba(235,235,235,0.6)',
  parked_car: '#2d65c8',
  ac_unit: '#999',
};

const CONTROL_COLOR: Record<Control, string> = {
  auto: '#fff',
  signal: '#4caf50',
  stop: '#e53935',
  allstop: '#ff7043',
  yield: '#fdd835',
  none: '#9e9e9e',
  roundabout: '#29b6f6',
};

const ENTRANCE_COLOR = { front: '#00e676', back: '#ffca28', service: '#ab47bc', garage: '#29b6f6' };

export interface Overlay {
  sel: Sel | null;
  hover: Sel | null;
  lanes: boolean;
  /** Tool previews in world coordinates. */
  roadFrom?: Vec;
  cursor?: Vec;
  rect?: [Vec, Vec];
  lotPts?: Vec[];
}

export function draw(ctx: CanvasRenderingContext2D, m: EditorModel, v: View, o: Overlay, dpr = 1): void {
  const { data, geo } = m;
  const T = (a: number, d: number, e: number, f: number) => ctx.setTransform(a * dpr, 0, 0, d * dpr, e * dpr, f * dpr);
  T(1, 1, 0, 0);
  ctx.fillStyle = '#1b1e24';
  ctx.fillRect(0, 0, v.w, v.h);
  const vx0 = v.cx - v.w / 2 / v.ppm, vx1 = v.cx + v.w / 2 / v.ppm;
  const vy0 = v.cy - v.h / 2 / v.ppm, vy1 = v.cy + v.h / 2 / v.ppm;
  const inView = (b: { x0: number; y0: number; x1: number; y1: number }) => b.x1 >= vx0 && b.x0 <= vx1 && b.y1 >= vy0 && b.y0 <= vy1;

  // World transform.
  T(v.ppm, v.ppm, -v.cx * v.ppm + v.w / 2, -v.cy * v.ppm + v.h / 2);
  const B = data.bounds;
  ctx.fillStyle = FILL[data.ground] ?? FILL.grass;
  ctx.fillRect(B.x0, B.y0, B.x1 - B.x0, B.y1 - B.y0);
  const path = (pts: Vec[], close = true) => {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, pts[i][0], pts[i][1]);
    if (close) ctx.closePath();
  };

  // Generated ground shapes (skip fine detail when zoomed far out).
  const detail = v.ppm > 1.2;
  for (let i = 0; i < geo.shapes.length; i++) {
    const s = geo.shapes[i];
    if (!detail && s.layer >= 6) continue;
    if (!inView(m.boxes[i])) continue;
    path(s.pts);
    ctx.fillStyle = FILL[s.mat] ?? '#f0f';
    ctx.fill();
  }

  // Lots (outline, so the generated ground stays visible).
  ctx.lineWidth = 1.5 / v.ppm;
  ctx.setLineDash([6 / v.ppm, 4 / v.ppm]);
  for (const l of data.lots) {
    path(l.poly);
    ctx.strokeStyle = isSel(o.sel, 'lot', l.id) ? '#ffeb3b' : isSel(o.hover, 'lot', l.id) ? '#fff' : 'rgba(255,255,255,0.35)';
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Buildings.
  for (const b of data.buildings) {
    path(b.poly);
    ctx.fillStyle = BUILDING_FILL[b.type] ?? '#aaa';
    ctx.fill();
    const sel = isSel(o.sel, 'building', b.id), hov = isSel(o.hover, 'building', b.id);
    ctx.lineWidth = (sel ? 3 : 1) / v.ppm;
    ctx.strokeStyle = sel ? '#ffeb3b' : hov ? '#fff' : 'rgba(0,0,0,0.5)';
    ctx.stroke();
    if (v.ppm > 1.5)
      for (const e of b.entrances) {
        const a = b.poly[e.edge], c = b.poly[(e.edge + 1) % b.poly.length];
        if (!a || !c) continue;
        ctx.beginPath();
        ctx.arc(a[0] + (c[0] - a[0]) * e.t, a[1] + (c[1] - a[1]) * e.t, Math.max(0.6, 3 / v.ppm), 0, Math.PI * 2);
        ctx.fillStyle = ENTRANCE_COLOR[e.kind];
        ctx.fill();
      }
  }

  // Props.
  for (const p of [...data.props, ...(v.ppm > 2 ? geo.decor : [])]) {
    if (p.x < vx0 - 20 || p.x > vx1 + 20 || p.y < vy0 - 20 || p.y > vy1 + 20) continue;
    const generated = !data.props.includes(p);
    ctx.fillStyle = PROP_COLOR[p.type] ?? '#f0f';
    ctx.globalAlpha = generated ? 0.55 : 1;
    if (p.w && p.h) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot ?? 0);
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.type === 'palm' || p.type === 'tree' ? 1.6 : 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (!generated && (isSel(o.sel, 'prop', p.id) || isSel(o.hover, 'prop', p.id))) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(1, 8 / v.ppm), 0, Math.PI * 2);
      ctx.lineWidth = 2 / v.ppm;
      ctx.strokeStyle = isSel(o.sel, 'prop', p.id) ? '#ffeb3b' : '#fff';
      ctx.stroke();
    }
  }

  // Lane graph.
  if (o.lanes && v.ppm > 1) {
    ctx.lineWidth = 1.2 / v.ppm;
    for (const l of geo.lanes.lanes.values()) {
      path(l.line.pts, false);
      ctx.strokeStyle = 'rgba(0,229,255,0.85)';
      ctx.stroke();
    }
    for (const c of geo.lanes.connectors) {
      path(c.line.pts, false);
      ctx.strokeStyle = c.turn === 'left' ? 'rgba(255,79,163,0.7)' : c.turn === 'right' ? 'rgba(125,255,79,0.7)' : 'rgba(255,209,102,0.7)';
      ctx.stroke();
    }
  }

  // Road centre lines for hovered / selected roads, with control points.
  for (const s of [o.hover, o.sel]) {
    if (s?.kind !== 'road') continue;
    const rg = geo.roads.get(s.id);
    if (!rg) continue;
    path(rg.line.pts, false);
    ctx.lineWidth = (s === o.sel ? 3 : 2) / v.ppm;
    ctx.strokeStyle = s === o.sel ? '#ffeb3b' : '#fff';
    ctx.stroke();
  }

  // Screen-space handles.
  T(1, 1, 0, 0);
  const S = (p: Vec) => toScreen(v, p);
  if (o.sel?.kind === 'road') {
    const r = m.road(o.sel.id);
    for (const c of r?.points ?? []) {
      const [x, y] = S(c);
      ctx.fillStyle = '#ffeb3b';
      ctx.fillRect(x - 5, y - 5, 10, 10);
      ctx.strokeStyle = '#000';
      ctx.strokeRect(x - 5, y - 5, 10, 10);
    }
  }
  for (const s of [o.sel]) {
    if (s?.kind !== 'building' && s?.kind !== 'lot') continue;
    const poly = s.kind === 'building' ? m.building(s.id)?.poly : m.lot(s.id)?.poly;
    for (const c of poly ?? []) {
      const [x, y] = S(c);
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffeb3b';
      ctx.fill();
      ctx.strokeStyle = '#000';
      ctx.stroke();
    }
  }
  if (v.ppm > 0.6)
    for (const n of data.nodes) {
      if (n.x < vx0 - 5 || n.x > vx1 + 5 || n.y < vy0 - 5 || n.y > vy1 + 5) continue;
      const [x, y] = S([n.x, n.y]);
      const ng = geo.nodes.get(n.id);
      const sel = isSel(o.sel, 'node', n.id), hov = isSel(o.hover, 'node', n.id);
      ctx.beginPath();
      ctx.arc(x, y, sel ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = CONTROL_COLOR[ng?.control ?? 'none'];
      ctx.fill();
      ctx.lineWidth = sel || hov ? 2.5 : 1.5;
      ctx.strokeStyle = sel ? '#ffeb3b' : hov ? '#fff' : '#000';
      ctx.stroke();
    }

  // Spawn marker.
  {
    const [x, y] = S([data.spawn.x, data.spawn.y]);
    ctx.font = 'bold 16px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd34d';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 3;
    ctx.strokeText('★', x, y);
    ctx.fillText('★', x, y);
  }

  // Labels for named buildings.
  if (v.ppm > 1.2) {
    ctx.font = '12px system-ui';
    ctx.textAlign = 'center';
    for (const b of data.buildings) {
      if (!b.name) continue;
      const [x, y] = S(centroid(b.poly));
      if (x < -50 || x > v.w + 50 || y < -20 || y > v.h + 20) continue;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(b.name, x, y);
      ctx.fillStyle = '#fff';
      ctx.fillText(b.name, x, y);
    }
  }

  // Tool previews.
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ffeb3b';
  ctx.setLineDash([6, 4]);
  if (o.roadFrom && o.cursor) {
    const a = S(o.roadFrom), b = S(o.cursor);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  if (o.rect) {
    const a = S(o.rect[0]), b = S(o.rect[1]);
    ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  }
  if (o.lotPts?.length) {
    ctx.beginPath();
    o.lotPts.map(S).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (o.cursor) {
      const c = S(o.cursor);
      ctx.lineTo(c[0], c[1]);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function isSel(s: Sel | null, kind: Sel['kind'], id: string): boolean {
  return !!s && s.kind === kind && s.id === id;
}
