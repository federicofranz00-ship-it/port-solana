import type { Input } from '../engine/input';
import { uiStore, type Prompt } from '../ui/store';

/**
 * Context interactions. Systems `offer()` what the player could do this frame (with where it is);
 * the nearest offer per button becomes the on-screen prompt, and pressing (or holding, for timed
 * actions such as lockpicking) the button runs it.
 */
export interface Offer {
  /** Stable id, so a hold in progress survives re-offering each frame. */
  id: string;
  label: string;
  button: 'interact' | 'interact2' | 'focus';
  /** Distance from the player, for choosing among offers. */
  dist: number;
  /** Seconds the button must be held; 0 = press. */
  hold?: number;
  run: () => void;
}

const KEY_LABEL = { interact: 'E', interact2: 'Q', focus: 'T' } as const;

export class Interactions {
  private offers: Offer[] = [];
  private holdId = '';
  private holdT = 0;
  private lastPrompt = '';

  private toastN = 0;

  /** A short message at the bottom of the screen ("The pick snapped"). */
  toast(text: string): void {
    uiStore.set({ toast: { text, id: ++this.toastN } });
  }

  offer(o: Offer): void {
    this.offers.push(o);
  }

  /** Resolves this frame's offers against the input, then clears them. */
  update(input: Input, dt: number, enabled = true): void {
    const best = new Map<Offer['button'], Offer>();
    if (enabled)
      for (const o of this.offers) {
        const cur = best.get(o.button);
        if (!cur || o.dist < cur.dist) best.set(o.button, o);
      }
    this.offers = [];

    let holding = false;
    for (const o of best.values()) {
      if (o.hold) {
        if (input.held(o.button)) {
          holding = true;
          if (this.holdId !== o.id) (this.holdId = o.id), (this.holdT = 0);
          this.holdT += dt;
          if (this.holdT >= o.hold) {
            o.run();
            this.holdId = '';
            this.holdT = 0;
          }
        }
      } else if (input.pressed(o.button)) o.run();
    }
    if (!holding) (this.holdId = ''), (this.holdT = 0);

    const prompts: Prompt[] = [...best.values()]
      .sort((a, b) => (a.button < b.button ? -1 : 1))
      .map((o) => ({
        key: KEY_LABEL[o.button],
        text: o.label,
        hold: !!o.hold,
        progress: o.hold && this.holdId === o.id ? Math.min(1, this.holdT / o.hold) : 0,
      }));
    const sig = JSON.stringify(prompts.map((p) => [p.key, p.text, Math.round(p.progress * 40)]));
    if (sig !== this.lastPrompt) {
      this.lastPrompt = sig;
      uiStore.set({ prompts });
    }
  }
}
