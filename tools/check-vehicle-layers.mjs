/**
 * Checks that every vehicle layer (interior, engine, trunk) stays inside its body sprite.
 * More than a few percent outside means a Flow edit reframed the car.
 *
 *   node tools/check-vehicle-layers.mjs
 */
import sharp from 'sharp';
import fs from 'node:fs';
const dir = 'public/assets/sprites/';
for (const f of fs.readdirSync('public/vehicles')) {
  if (f === 'index.json') continue;
  const j = JSON.parse(fs.readFileSync('public/vehicles/' + f, 'utf8'));
  for (const layer of ['interior', 'engine', 'trunk']) {
    const id = j.art?.[layer];
    if (!id) continue;
    const body = await sharp(dir + j.art.body + '.png').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const lay = await sharp(dir + id + '.png').ensureAlpha().resize(body.info.width, body.info.height, { fit: 'fill' }).raw().toBuffer();
    let out = 0, tot = 0;
    for (let i = 3; i < lay.length; i += 4) if (lay[i] > 128) { tot++; if (body.data[i] < 40) out++; }
    console.log(f.padEnd(16), layer.padEnd(8), (100 * out / tot).toFixed(1) + '% outside the body');
  }
}
