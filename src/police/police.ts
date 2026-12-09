import type { Game } from '../game/Game';

/** Police and the wanted level (Step 10). */
export class Police {
  constructor(readonly game: Game) {}
  /** Forget the wanted level and send every unit home. */
  clear(): void {}
  fixed(_dt: number): void {}
  update(_dt: number): void {}
}
