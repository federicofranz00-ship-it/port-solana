/**
 * Synthesised sound (no audio files yet): engine note following the rpm, horn, siren, tyre
 * screech, crashes, glass and explosions. Positional sounds fall off with distance from the
 * listener. The context starts on the first key or click (browser autoplay rules).
 */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private engine?: { o1: OscillatorNode; o2: OscillatorNode; f: BiquadFilterNode; g: GainNode };
  private horn?: { o1: OscillatorNode; o2: OscillatorNode; g: GainNode };
  private siren?: { o: OscillatorNode; g: GainNode };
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
  }

  get ready(): boolean {
    return !!this.ctx;
  }

  private gainAt(x: number, y: number, range = 60): number {
    const d = Math.hypot(x - this.listener.x, y - this.listener.y);
    return Math.max(0, 1 - d / range) ** 2;
  }

  /** Player car engine. rpm 0 stops it. */
  setEngine(rpm: number, load: number, cylinders = 6): void {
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

  setSiren(on: boolean, t: number, x = this.listener.x, y = this.listener.y): void {
    const c = this.ctx;
    if (!c) return;
    if (on && !this.siren) {
      const o = c.createOscillator();
      o.type = 'triangle';
      const g = c.createGain();
      g.gain.value = 0;
      o.connect(g);
      g.connect(this.master);
      o.start();
      this.siren = { o, g };
    }
    if (!this.siren) return;
    const wail = 950 + 380 * Math.sin(t * 2.2);
    this.siren.o.frequency.setTargetAtTime(wail, c.currentTime, 0.02);
    this.siren.g.gain.setTargetAtTime(on ? 0.1 * this.gainAt(x, y, 250) : 0, c.currentTime, 0.05);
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
