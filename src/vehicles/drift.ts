import type { VehicleSim } from './sim';
import { uiStore } from '../ui/store';
import { rumble } from '../crime/minigames';

/**
 * Drift score for the player's car: points for speed × sideslip while sliding, a multiplier for
 * chaining drifts (each new one within 2 s of the last adds one, up to ×5), banked 2 s after the
 * last slide ends, lost on a crash. The best run is kept in localStorage.
 */

const CHAIN_S = 2;
const MIN_S = 0.5;
const BEST_KEY = 'pa.bestDrift';

export interface DriftHud {
  score: number;
  mult: number;
  /** live: scoring; banked: just added (shown for a moment); lost: crashed. */
  state: 'live' | 'banked' | 'lost';
  best: number;
  /** Current sideslip 0..1 of the drift range, for the meter. */
  angle: number;
  newBest?: boolean;
}

export class DriftScore {
  private score = 0;
  private mult = 1;
  private t = 0;
  /** Seconds since the car last slid (the chain runs out at CHAIN_S). */
  private gap = 99;
  private slideT = 0;
  private showT = 0;
  private state: DriftHud['state'] = 'live';
  private best = Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
  private buzzT = 0;
  /** After a crash nothing scores for a moment. */
  private cool = 0;

  update(dt: number, sim: VehicleSim, speed: number): void {
    this.t += dt;
    if (this.cool > 0) this.cool -= dt;
    const sliding = sim.drifting && speed > 8 && this.cool <= 0;
    if (sliding) {
      if (this.gap > CHAIN_S && this.score === 0) this.mult = 1;
      else if (this.gap > 0.25 && this.slideT === 0 && this.score > 0) this.mult = Math.min(5, this.mult + 1);
      this.slideT += dt;
      this.gap = 0;
      if (this.slideT > MIN_S) this.score += dt * speed * Math.min(1.2, Math.abs(sim.slip)) * 10 * this.mult;
      this.state = 'live';
      // a light buzz on a pad, stronger with the angle
      this.buzzT -= dt;
      if (this.buzzT <= 0) {
        this.buzzT = 0.12;
        rumble(0, Math.min(0.5, Math.abs(sim.slip) * 0.6), 140);
      }
    } else {
      if (this.slideT > 0 && this.slideT < MIN_S && this.score === 0) this.mult = 1;
      this.slideT = 0;
      this.gap += dt;
      if (this.score > 0 && this.gap > CHAIN_S) this.bank();
    }
    if (this.showT > 0) this.showT -= dt;
    this.publish(sim);
  }

  /** The car hit something hard: the run is lost. */
  crash(): void {
    this.cool = 1;
    this.slideT = 0;
    if (this.score <= 0) return;
    this.score = 0;
    this.mult = 1;
    this.state = 'lost';
    this.showT = 1.5;
  }

  /** Out of the car (or a new car): bank whatever is running. */
  reset(): void {
    if (this.score > 0) this.bank();
    this.slideT = 0;
    this.gap = 99;
    this.publish(null);
  }

  private bank(): void {
    const s = Math.round(this.score);
    this.score = 0;
    this.mult = 1;
    if (s < 50) return; // a twitch, not a drift
    this.state = 'banked';
    this.showT = 2;
    this.newBest = false;
    this.last = s;
    if (s > this.best) {
      this.newBest = true;
      this.best = s;
      localStorage.setItem(BEST_KEY, String(s));
    }
  }

  private last = 0;
  private newBest = false;
  private key = '';

  private publish(sim: VehicleSim | null): void {
    let hud: DriftHud | null = null;
    if (this.score > 0) hud = { score: Math.round(this.score), mult: this.mult, state: 'live', best: this.best, angle: sim ? Math.min(1, Math.abs(sim.slip) / 0.9) : 0 };
    else if (this.showT > 0) hud = { score: this.state === 'banked' ? this.last : 0, mult: 1, state: this.state, best: this.best, angle: 0, newBest: this.newBest };
    const key = hud ? `${hud.state}|${hud.score}|${hud.mult}|${Math.round(hud.angle * 20)}` : '';
    if (key === this.key) return;
    this.key = key;
    uiStore.set({ drift: hud });
  }
}
