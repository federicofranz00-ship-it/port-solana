/**
 * Game sound. Engines are recorded loops (CC0, see public/audio/CREDITS.md) crossfaded and
 * pitched to follow the rpm; the player's car plus the three nearest running cars are heard.
 * Start-up, gear shifts and the handbrake are recordings too. Horn, siren, tyre screech, crashes,
 * glass and explosions are synthesised. Positional sounds fall off with distance from the
 * listener. The context starts on the first key or click (browser autoplay rules).
 */

/** One engine's sound: the two loops either side of its firing frequency, crossfaded and pitched. */
class EngineVoice {
  readonly out: GainNode;
  private filt: BiquadFilterNode;
  private slots = new Map<number, { src: AudioBufferSourceNode; g: GainNode; idle: number }>();
  /** Who this voice is following (traffic pool). */
  owner: number | null = null;

  constructor(
    private c: AudioContext,
    private bank: { buf: AudioBuffer; hz: number }[],
    dest: AudioNode,
  ) {
    this.filt = c.createBiquadFilter();
    this.filt.type = 'lowpass';
    this.filt.Q.value = 0.8;
    this.out = c.createGain();
    this.out.gain.value = 0;
    this.filt.connect(this.out);
    this.out.connect(dest);
  }

  /** hz: firing frequency; load 0..1 (throttle); vol: output level. */
  set(hz: number, load: number, vol: number, dt: number): void {
    const c = this.c, t = c.currentTime, B = this.bank;
    let i = 0;
    while (i < B.length - 2 && hz >= B[i + 1].hz) i++;
    const w = Math.max(0, Math.min(1, Math.log(hz / B[i].hz) / Math.log(B[i + 1].hz / B[i].hz)));
    const want = new Map<number, number>([
      [i, Math.cos((w * Math.PI) / 2)],
      [i + 1, Math.sin((w * Math.PI) / 2)],
    ]);
    for (const [k, gk] of want) {
      let sl = this.slots.get(k);
      if (!sl && gk > 0.02) {
        const src = c.createBufferSource();
        src.buffer = B[k].buf;
        src.loop = true;
        const g = c.createGain();
        g.gain.value = 0;
        src.connect(g);
        g.connect(this.filt);
        // start each loop at a random point so the layers don't phase
        src.start(t, Math.random() * B[k].buf.duration);
        sl = { src, g, idle: 0 };
        this.slots.set(k, sl);
      }
      if (!sl) continue;
      sl.idle = 0;
      sl.src.playbackRate.setTargetAtTime(Math.min(3.5, hz / B[k].hz), t, 0.03);
      sl.g.gain.setTargetAtTime(gk, t, 0.04);
    }
    for (const [k, sl] of this.slots) {
      if (want.has(k)) continue;
      sl.g.gain.setTargetAtTime(0, t, 0.05);
      sl.idle += dt;
      if (sl.idle > 0.6) {
        sl.src.stop();
        sl.src.disconnect();
        sl.g.disconnect();
        this.slots.delete(k);
      }
    }
    // on the throttle the note opens up; lifting off muffles it
    this.filt.frequency.setTargetAtTime(600 + load * 2600 + hz * 6, t, 0.06);
    this.out.gain.setTargetAtTime(vol, t, 0.06);
  }

  silence(dt: number): void {
    this.out.gain.setTargetAtTime(0, this.c.currentTime, 0.12);
    for (const sl of this.slots.values()) sl.idle += dt;
    if ([...this.slots.values()].every((sl) => sl.idle > 1.5)) {
      for (const sl of this.slots.values()) sl.src.stop(), sl.src.disconnect(), sl.g.disconnect();
      this.slots.clear();
    }
  }
}

export interface EngineSound {
  rpm: number;
  idleRpm: number;
  /** Throttle 0..1. */
  load: number;
  /** Firing frequency at idle (Hz): low and slow for a V8 or a truck, higher for small engines. */
  tone: number;
}

