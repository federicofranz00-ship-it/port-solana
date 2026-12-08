/**
 * Dev aid: renders sample floor plans to an SVG/PNG contact sheet.
 *   npx tsx tools/preview-interiors.ts out.png [buildingId[:level] ...]
 * With no ids: the key buildings plus one building of each type (ground floor and first floor).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { MapData } from '../src/map/types';
import { planInterior, type FloorPlan } from '../src/interior/plan';
import { spec } from '../src/interior/furniture';

const [out = 'interiors.png', ...ids] = process.argv.slice(2);
const data = JSON.parse(readFileSync(new URL('../public/maps/district1.json', import.meta.url), 'utf8')) as MapData;
const byId = new Map(data.buildings.map((b) => [b.id, b]));

const picks: [string, number][] = [];
if (ids.length) for (const s of ids) picks.push([s.split(':')[0], Number(s.split(':')[1] ?? 0)]);
else {
  for (const b of data.buildings) if (b.key) picks.push([b.id, 0]);
  const seen = new Set<string>();
  for (const b of data.buildings) {
    if (b.key || seen.has(b.type)) continue;
    seen.add(b.type);
    picks.push([b.id, 0]);
    if (b.floors > 1) picks.push([b.id, 1]);
  }
}

const FLOOR: Record<string, string> = {
  wood: '#c9a77c', tile: '#dcdcd4', carpet: '#8f9bb0', linoleum: '#d8d2bf', concrete: '#a9a9a4', bath: '#cfe3ea', checker: '#e8e4da', roof: '#777',
};
const S = 14;
const PAD = 24;
const cells: { svg: string; w: number; h: number }[] = [];
for (const [id, level] of picks) {
  const b = byId.get(id);
  if (!b) continue;
  const p: FloorPlan = planInterior(b, level);
  const { W, D } = p.frame;
  const g: string[] = [];
  const X = (u: number) => PAD + u * S, Y = (v: number) => PAD + 16 + v * S;
  g.push(`<polygon points="${p.frame.outline.map(([u, v]) => `${X(u)},${Y(v)}`).join(' ')}" fill="#333"/>`);
  for (const r of p.rooms) {
    g.push(`<rect x="${X(r.r[0])}" y="${Y(r.r[1])}" width="${(r.r[2] - r.r[0]) * S}" height="${(r.r[3] - r.r[1]) * S}" fill="${FLOOR[r.floor]}"/>`);
    g.push(`<text x="${X(r.r[0]) + 3}" y="${Y(r.r[1]) + 10}" font-size="8" fill="#0008">${r.id}:${r.kind}</text>`);
  }
  for (const s of p.stairs)
    g.push(`<rect x="${X(s.r[0])}" y="${Y(s.r[1])}" width="${(s.r[2] - s.r[0]) * S}" height="${(s.r[3] - s.r[1]) * S}" fill="${s.kind === 'stairs' ? '#f5c04288' : '#42a5f588'}" stroke="#a70" stroke-dasharray="3 2"/>`);
  for (const it of p.items) {
    const sp = spec(it.type);
    const [fw, fd] = it.rot % 2 ? [sp.d, sp.w] : [sp.w, sp.d];
    const col = '#' + sp.color.toString(16).padStart(6, '0');
    g.push(`<rect x="${X(it.c[0] - fw / 2)}" y="${Y(it.c[1] - fd / 2)}" width="${fw * S}" height="${fd * S}" fill="${col}" stroke="#0006" stroke-width="0.6" opacity="${sp.floor ? 0.5 : 1}"/>`);
    // front marker
    const f = [[0, 1], [-1, 0], [0, -1], [1, 0]][it.rot % 4];
    g.push(`<circle cx="${X(it.c[0] + (f[0] * fw) / 2.4)}" cy="${Y(it.c[1] + (f[1] * fd) / 2.4)}" r="1.4" fill="#000a"/>`);
  }
  for (const w of p.walls)
    g.push(`<line x1="${X(w.a[0])}" y1="${Y(w.a[1])}" x2="${X(w.b[0])}" y2="${Y(w.b[1])}" stroke="#222" stroke-width="${(w.exterior ? 0.3 : 0.14) * S}" stroke-linecap="square"/>`);
  for (const w of p.windows) g.push(`<line x1="${X(w.a[0])}" y1="${Y(w.a[1])}" x2="${X(w.b[0])}" y2="${Y(w.b[1])}" stroke="#8fd3f4" stroke-width="2.5"/>`);
  for (const d of p.doors)
    g.push(`<line x1="${X(d.a[0])}" y1="${Y(d.a[1])}" x2="${X(d.b[0])}" y2="${Y(d.b[1])}" stroke="${d.exterior ? '#e53935' : d.locked ? '#8e24aa' : '#43a047'}" stroke-width="3"/>`);
  for (const l of p.lights) g.push(`<circle cx="${X(l[0])}" cy="${Y(l[1])}" r="2" fill="#ffeb3b"/>`);
  g.push(`<text x="${PAD}" y="${PAD + 8}" font-size="11" font-family="sans-serif">${b.id} ${b.type}${b.key ? ' (key)' : ''} L${level}/${p.levels} ${W.toFixed(1)}x${D.toFixed(1)}</text>`);
  const w = Math.max(...p.frame.outline.map((q) => q[0])) * S + 2 * PAD, h = D * S + 2 * PAD + 16;
  cells.push({ svg: g.join(''), w: Math.max(w, 260), h });
}

// shelf-pack into rows
const MAXW = 1800;
let x = 0, y = 0, rowH = 0;
const parts: string[] = [];
for (const c of cells) {
  if (x + c.w > MAXW) (x = 0), (y += rowH), (rowH = 0);
  parts.push(`<g transform="translate(${x},${y})">${c.svg}</g>`);
  x += c.w;
  rowH = Math.max(rowH, c.h);
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${MAXW}" height="${y + rowH}" style="background:#fff"><rect width="100%" height="100%" fill="#fff"/>${parts.join('')}</svg>`;
if (out.endsWith('.svg')) writeFileSync(out, svg);
else {
  const sharp = createRequire(import.meta.url)('sharp');
  await sharp(Buffer.from(svg)).png().toFile(out);
}
console.log(`${cells.length} plans -> ${out}`);
