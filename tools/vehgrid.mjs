/**
 * Draws a meter grid over vehicle sprites so rig points can be measured by eye.
 * Origin at the sprite centre, +x right (the nose), +y down (the car's right), 0.25 m lines.
 *
 *   node tools/vehgrid.mjs out.png veh_compact_body [veh_suv_body ...]
 */
import sharp from 'sharp';

const [out, ...ids] = process.argv.slice(2);
const PPM = 64, SCALE = 2;
const tiles = [];
for (const id of ids) {
  const src = `public/assets/sprites/${id}.png`;
  const meta = await sharp(src).metadata();
  const w = meta.width * SCALE, h = meta.height * SCALE;
  const cx = w / 2, cy = h / 2, s = PPM * SCALE;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`;
  for (let m = -Math.ceil(w / 2 / s) * 4; m * s / 4 <= w / 2; m++) {
    const x = cx + (m * s) / 4;
    const major = m % 2 === 0;
    svg += `<line x1="${x}" y1="0" x2="${x}" y2="${h}" stroke="${m === 0 ? '#00ffff' : major ? '#ff0' : '#0a0'}" stroke-width="${major ? 1.4 : 0.7}" opacity="0.85"/>`;
    if (major) svg += `<text x="${x + 2}" y="12" font-size="11" fill="#ff0" font-family="monospace">${(m / 4).toFixed(1)}</text>`;
  }
  for (let m = -Math.ceil(h / 2 / s) * 4; m * s / 4 <= h / 2; m++) {
    const y = cy + (m * s) / 4;
    const major = m % 2 === 0;
    svg += `<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="${m === 0 ? '#00ffff' : major ? '#ff0' : '#0a0'}" stroke-width="${major ? 1.4 : 0.7}" opacity="0.85"/>`;
    if (major) svg += `<text x="2" y="${y - 2}" font-size="11" fill="#ff0" font-family="monospace">${(m / 4).toFixed(1)}</text>`;
  }
  svg += `<text x="${w - 4}" y="${h - 6}" font-size="14" fill="#fff" text-anchor="end" font-family="monospace">${id}</text></svg>`;
  const base = await sharp(src).resize(w, h).flatten({ background: '#202020' }).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
  tiles.push({ buf: base, w, h });
}
const W = Math.max(...tiles.map((t) => t.w)), H = tiles.reduce((a, t) => a + t.h + 8, 0);
let y = 0;
const comps = tiles.map((t) => { const c = { input: t.buf, left: 0, top: y }; y += t.h + 8; return c; });
await sharp({ create: { width: W, height: H, channels: 3, background: '#000' } }).composite(comps).png().toFile(out);
console.log(out, W, H);
