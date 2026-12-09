/**
 * Converts the CC0 source recordings in assets/raw/audio (see public/audio/CREDITS.md) into the
 * small files the game loads: mono, 22.05 kHz, 16-bit WAV, loudness-matched.
 *
 *   node tools/convert-audio.mjs <source dir>
 *
 * The engine loops come from "Some sounds" (Ziph, OpenGameArt, CC0): 13 seamless loops whose
 * firing frequency climbs in about semitone steps. Their measured fundamentals go in
 * public/audio/engine.json for the rev-matched crossfade in src/engine/audio.ts.
 */
import fs from 'node:fs';
import path from 'node:path';

const src = process.argv[2];
if (!src) throw new Error('usage: node tools/convert-audio.mjs <source dir>');
const out = 'public/audio';

function read(f) {
  const b = fs.readFileSync(f);
  let o = 12, fmt, doff, dn;
  while (o < b.length) {
    const id = b.toString('ascii', o, o + 4), n = b.readUInt32LE(o + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(o + 10), sr: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) };
    if (id === 'data') (doff = o + 8), (dn = n);
    o += 8 + n + (n & 1);
  }
  if (fmt.bits !== 16) throw new Error(f + ': 16-bit only');
  const N = (dn / (2 * fmt.ch)) | 0;
  const x = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (let c = 0; c < fmt.ch; c++) s += b.readInt16LE(doff + (i * fmt.ch + c) * 2);
    x[i] = s / fmt.ch / 32768;
  }
  return { x, sr: fmt.sr };
}

/** Halve the sample rate (44.1k -> 22.05k) with a small low-pass; wraps around so loops stay seamless. */
function half(x, loop) {
  const n = x.length >> 1, y = new Float32Array(n);
  const at = (i) => (loop ? x[(i + x.length) % x.length] : x[Math.max(0, Math.min(x.length - 1, i))]);
  const k = [0.05, 0.25, 0.4, 0.25, 0.05];
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let t = -2; t <= 2; t++) s += at(2 * j + t) * k[t + 2];
    y[j] = s;
  }
  return y;
}

function write(f, x, sr, rmsGoal) {
  let r = 0;
  for (const v of x) r += v * v;
  r = Math.sqrt(r / x.length);
  let g = rmsGoal ? rmsGoal / r : 1;
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v * g));
  if (peak > 0.97) g *= 0.97 / peak;
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i] * g)) * 32767), 44 + i * 2);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, b);
}

// fundamentals measured from the spectra (Hz): each loop's firing frequency
const LADDER = [33, 37, 41, 46, 52, 59, 65, 73, 82, 92, 104, 116, 131];
LADDER.forEach((hz, i) => {
  const n = String(i + 1).padStart(2, '0');
  const { x, sr } = read(path.join(src, `motorseamless${n}.wav`));
  write(`${out}/engine/e${n}.wav`, sr > 30000 ? half(x, true) : x, sr > 30000 ? sr / 2 : sr, 0.16);
});
fs.writeFileSync(`${out}/engine.json`, JSON.stringify({ loops: LADDER.map((hz, i) => ({ file: `engine/e${String(i + 1).padStart(2, '0')}.wav`, hz })) }, null, 2) + '\n');
for (const [from, to, rms] of [['handbrake.wav', 'handbrake.wav', 0.12], ['gear03.wav', 'shift.wav', 0.08], ['generic_car_startengine.wav', 'start.wav', 0.1]]) {
  const f = fs.existsSync(path.join(src, from)) ? path.join(src, from) : path.join(src, '..', from);
  const { x, sr } = read(f);
  write(`${out}/${to}`, sr > 30000 ? half(x, false) : x, sr > 30000 ? sr / 2 : sr, rms);
}
console.log('done');
