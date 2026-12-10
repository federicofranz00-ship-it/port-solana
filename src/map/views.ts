import { Container, Graphics, Matrix, Sprite } from 'pixi.js';
import type { MapArt } from './art';
import type { Building, BuildingType, Prop, RoofMaterial, Vec } from './types';
import { defaultRoof } from './roof';
import { roofUnits } from '../interior/plan';
import { add, centroid, dist, hashStr, mul, norm, pointInPoly, rng, sub } from './geom';
import { paintLamp, signalLamps, type Lamp } from '../traffic/signals';

/** Draw order inside the object layer (characters are 20). */
export const Z = { GROUND_PROP: 5, CAR: 8, BUILDING: 10, CANOPY: 24, POLE: 26, TREE: 30 } as const;

const ROOF_COLOR: Record<RoofMaterial, number> = {
  membrane: 0xe2e0d9,
  tar: 0x56585e,
  terracotta: 0xc0673f,
  metal: 0x9aa4ad,
  gravel: 0x8f8b83,
  glass: 0x3d4f63,
  pastel: 0xf2e6d0,
};

/** Painted seaside roofs: one of these per building. */
const PASTEL = [0xf6d6d0, 0xd3eee4, 0xf7e7b9, 0xd9e4f5, 0xf3d9ea, 0xfff4e2, 0xe2f0cf];

export { defaultRoof };

const AWNING: Partial<Record<BuildingType, number>> = {
  minimarket: 0xd8363a,
  gunshop: 0x2f4a3a,
  gas_store: 0x2b6cb0,
  restaurant: 0xe07b2e,
  bar: 0x7a3c8f,
  store: 0x2d8f8a,
  hotel: 0x9c7b3c,
  clinic: 0x3a8fd8,
  police: 0x22324f,
};

/** Rotated frame of a footprint along its longest edge (good for rectangles). */
function frame(poly: Vec[]): { c: Vec; ax: Vec; ay: Vec; w: number; h: number } {
  let best = 0, bi = 0;
  for (let i = 0; i < poly.length; i++) {
    const d = dist(poly[i], poly[(i + 1) % poly.length]);
    if (d > best) {
      best = d;
      bi = i;
    }
  }
  const ax = norm(sub(poly[(bi + 1) % poly.length], poly[bi]));
  const ay: Vec = [-ax[1], ax[0]];
  const c = centroid(poly);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of poly) {
    const d = sub(p, c);
    const u = d[0] * ax[0] + d[1] * ax[1], v = d[0] * ay[0] + d[1] * ay[1];
    x0 = Math.min(x0, u);
    x1 = Math.max(x1, u);
    y0 = Math.min(y0, v);
    y1 = Math.max(y1, v);
  }
  return { c: add(c, add(mul(ax, (x0 + x1) / 2), mul(ay, (y0 + y1) / 2))), ax, ay, w: x1 - x0, h: y1 - y0 };
}

