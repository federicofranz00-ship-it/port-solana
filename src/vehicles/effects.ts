import { Container, Graphics, Sprite } from 'pixi.js';
import { glowTexture } from './art';

/**
 * Pooled particles (smoke, fire, sparks, glass, dust, speed streaks) and skid marks. Particles live in the object
 * layer above cars; skid marks are drawn on the ground into a few rolling Graphics chunks.
 */
export type ParticleKind = 'smoke' | 'blacksmoke' | 'tiresmoke' | 'fire' | 'spark' | 'glass' | 'dust' | 'flash' | 'debris' | 'streak';

interface P {
  s: Sprite;
  vx: number;
  vy: number;
  life: number;
  t: number;
  grow: number;
  size: number;
  kind: ParticleKind;
  alpha: number;
}

const MAX = 900;

export class Effects {
  readonly layer = new Container();
  readonly ground = new Container();
  private pool: Sprite[] = [];
  private live: P[] = [];
  private skid?: Graphics;
  private skidCount = 0;
  private skids: Graphics[] = [];

  constructor() {
    this.layer.zIndex = 28;
    this.ground.zIndex = 3;
  }

  emit(kind: ParticleKind, x: number, y: number, vx = 0, vy = 0, n = 1): void {
    for (let i = 0; i < n; i++) {
      if (this.live.length >= MAX) return;
      const s = this.pool.pop() ?? new Sprite(glowTexture());
      s.anchor.set(0.5);
      s.visible = true;
      this.layer.addChild(s);
      const r = Math.random;
      let life = 1, size = 0.5, grow = 1, tint = 0xffffff, alpha = 1, blend: 'normal' | 'add' = 'normal';
      let jx = (r() - 0.5) * 0.6, jy = (r() - 0.5) * 0.6;
      switch (kind) {
        case 'smoke':
          life = 1.6 + r();
          size = 0.6;
          grow = 1.6;
          tint = 0x9a9a9a;
          alpha = 0.45;
          break;
        case 'blacksmoke':
          life = 2.2 + r();
          size = 0.8;
          grow = 2.4;
          tint = 0x1c1c1e;
          alpha = 0.7;
          break;
        case 'tiresmoke':
          life = 1.1 + r() * 0.6;
          size = 0.7;
          grow = 2.2;
          tint = 0xe8e6e0;
          alpha = 0.35;
          break;
        case 'dust':
          life = 0.9 + r() * 0.5;
          size = 0.6;
          grow = 1.6;
          tint = 0xb59a6e;
          alpha = 0.35;
          break;
        case 'fire':
          life = 0.45 + r() * 0.35;
          size = 0.7 + r() * 0.5;
          grow = -0.6;
          tint = r() < 0.5 ? 0xff8a1e : 0xffc23a;
          alpha = 0.95;
          blend = 'add';
          break;
        case 'spark':
          life = 0.25 + r() * 0.25;
          size = 0.12;
          grow = -0.1;
          tint = 0xffd27a;
          blend = 'add';
          jx *= 12;
          jy *= 12;
          break;
        case 'glass':
          life = 0.5 + r() * 0.4;
          size = 0.1;
          grow = 0;
          tint = 0xcfe8ff;
          jx *= 6;
          jy *= 6;
          break;
        case 'debris':
          life = 0.8 + r() * 0.6;
          size = 0.18;
          grow = 0;
          tint = 0x2a2a2a;
          jx *= 18;
          jy *= 18;
          break;
        case 'streak':
          // a faint line fixed in the world, lined up with (vx, vy): the car rushes past it
          life = 0.45;
          size = 0;
          tint = 0xffffff;
          alpha = 0.22;
          jx = jy = 0;
          break;
        case 'flash':
          life = 0.35;
          size = 9;
          grow = 6;
          tint = 0xffe2a0;
          blend = 'add';
          jx = jy = 0;
          break;
      }
      s.tint = tint;
      s.blendMode = blend;
      s.position.set(x, y);
      s.alpha = alpha;
      if (kind === 'streak') {
        s.rotation = Math.atan2(vy, vx);
        s.width = 2.5 + r() * 3;
        s.height = 0.07;
        s.rotation = Math.atan2(vy, vx);
        this.live.push({ s, vx: 0, vy: 0, life, t: 0, grow: 0, size: 0, kind, alpha });
        continue;
      }
      s.rotation = 0;
      s.width = s.height = size;
      this.live.push({ s, vx: vx + jx, vy: vy + jy, life, t: 0, grow, size, kind, alpha });
    }
  }

  update(dt: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.t += dt;
      if (p.t >= p.life) {
        p.s.visible = false;
        this.layer.removeChild(p.s);
        this.pool.push(p.s);
        this.live[i] = this.live[this.live.length - 1];
        this.live.pop();
        continue;
      }
      const k = p.t / p.life;
      const drag = p.kind === 'spark' || p.kind === 'glass' || p.kind === 'debris' ? 4 : 1.5;
      p.vx *= Math.exp(-drag * dt);
      p.vy *= Math.exp(-drag * dt);
      p.s.x += p.vx * dt;
      p.s.y += p.vy * dt;
      if (p.kind === 'streak') {
        p.s.alpha = p.alpha * Math.sin(Math.PI * k);
        continue;
      }
      const size = Math.max(0.02, p.size * (1 + p.grow * k));
      p.s.width = p.s.height = size;
      p.s.alpha = p.alpha * (1 - k) * (p.kind === 'flash' ? 1 : Math.min(1, k * 8 + 0.3));
    }
  }

  /** A short dark stroke under a sliding tyre. */
  skidMark(x0: number, y0: number, x1: number, y1: number, w: number, alpha: number): void {
    if (!this.skid || this.skidCount > 400) {
      this.skid = new Graphics();
      this.skidCount = 0;
      this.ground.addChild(this.skid);
      this.skids.push(this.skid);
      if (this.skids.length > 24) this.skids.shift()!.destroy();
    }
    this.skid.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: w, color: 0x111111, alpha, cap: 'round' });
    this.skidCount++;
  }

  get count(): number {
    return this.live.length;
  }
}