/** Firing frequency for an rpm: compressed so the whole rev range stays in a musical span. */
const engineHz = (e: EngineSound) => e.tone * Math.pow(Math.max(0.6, e.rpm / e.idleRpm), 0.8);

export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private engine?: { o1: OscillatorNode; o2: OscillatorNode; f: BiquadFilterNode; g: GainNode };
  private bank: { buf: AudioBuffer; hz: number }[] | null = null;
  private clips = new Map<string, AudioBuffer>();
  private playerVoice?: EngineVoice;
  private trafficVoices: EngineVoice[] = [];
  private playerOn = false;
  private lastT = 0;
  private horn?: { o1: OscillatorNode; o2: OscillatorNode; g: GainNode };
  private sirens: { o: OscillatorNode; g: GainNode }[] = [];
  private rotor?: { o: OscillatorNode; lfo: OscillatorNode; g: GainNode };
  private screech?: { src: AudioBufferSourceNode; f: BiquadFilterNode; g: GainNode };
  listener = { x: 0, y: 0 };
  volume = 0.5;

  constructor() {
    const start = () => {
      this.init();
      window.removeEventListener('keydown', start);
      window.removeEventListener('mousedown', start);
    };
    window.addEventListener('keydown', start);
    window.addEventListener('mousedown', start);
  }

  private init(): void {
    if (this.ctx) return;
    try {
      this.ctx = new AudioContext();
    } catch {
      return;
    }
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    void this.load(c);
  }

  private async load(c: AudioContext): Promise<void> {
    const get = async (url: string) => c.decodeAudioData(await (await fetch(url)).arrayBuffer());
    try {
      const idx = (await (await fetch('audio/engine.json')).json()) as { loops: { file: string; hz: number }[] };
      const bank = await Promise.all(idx.loops.map(async (l) => ({ buf: await get(`audio/${l.file}`), hz: l.hz })));
      this.bank = bank;
      this.playerVoice = new EngineVoice(c, bank, this.master);
      for (let i = 0; i < 3; i++) this.trafficVoices.push(new EngineVoice(c, bank, this.master));
      // the synth stand-in hands over
      if (this.engine) this.engine.g.gain.setTargetAtTime(0, c.currentTime, 0.1);
    } catch (e) {
      console.warn('[audio] engine loops unavailable, using the synth', e);
    }
    for (const name of ['start', 'shift', 'handbrake']) {
      try {
        this.clips.set(name, await get(`audio/${name}.wav`));
      } catch {
        /* optional */
      }
    }
  }

  /** A recorded one-shot (start, shift, handbrake), optionally at a world position. */
  play(name: string, vol = 1, x = this.listener.x, y = this.listener.y, rate = 1): void {
    const c = this.ctx, buf = this.clips.get(name);
    if (!c || !buf) return;
    const v = vol * this.gainAt(x, y, 70);
    if (v < 0.01) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = v;
    src.connect(g);
    g.connect(this.master);
    src.start();
  }

  private dt(): number {
    const now = performance.now() / 1000;
    const d = Math.min(0.1, now - this.lastT);
    this.lastT = now;
    return d;
  }

  /** The player's engine; null when not driving or the engine is off. */
  setPlayerEngine(e: EngineSound | null): void {
    const c = this.ctx;
    if (!c) return;
    const on = !!e && e.rpm > 0;
    if (on && !this.playerOn) this.play('start', 0.9);
    this.playerOn = on;
    if (!this.bank || !this.playerVoice) {
      this.setEngine(on ? e!.rpm : 0, e?.load ?? 0, 6);
      return;
    }
    const dt = this.dt();
    if (!on) return this.playerVoice.silence(dt);
    const rf = Math.min(1, e!.rpm / (e!.idleRpm * 8));
    this.playerVoice.set(engineHz(e!), e!.load, 0.22 + 0.3 * e!.load + 0.2 * rf, dt);
  }

  /** Running cars near the listener (nearest first); the three closest are heard. */
  setTrafficEngines(cars: (EngineSound & { id: number; x: number; y: number })[]): void {
    if (!this.ctx || !this.bank) return;
    const dt = 1 / 60;
    const near = cars.slice(0, this.trafficVoices.length);
    const free = this.trafficVoices.filter((v) => !near.some((n) => n.id === v.owner));
    for (const car of near) {
      let v = this.trafficVoices.find((x) => x.owner === car.id);
      if (!v) {
        v = free.shift();
        if (!v) continue;
        v.owner = car.id;
      }
      const vol = this.gainAt(car.x, car.y, 55) * (0.07 + 0.16 * car.load);
      v.set(engineHz(car), car.load, vol, dt);
    }
    for (const v of this.trafficVoices) if (!near.some((n) => n.id === v.owner)) (v.owner = null), v.silence(dt);
  }

  get ready(): boolean {
    return !!this.ctx;
  }

  private gainAt(x: number, y: number, range = 60): number {
    const d = Math.hypot(x - this.listener.x, y - this.listener.y);
    return Math.max(0, 1 - d / range) ** 2;
  }

  /** Synth engine note (fallback while the loops load, or if they fail). rpm 0 stops it. */
  private setEngine(rpm: number, load: number, cylinders = 6): void {
    const c = this.ctx;
    if (!c) return;
    if (rpm <= 0) {
      if (this.engine) {
        this.engine.g.gain.setTargetAtTime(0, c.currentTime, 0.1);
      }
      return;
    }
    if (!this.engine) {
      const o1 = c.createOscillator(), o2 = c.createOscillator();
      o1.type = 'sawtooth';
      o2.type = 'square';
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      const g = c.createGain();
      g.gain.value = 0;
      o1.connect(f);
      o2.connect(f);
      f.connect(g);
      g.connect(this.master);
      o1.start();
      o2.start();
      this.engine = { o1, o2, f, g };
    }
    const fire = (rpm / 60) * (cylinders / 2);
    const t = c.currentTime;
    this.engine.o1.frequency.setTargetAtTime(fire, t, 0.03);
    this.engine.o2.frequency.setTargetAtTime(fire * 0.5, t, 0.03);
    this.engine.f.frequency.setTargetAtTime(300 + load * 1400 + rpm * 0.12, t, 0.05);
    this.engine.g.gain.setTargetAtTime(0.06 + load * 0.08, t, 0.05);
  }

  setHorn(on: boolean, x = this.listener.x, y = this.listener.y): void {
    const c = this.ctx;
    if (!c) return;
    if (on && !this.horn) {
      const o1 = c.createOscillator(), o2 = c.createOscillator();
      o1.type = o2.type = 'square';
      o1.frequency.value = 392;
      o2.frequency.value = 494;
      const g = c.createGain();
      g.gain.value = 0;
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 1800;
      o1.connect(f);
      o2.connect(f);
      f.connect(g);
      g.connect(this.master);
      o1.start();
      o2.start();
      this.horn = { o1, o2, g };
    }
    if (this.horn) this.horn.g.gain.setTargetAtTime(on ? 0.12 * this.gainAt(x, y, 120) : 0, c.currentTime, 0.02);
  }

  /**
   * Up to three sirens at once (the nearest ones). `t` is each car's own light-bar clock, so
   * they wail out of step; `yelp` switches to the fast pursuit tone.
   */
  setSirens(list: { x: number; y: number; t: number; yelp?: boolean }[]): void {
    const c = this.ctx;
    if (!c) return;
    for (let i = 0; i < 3; i++) {
      const s = list[i];
      if (s && !this.sirens[i]) {
        const o = c.createOscillator();
        o.type = 'triangle';
        const g = c.createGain();
        g.gain.value = 0;
        o.connect(g);
        g.connect(this.master);
        o.start();
        this.sirens[i] = { o, g };
      }
      const v = this.sirens[i];
      if (!v) continue;
      if (s) {
        const f = s.yelp ? 1000 + 420 * Math.abs(Math.sin(s.t * 9)) : 950 + 380 * Math.sin(s.t * 2.2);
        v.o.frequency.setTargetAtTime(f * (1 + i * 0.012), c.currentTime, 0.02);
      }
      v.g.gain.setTargetAtTime(s ? 0.09 * this.gainAt(s.x, s.y, 260) : 0, c.currentTime, 0.05);
    }
  }

  /** Helicopter rotor thump; null stops it. */
  setRotor(at: { x: number; y: number } | null): void {
    const c = this.ctx;
    if (!c) return;
    if (at && !this.rotor) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = 46;
      const lfo = c.createOscillator();
      lfo.frequency.value = 17;
      const depth = c.createGain();
      depth.gain.value = 0.5;
      const am = c.createGain();
      am.gain.value = 0.5;
      lfo.connect(depth);
      depth.connect(am.gain);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 260;
      const g = c.createGain();
      g.gain.value = 0;
      o.connect(lp);
      lp.connect(am);
      am.connect(g);
      g.connect(this.master);
      o.start();
      lfo.start();
      this.rotor = { o, lfo, g };
    }
    if (this.rotor) this.rotor.g.gain.setTargetAtTime(at ? 0.22 * this.gainAt(at.x, at.y, 320) : 0, c.currentTime, 0.1);
  }

  /** Tyre squeal, 0..1. */
  setScreech(k: number): void {
    const c = this.ctx;
    if (!c) return;
    if (!this.screech) {
      const src = c.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 2400;
      f.Q.value = 6;
      const g = c.createGain();
      g.gain.value = 0;
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      src.start();
      this.screech = { src, f, g };
    }
    this.screech.g.gain.setTargetAtTime(Math.min(1, k) * 0.35, c.currentTime, 0.04);
    this.screech.f.frequency.setTargetAtTime(2000 + k * 900, c.currentTime, 0.05);
  }

  /** A traffic car's horn: a short two-tone beep at a world position. */
  honk(x: number, y: number, dur = 0.35, pitch = 1): void {
    const c = this.ctx;
    if (!c) return;
    const vol = this.gainAt(x, y, 110);
    if (vol < 0.01) return;
    const t = c.currentTime;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.1 * vol, t + 0.02);
    g.gain.setValueAtTime(0.1 * vol, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.05);
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1700;
    f.connect(g);
    g.connect(this.master);
    for (const hz of [370 * pitch, 466 * pitch]) {
      const o = c.createOscillator();
      o.type = 'square';
      o.frequency.value = hz;
      o.connect(f);
      o.start(t);
      o.stop(t + dur + 0.1);
    }
  }

  /**
   * A gunshot: a sharp band-passed crack, a low thump and a short filtered tail (the street
   * answering back). `snd` comes from the weapon table. Heard up to ~400 m away, muffled with distance.
   */
  gunshot(snd: { f: number; body: number; len: number }, x: number, y: number, vol = 1): void {
    const c = this.ctx;
    if (!c) return;
    const d = Math.hypot(x - this.listener.x, y - this.listener.y);
    const g0 = vol * Math.max(0, 1 - d / 400) ** 1.6;
    if (g0 < 0.01) return;
    const t = c.currentTime;
    const far = Math.min(1, d / 150);
    const out = c.createGain();
    out.gain.value = g0;
    out.connect(this.master);
    // crack
    const n1 = c.createBufferSource();
    n1.buffer = this.noise;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = snd.f * (1 - far * 0.6) * (0.92 + Math.random() * 0.16);
    bp.Q.value = 0.7;
    const g1 = c.createGain();
    g1.gain.setValueAtTime(0.9 * (1 - far * 0.7), t);
    g1.gain.exponentialRampToValueAtTime(0.001, t + 0.09 + snd.len * 0.25);
    n1.connect(bp);
    bp.connect(g1);
    g1.connect(out);
    n1.start(t, Math.random() * 1.5);
    n1.stop(t + 0.4);
    // thump
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    const g2 = c.createGain();
    g2.gain.setValueAtTime(0.8 * snd.body, t);
    g2.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    o.connect(g2);
    g2.connect(out);
    o.start(t);
    o.stop(t + 0.2);
    // tail
    const n2 = c.createBufferSource();
    n2.buffer = this.noise;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400 - far * 900;
    const g3 = c.createGain();
    g3.gain.setValueAtTime(0.0001, t);
    g3.gain.linearRampToValueAtTime(0.22 * (0.5 + far), t + 0.03);
    g3.gain.exponentialRampToValueAtTime(0.001, t + snd.len + far * 0.5);
    n2.connect(lp);
    lp.connect(g3);
    g3.connect(out);
    n2.start(t, Math.random() * 1.5);
    n2.stop(t + snd.len + 0.6);
  }

  /** Small mechanical / movement sounds: reload, dry fire, a melee swish, a bullet hitting something. */
  tick(kind: 'reload' | 'empty' | 'swish' | 'impact' | 'flesh' | 'ricochet', x: number, y: number): void {
    const c = this.ctx;
    if (!c) return;
    const vol = this.gainAt(x, y, kind === 'ricochet' ? 90 : 40);
    if (vol < 0.01) return;
    const t = c.currentTime;
    const spec = {
      reload: { type: 'bandpass', f: 2600, dur: 0.05, v: 0.35, n: 2, gap: 0.22 },
      empty: { type: 'bandpass', f: 3200, dur: 0.03, v: 0.3, n: 1, gap: 0 },
      swish: { type: 'bandpass', f: 900, dur: 0.18, v: 0.22, n: 1, gap: 0 },
      impact: { type: 'bandpass', f: 1800, dur: 0.06, v: 0.25, n: 1, gap: 0 },
      flesh: { type: 'lowpass', f: 500, dur: 0.08, v: 0.4, n: 1, gap: 0 },
      ricochet: { type: 'bandpass', f: 3800, dur: 0.22, v: 0.12, n: 1, gap: 0 },
    }[kind];
    for (let i = 0; i < spec.n; i++) {
      const t0 = t + i * spec.gap;
      const src = c.createBufferSource();
      src.buffer = this.noise;
      const f = c.createBiquadFilter();
      f.type = spec.type as BiquadFilterType;
      f.frequency.setValueAtTime(spec.f, t0);
      if (kind === 'ricochet') f.frequency.exponentialRampToValueAtTime(1500, t0 + spec.dur);
      if (kind === 'swish') f.frequency.exponentialRampToValueAtTime(2200, t0 + spec.dur);
      f.Q.value = kind === 'ricochet' ? 8 : 1.5;
      const g = c.createGain();
      g.gain.setValueAtTime(spec.v * vol, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + spec.dur);
      src.connect(f);
      f.connect(g);
      g.connect(this.master);
      src.start(t0, Math.random());
      src.stop(t0 + spec.dur + 0.05);
    }
  }

  /** One-shot noise burst: crash, glass, explosion, door. */
  hit(kind: 'crash' | 'glass' | 'boom' | 'door' | 'thud', strength: number, x: number, y: number): void {
    const c = this.ctx;
    if (!c) return;
    const vol = this.gainAt(x, y, kind === 'boom' ? 300 : 80) * Math.min(1, strength);
    if (vol < 0.01) return;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    const g = c.createGain();
    const t = c.currentTime;
    const spec = {
      crash: { type: 'lowpass', f: 900, dur: 0.35, v: 0.5 },
      thud: { type: 'lowpass', f: 400, dur: 0.18, v: 0.4 },
      glass: { type: 'highpass', f: 3500, dur: 0.4, v: 0.35 },
      boom: { type: 'lowpass', f: 220, dur: 1.6, v: 1 },
      door: { type: 'bandpass', f: 600, dur: 0.12, v: 0.25 },
    }[kind];
    f.type = spec.type as BiquadFilterType;
    f.frequency.value = spec.f;
    g.gain.setValueAtTime(spec.v * vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + spec.dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t, Math.random());
    src.stop(t + spec.dur + 0.05);
  }
}