export function buildingView(b: Building, art: MapArt): Container {
  const view = new Container();
  view.zIndex = Z.BUILDING;
  view.label = `building:${b.id}`;
  const g = new Graphics();
  const flat = b.poly.flat();
  const mat = b.roof ?? defaultRoof(b.type);
  const rand = rng(hashStr(b.id));
  const shade = 0.9 + rand() * 0.18;
  const tex = art.texture(`tex_roof_${mat}`);
  const base = mat === 'pastel' ? PASTEL[Math.floor(rand() * PASTEL.length)] : 0xffffff;
  const roofSprite = b.roofSprite ? art.sprite(b.roofSprite) : undefined;

  if (roofSprite) {
    const f = frame(b.poly);
    const s = new Sprite(roofSprite);
    s.anchor.set(0.5);
    s.position.set(f.c[0], f.c[1]);
    s.rotation = Math.atan2(f.ax[1], f.ax[0]);
    s.width = f.w;
    s.height = f.h;
    view.addChild(s);
  } else {
    g.poly(flat);
    if (tex) {
      g.fill({
        texture: tex,
        color: tint(base, shade),
        textureSpace: 'global',
        matrix: new Matrix().scale((mat === 'glass' ? 6 : 4) / tex.width, (mat === 'glass' ? 6 : 4) / tex.height),
      });
    } else g.fill(tint(mat === 'pastel' ? base : ROOF_COLOR[mat], shade));
    // parapet / roof edge
    const edge = mat === 'tar' ? 0x8a8c92 : mat === 'glass' ? 0xc8ced6 : mat === 'pastel' ? tint(base, 1.06) : 0xf1efe8;
    g.poly(flat).stroke({ width: mat === 'glass' ? 0.6 : 0.45, color: tint(edge, shade), alignment: 1 });
    g.poly(flat).stroke({ width: 0.08, color: 0x1d1f24, alpha: 0.55, alignment: 0 });
    roofDetails(g, view, b, mat, rand, art);
  }

  view.addChildAt(g, 0);
  return view;
}

/** Awnings and canopies outside a building's doors. Drawn above characters: you walk under them. */
export function awningView(b: Building): Container | null {
  if (!b.entrances.length) return null;
  const aw = new Graphics();
  aw.label = `awning:${b.id}`;
  aw.zIndex = Z.CANOPY;
  for (const e of b.entrances) {
    const a = b.poly[e.edge], c = b.poly[(e.edge + 1) % b.poly.length];
    if (!a || !c) continue;
    const along = norm(sub(c, a));
    const out: Vec = [along[1], -along[0]]; // outward for clockwise footprints (y down)
    const p = add(a, mul(sub(c, a), e.t));
    const w = (e.width ?? (e.kind === 'garage' ? 3 : 1.6)) + (e.kind === 'front' ? 1.2 : 0.4);
    const d = e.kind === 'front' ? 1.4 : 0.6;
    const color = e.kind === 'front' ? (AWNING[b.type] ?? 0x6c7480) : 0x4b4f57;
    const q0 = add(p, mul(along, -w / 2)), q1 = add(p, mul(along, w / 2));
    aw.poly([...q0, ...q1, ...add(q1, mul(out, d)), ...add(q0, mul(out, d))]).fill(color);
    if (e.kind === 'front' && AWNING[b.type]) {
      // white stripes on shop awnings
      for (let k = 0.25; k < w - 0.2; k += 0.5) {
        const s0 = add(q0, mul(along, k));
        aw.poly([...s0, ...add(s0, mul(along, 0.22)), ...add(add(s0, mul(along, 0.22)), mul(out, d)), ...add(s0, mul(out, d))]).fill({
          color: 0xffffff,
          alpha: 0.75,
        });
      }
    }
    aw.poly([...q0, ...q1, ...add(q1, mul(out, d)), ...add(q0, mul(out, d))]).stroke({ width: 0.06, color: 0x000000, alpha: 0.35 });
  }
  return aw;
}

