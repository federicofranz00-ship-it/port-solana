/**
 * Fixed-timestep game loop with render interpolation.
 * Physics and gameplay run at a fixed rate; rendering runs every animation frame
 * and receives `alpha` (0..1) to interpolate between the last two fixed states.
 */
export interface LoopCallbacks {
  /** Called 0..n times per frame with a constant dt (seconds). */
  fixedUpdate(dt: number): void;
  /** Called once per frame. `dt` is real frame time, `alpha` the interpolation factor. */
  update(dt: number, alpha: number): void;
}

export class GameLoop {
  readonly fixedDt: number;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private running = false;
  /** Smoothed frames per second, for the debug overlay. */
  fps = 0;
  /** Fixed steps executed during the last frame. */
  stepsLastFrame = 0;
  timeScale = 1;

  constructor(private cb: LoopCallbacks, hz = 60, private maxSteps = 5) {
    this.fixedDt = 1 / hz;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    // Clamp to avoid the "spiral of death" after a tab switch or breakpoint.
    const frameDt = Math.min((now - this.last) / 1000, 0.25);
    this.last = now;
    if (frameDt > 0) this.fps = this.fps * 0.9 + (1 / frameDt) * 0.1;

    this.acc += frameDt * this.timeScale;
    let steps = 0;
    while (this.acc >= this.fixedDt && steps < this.maxSteps) {
      this.cb.fixedUpdate(this.fixedDt);
      this.acc -= this.fixedDt;
      steps++;
    }
    if (steps === this.maxSteps) this.acc = 0; // drop backlog rather than slow down forever
    this.stepsLastFrame = steps;

    this.cb.update(frameDt, this.acc / this.fixedDt);
    this.raf = requestAnimationFrame(this.tick);
  };
}