function roofDetails(g: Graphics, view: Container, b: Building, mat: RoofMaterial, rand: () => number, art: MapArt): void {
  const f = frame(b.poly);
  const at = (u: number, v: number): Vec => add(f.c, add(mul(f.ax, u * f.w), mul(f.ay, v * f.h)));
  if (mat === 'terracotta') {
    // ridge line along the long axis
    const p = at(-0.42, 0), q = at(0.42, 0);
    g.moveTo(p[0], p[1]).lineTo(q[0], q[1]).stroke({ width: 0.25, color: 0x8f4a2c, alpha: 0.8 });
    return;
  }
  if (mat === 'metal') {
    for (let k = -0.45; k <= 0.45; k += 0.06) {
      const p = at(k, -0.47), q = at(k, 0.47);
      g.moveTo(p[0], p[1]).lineTo(q[0], q[1]);
    }
    g.stroke({ width: 0.05, color: 0x000000, alpha: 0.18 });
  }
  // AC units come from the roof floor plan, which also gives them collision up there
  const acTex = art.sprite('prop_ac_unit');
  const units = roofUnits(b);
  for (const { p, angle } of units) {
    if (acTex) {
      const s = new Sprite(acTex);
      s.anchor.set(0.5);
      s.position.set(p[0], p[1]);
      s.rotation = angle;
      s.scale.set(1.5 / Math.max(acTex.width, acTex.height));
      view.addChild(s);
    } else {
      const w = 1.4, h = 1.1;
      const cs = Math.cos(angle), sn = Math.sin(angle);
      const corner = (x: number, y: number) => [p[0] + x * cs - y * sn, p[1] + x * sn + y * cs];
      g.poly([...corner(-w / 2, -h / 2), ...corner(w / 2, -h / 2), ...corner(w / 2, h / 2), ...corner(-w / 2, h / 2)]).fill(0xc9ced4);
      g.circle(p[0], p[1], 0.32).fill(0x5d636b);
    }
  }
  // small vents, kept off the units
  for (let i = 0; i < 3; i++) {
    const q = at(rand() * 0.8 - 0.4, rand() * 0.8 - 0.4);
    if (pointInPoly(q, b.poly) && units.every((u) => dist(u.p, q) > 1.3)) g.circle(q[0], q[1], 0.18).fill(0x6f747b);
  }
}

// ---------------------------------------------------------------------------------------

const SPRITE_FOR: Partial<Record<Prop['type'], [string, number]>> = {
  palm: ['veg_palm', 6],
  tree: ['veg_tree', 7],
  bush: ['veg_bush', 2.2],
  bench: ['prop_bench', 1.8],
  bin: ['prop_bin', 0.7],
  hydrant: ['prop_hydrant', 0.5],
  gas_pump: ['prop_gas_pump', 2.6],
  ac_unit: ['prop_ac_unit', 1.4],
  container: ['prop_container', 12.2],
  umbrella: ['prop_umbrella', 2.6],
  lifeguard_tower: ['prop_lifeguard_tower', 3.6],
  mangrove: ['veg_mangrove', 6],
};

const VEG = new Set<Prop['type']>(['palm', 'tree', 'bush', 'mangrove']);

export function propView(p: Prop, art: MapArt): Container {
  const c = new Container();
  c.position.set(p.x, p.y);
  c.rotation = p.rot ?? 0;
  c.label = `prop:${p.type}`;
  const rand = rng(hashStr(p.id));
  const spr = SPRITE_FOR[p.type];
  const tex = spr ? art.sprite(spr[0]) : undefined;
  c.zIndex = p.type === 'palm' || p.type === 'tree' || p.type === 'mangrove' ? Z.TREE : p.type === 'container' ? Z.BUILDING : p.type === 'umbrella' || p.type === 'lifeguard_tower' ? Z.CANOPY : Z.GROUND_PROP;

  if (tex && spr) {
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    const size = (p.w ?? spr[1]) * (VEG.has(p.type) && p.type !== 'bush' ? 0.85 + rand() * 0.3 : 1);
    s.scale.set(size / Math.max(tex.width, tex.height));
    if (p.type === 'container') {
      s.tint = CONTAINER_PAINTS[Math.floor(rand() * CONTAINER_PAINTS.length)];
      const w = p.w ?? 12.2, h = p.h ?? 2.44;
      c.addChild(new Graphics().rect(-w / 2 + 0.7, -h / 2 + 0.7, w, h).fill({ color: 0x0b0d14, alpha: 0.28 }));
      s.scale.set(w / tex.width, h / tex.height);
    } else if (p.type === 'umbrella') {
      s.rotation = rand() * Math.PI * 2;
      c.addChild(new Graphics().circle(0.4, 0.4, 1.3).fill({ color: 0x0b0d14, alpha: 0.18 }));
    } else if (p.type === 'lifeguard_tower') {
      c.addChild(new Graphics().rect(-1.1, -1.1, 3.2, 3.2).fill({ color: 0x0b0d14, alpha: 0.22 }));
    }
    if (VEG.has(p.type)) {
      s.rotation = rand() * Math.PI * 2;
      // Soft ground shadow cast toward the bottom-right (light from the top-left).
      const r = size * (p.type === 'palm' ? 0.3 : 0.4);
      const off = p.type === 'bush' ? 0.25 : size * 0.12;
      // Undo the container rotation so the shadow always falls the same way.
      const cs = Math.cos(-c.rotation), sn = Math.sin(-c.rotation);
      const sh = new Graphics().circle((off * cs - off * sn) * 100, (off * sn + off * cs) * 100, r * 100).fill({ color: 0x0b0d14, alpha: 0.22 });
      sh.scale.set(0.01);
      c.addChild(sh);
    }
    c.addChild(s);
    return c;
  }

  const g = new Graphics();
  c.addChild(g);
  switch (p.type) {
    case 'palm':
    case 'tree':
    case 'mangrove':
    case 'bush': {
      const r = p.type === 'bush' ? 1 : p.type === 'palm' ? 2.6 : 3.2;
      g.circle(0.4, 0.4, r).fill({ color: 0, alpha: 0.25 });
      for (let i = 0; i < 7; i++) {
        const a = rand() * Math.PI * 2, d = rand() * r * 0.45;
        g.circle(Math.cos(a) * d, Math.sin(a) * d, r * (0.45 + rand() * 0.3)).fill(i % 2 ? 0x4f7f34 : 0x5f9440);
      }
      break;
    }
    case 'streetlight':
      c.zIndex = Z.POLE;
      g.rect(0, -0.07, 2.3, 0.14).fill(0x50545a);
      g.roundRect(1.9, -0.22, 0.8, 0.44, 0.12).fill(0xd8dbe0);
      g.circle(0, 0, 0.16).fill(0x3c4046);
      break;
    case 'traffic_light': {
      c.zIndex = Z.POLE;
      g.rect(0, -0.08, 4.6, 0.16).fill(0x3a3d42);
      g.circle(0, 0, 0.2).fill(0x2a2d31);
      g.roundRect(3.9, -0.55, 0.55, 1.1, 0.1).fill(0x22252a);
      const lamp = new Graphics();
      lamp.label = 'lamp';
      paintLamp(lamp, 'red', false);
      c.addChild(lamp);
      // the signal controller repaints it while the view lives
      const d = p as Prop & { node?: string; group?: number };
      if (d.node !== undefined && d.group !== undefined && d.group >= 0) {
        const entry: Lamp = { g: lamp, node: d.node, group: d.group, key: '' };
        signalLamps.add(entry);
        c.on('destroyed', () => signalLamps.delete(entry));
      }
      break;
    }
    case 'bus_stop': {
      // shelter seen from above: roof panel along the kerb, a sign pole at the front end
      c.zIndex = Z.POLE;
      g.rect(-2.1 + 0.25, -0.75 + 0.25, 4.2, 1.5).fill({ color: 0x0b0d14, alpha: 0.22 });
      g.roundRect(-2.1, -0.75, 4.2, 1.5, 0.12).fill(0x2f6f8f).stroke({ width: 0.08, color: 0x1c4255 });
      for (let x = -1.7; x <= 1.7; x += 0.85) g.rect(x - 0.03, -0.7, 0.06, 1.4).fill({ color: 0x1c4255, alpha: 0.7 });
      g.circle(2.7, -0.45, 0.09).fill(0x6b7078);
      g.roundRect(2.45, -0.75, 0.5, 0.3, 0.05).fill(0xf2c230).stroke({ width: 0.04, color: 0x333333 });
      break;
    }
    case 'stop_sign':
      c.zIndex = Z.POLE;
      g.circle(0, 0, 0.07).fill(0x777777);
      g.regularPoly(0, 0, 0.36, 8, Math.PI / 8).fill(0xc8282e).stroke({ width: 0.05, color: 0xffffff });
      break;
    case 'hydrant':
      g.circle(0, 0, 0.22).fill(0xc8352b);
      g.circle(0, 0, 0.11).fill(0xe8c64a);
      break;
    case 'bench':
      g.rect(-0.85, -0.28, 1.7, 0.56).fill(0x8a5a32);
      for (let k = -0.18; k <= 0.18; k += 0.18) g.rect(-0.85, k - 0.03, 1.7, 0.05).fill(0x5d3a1e);
      break;
    case 'bin':
      g.circle(0, 0, 0.32).fill(0x2f5d3d).stroke({ width: 0.06, color: 0x1d3a26 });
      break;
    case 'gas_pump':
      g.roundRect(-0.7, -0.35, 1.4, 0.7, 0.12).fill(0xf2f2f2).stroke({ width: 0.06, color: 0xb52a2a });
      g.rect(-0.2, -0.2, 0.4, 0.4).fill(0x2b2f36);
      break;
    case 'gas_canopy': {
      c.zIndex = Z.CANOPY;
      const w = p.w ?? 16, h = p.h ?? 10;
      const ct = art.sprite('bld_gas_canopy');
      if (ct) {
        const s = new Sprite(ct);
        s.anchor.set(0.5);
        s.width = w;
        s.height = h;
        c.addChild(s);
      } else {
        g.rect(-w / 2 + 0.6, -h / 2 + 0.6, w, h).fill({ color: 0, alpha: 0.25 });
        g.rect(-w / 2, -h / 2, w, h).fill(0xf4f4f1).stroke({ width: 0.5, color: 0xc93434, alignment: 1 });
        for (let x = -w / 2 + 2; x < w / 2 - 1; x += 4) g.rect(x, -h / 2 + 1.5, 2.4, h - 3).fill({ color: 0xdfe7ee, alpha: 0.8 });
      }
      c.alpha = 0.97;
      break;
    }
    case 'parked_car': {
      c.zIndex = Z.CAR;
      const body = art.sprite('veh_sedan_body');
      const paint = art.sprite('veh_sedan_body__paint');
      const len = p.w ?? 4.8;
      if (body) {
        const s = new Sprite(body);
        s.anchor.set(0.5);
        s.scale.set(len / body.width);
        c.addChild(s);
        if (paint) {
          const m = new Sprite(paint);
          m.anchor.set(0.5);
          m.scale.set(len / paint.width);
          m.tint = CAR_PAINTS[Math.floor(rand() * CAR_PAINTS.length)];
          m.blendMode = 'multiply';
          c.addChild(m);
        }
      } else {
        g.roundRect(-len / 2, -0.92, len, 1.84, 0.5).fill(CAR_PAINTS[Math.floor(rand() * CAR_PAINTS.length)]);
        g.roundRect(-0.6, -0.75, 1.9, 1.5, 0.3).fill(0x22272e);
      }
      break;
    }
    case 'ac_unit':
      g.rect(-0.65, -0.5, 1.3, 1).fill(0xc9ced4);
      g.circle(0, 0, 0.32).fill(0x5d636b);
      break;
    case 'container': {
      // corrugated steel box seen from above; stacks read as one tall block
      c.zIndex = Z.BUILDING;
      const w = p.w ?? 12.2, h = p.h ?? 2.44;
      const col = CONTAINER_PAINTS[Math.floor(rand() * CONTAINER_PAINTS.length)];
      g.rect(-w / 2 + 0.7, -h / 2 + 0.7, w, h).fill({ color: 0x0b0d14, alpha: 0.28 });
      g.rect(-w / 2, -h / 2, w, h).fill(col).stroke({ width: 0.08, color: tint(col, 0.6), alignment: 1 });
      for (let x = -w / 2 + 0.5; x < w / 2 - 0.3; x += 0.55) g.rect(x, -h / 2 + 0.12, 0.08, h - 0.24).fill({ color: tint(col, 0.75), alpha: 0.8 });
      g.rect(-w / 2 + 0.15, -h / 2 + 0.15, 0.5, h - 0.3).fill({ color: tint(col, 1.18), alpha: 0.7 });
      break;
    }
    case 'road_closed': {
      // striped barrier board with a sign
      c.zIndex = Z.POLE;
      const w = p.w ?? 8;
      g.rect(-w / 2, -0.35, w, 0.7).fill(0xf4f4f1).stroke({ width: 0.06, color: 0x333333 });
      for (let x = -w / 2; x < w / 2 - 0.2; x += 1) g.poly([x, -0.35, x + 0.5, -0.35, x + 0.8, 0.35, x + 0.3, 0.35]).fill(0xd6332a);
      g.roundRect(-1.3, 0.5, 2.6, 0.9, 0.08).fill(0xd6332a).stroke({ width: 0.06, color: 0xffffff });
      g.rect(-1, 0.88, 2, 0.14).fill(0xffffff);
      break;
    }
    case 'lifeguard_tower':
      c.zIndex = Z.CANOPY;
      g.rect(-1.6 + 0.5, -1.6 + 0.5, 3.2, 3.2).fill({ color: 0x0b0d14, alpha: 0.22 });
      g.rect(-1.6, -1.6, 3.2, 3.2).fill(LIFEGUARD[Math.floor(rand() * LIFEGUARD.length)]).stroke({ width: 0.12, color: 0xffffff });
      g.poly([-1.6, -1.6, 0, -0.3, 1.6, -1.6]).fill({ color: 0xffffff, alpha: 0.35 });
      g.rect(-0.5, 1.6, 1, 2.2).fill(0xc9b48a);
      break;
    case 'umbrella': {
      c.zIndex = Z.CANOPY;
      const col = UMBRELLA[Math.floor(rand() * UMBRELLA.length)];
      g.circle(0.4, 0.4, 1.3).fill({ color: 0x0b0d14, alpha: 0.18 });
      for (let k = 0; k < 8; k++) {
        const a0 = (k / 8) * Math.PI * 2, a1 = ((k + 1) / 8) * Math.PI * 2;
        g.poly([0, 0, Math.cos(a0) * 1.3, Math.sin(a0) * 1.3, Math.cos(a1) * 1.3, Math.sin(a1) * 1.3]).fill(k % 2 ? col : 0xf6f1e6);
      }
      if (rand() < 0.7) g.roundRect(1.2, -0.4, 1.9, 0.8, 0.2).fill(UMBRELLA[Math.floor(rand() * UMBRELLA.length)]);
      break;
    }
  }
  return c;
}

const CONTAINER_PAINTS = [0xb5452f, 0x2f5f8a, 0x3f7a4a, 0xc78a2a, 0x8a8f96, 0x6d3a6e, 0x1f7f86, 0xa8322d, 0x2b3f6b];
const LIFEGUARD = [0xe86a92, 0x5bc0c8, 0xf2c14e, 0x8bd17c, 0xf08a4b];
const UMBRELLA = [0xe63946, 0x2a9d8f, 0xf4a261, 0x457b9d, 0xe9c46a];

export const CAR_PAINTS = [0xf3f3f0, 0xc8102e, 0x1f4fa3, 0x2a2a2e, 0x8c9097, 0x2d6a4f, 0xd9a441, 0x6b2737, 0x9cc5e8, 0xe7e1d0];

function tint(c: number, k: number): number {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((c >> 8) & 255) * k));
  const b = Math.min(255, Math.round((c & 255) * k));
  return (r << 16) | (g << 8) | b;
}
