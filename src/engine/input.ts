/**
 * Unified input: keyboard, mouse and gamepad mapped to named actions.
 * Continuous values (axes, held buttons) can be read anywhere.
 * Edge values (`pressed`) are valid for one rendered frame; read them in frame updates.
 */
export type Action =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'sprint'
  | 'walk'
  | 'interact'
  | 'interact2'
  | 'focus'
  | 'crouch'
  | 'handsUp'
  | 'attack'
  | 'aim'
  | 'debug'
  | 'spawnCar'
  | 'map'
  | 'lanes'
  | 'zoomIn'
  | 'zoomOut'
  | 'pause'
  | 'inventory'
  | 'handbrake'
  | 'horn'
  | 'lights'
  | 'indLeft'
  | 'indRight'
  | 'hazard'
  | 'siren'
  | 'reload'
  | 'wheel'
  | 'giveWeapons'
  | 'wantedUp'
  | 'wantedDown';

interface Binding {
  keys?: string[];
  mouse?: number[];
  pad?: number[];
}

// Standard gamepad mapping: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start, 10 LS, 11 RS, 12-15 dpad
const DEFAULT_BINDINGS: Record<Action, Binding> = {
  up: { keys: ['KeyW', 'ArrowUp'], pad: [12] },
  down: { keys: ['KeyS', 'ArrowDown'], pad: [13] },
  left: { keys: ['KeyA', 'ArrowLeft'], pad: [14] },
  right: { keys: ['KeyD', 'ArrowRight'], pad: [15] },
  sprint: { keys: ['ShiftLeft', 'ShiftRight'], pad: [0] },
  walk: { keys: ['AltLeft'], pad: [10] },
  interact: { keys: ['KeyE'], pad: [3] },
  interact2: { keys: ['KeyQ'], pad: [2] },
  focus: { keys: ['KeyT'] },
  crouch: { keys: ['KeyC', 'ControlLeft'], pad: [11] },
  handsUp: { keys: ['KeyX'], pad: [1] },
  attack: { mouse: [0], pad: [7] },
  aim: { mouse: [2], pad: [6] },
  debug: { keys: ['F3'], pad: [8] },
  lanes: { keys: ['F4'] },
  spawnCar: { keys: ['F6'] },
  map: { keys: ['KeyM'] },
  zoomIn: { keys: ['Equal', 'NumpadAdd'] },
  zoomOut: { keys: ['Minus', 'NumpadSubtract'] },
  pause: { keys: ['Escape', 'KeyP'], pad: [9] },
  inventory: { keys: ['Tab', 'KeyI'], pad: [8] },
  // driving
  handbrake: { keys: ['Space'], pad: [0] },
  horn: { keys: ['KeyH'], pad: [10] },
  lights: { keys: ['KeyL'], pad: [5] },
  indLeft: { keys: ['KeyZ'] },
  indRight: { keys: ['KeyC'] },
  hazard: { keys: ['KeyX'] },
  siren: { keys: ['KeyG'], pad: [4] },
  // combat
  reload: { keys: ['KeyR'], pad: [5] },
  wheel: { keys: ['KeyF'], pad: [4] },
  giveWeapons: { keys: ['F7'] },
  wantedUp: { keys: ['F8'] },
  wantedDown: { keys: ['F9'] },
};

const BLOCK_DEFAULT = new Set([
  'F3',
  'F4',
  'F6',
  'F7',
  'F8',
  'F9',
  'Tab',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'AltLeft',
]);

const DEADZONE = 0.18;

export type Device = 'kbm' | 'pad';

export class Input {
  private keys = new Set<string>();
  private keysPressed = new Set<string>();
  private mouseButtons = new Set<number>();
  private mousePressed = new Set<number>();
  private padButtons: boolean[] = [];
  private padPrev: boolean[] = [];
  private padAxes: number[] = [0, 0, 0, 0];
  private padValues: number[] = [];
  private wheel = 0;

  bindings = DEFAULT_BINDINGS;
  /** Mouse position in CSS pixels relative to the canvas. */
  mouseX = 0;
  /** The pointer in window coordinates (for overlays centred on the window). */
  clientX = 0;
  clientY = 0;
  mouseY = 0;
  lastDevice: Device = 'kbm';
  padConnected = false;

  constructor(private target: HTMLElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    target.addEventListener('mousemove', this.onMouseMove);
    target.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    target.addEventListener('wheel', this.onWheel, { passive: false });
    target.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ---- events ---------------------------------------------------------------
  private onKeyDown = (e: KeyboardEvent): void => {
    if (BLOCK_DEFAULT.has(e.code)) e.preventDefault();
    if (!e.repeat) this.keysPressed.add(e.code);
    this.keys.add(e.code);
    this.lastDevice = 'kbm';
  };
  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };
  private onBlur = (): void => {
    this.keys.clear();
    this.mouseButtons.clear();
  };
  private onMouseMove = (e: MouseEvent): void => {
    const r = this.target.getBoundingClientRect();
    this.mouseX = e.clientX - r.left;
    this.mouseY = e.clientY - r.top;
    this.clientX = e.clientX;
    this.clientY = e.clientY;
    this.lastDevice = 'kbm';
  };
  private onMouseDown = (e: MouseEvent): void => {
    this.mouseButtons.add(e.button);
    this.mousePressed.add(e.button);
    this.lastDevice = 'kbm';
  };
  private onMouseUp = (e: MouseEvent): void => {
    this.mouseButtons.delete(e.button);
  };
  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.wheel += Math.sign(e.deltaY);
  };

  // ---- per-frame ------------------------------------------------------------
  /** Poll gamepads. Call once at the start of every rendered frame. */
  poll(): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = Array.from(pads).find((p) => p && p.connected) ?? null;
    this.padConnected = !!pad;
    this.padPrev = this.padButtons;
    if (!pad) {
      this.padButtons = [];
      this.padAxes = [0, 0, 0, 0];
      this.padValues = [];
      return;
    }
    this.padButtons = pad.buttons.map((b) => b.pressed || b.value > 0.5);
    this.padAxes = [0, 1, 2, 3].map((i) => pad.axes[i] ?? 0);
    this.padValues = pad.buttons.map((b) => b.value);
    const active =
      this.padButtons.some(Boolean) || this.padAxes.some((a) => Math.abs(a) > DEADZONE);
    if (active) this.lastDevice = 'pad';
  }

  /** Clear edge state. Call once at the end of every rendered frame. */
  endFrame(): void {
    this.keysPressed.clear();
    this.mousePressed.clear();
    this.wheel = 0;
  }

  // ---- queries --------------------------------------------------------------
  /** A raw key went down this frame (e.g. 'Digit1'). */
  keyPressed(code: string): boolean {
    return this.keysPressed.has(code);
  }

  /** Right-stick vector (unfiltered). */
  stick(): { x: number; y: number } {
    return { x: this.padAxes[2], y: this.padAxes[3] };
  }

  held(a: Action): boolean {
    const b = this.bindings[a];
    return (
      (b.keys?.some((k) => this.keys.has(k)) ?? false) ||
      (b.mouse?.some((m) => this.mouseButtons.has(m)) ?? false) ||
      (b.pad?.some((p) => this.padButtons[p]) ?? false)
    );
  }

  pressed(a: Action): boolean {
    const b = this.bindings[a];
    return (
      (b.keys?.some((k) => this.keysPressed.has(k)) ?? false) ||
      (b.mouse?.some((m) => this.mousePressed.has(m)) ?? false) ||
      (b.pad?.some((p) => this.padButtons[p] && !this.padPrev[p]) ?? false)
    );
  }

  /** Analog value of a gamepad button (triggers 6 and 7), 0..1. */
  padValue(i: number): number {
    return this.padValues[i] ?? 0;
  }

  /** Movement vector, length 0..1. Screen space: +x right, +y down. */
  moveAxis(): { x: number; y: number } {
    let x = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0);
    let y = (this.held('down') ? 1 : 0) - (this.held('up') ? 1 : 0);
    const sx = this.padAxes[0];
    const sy = this.padAxes[1];
    if (Math.hypot(sx, sy) > DEADZONE) {
      x = sx;
      y = sy;
    }
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  /** Right-stick aim direction, or null when the stick is centred. */
  padAim(): { x: number; y: number } | null {
    const x = this.padAxes[2];
    const y = this.padAxes[3];
    return Math.hypot(x, y) > 0.35 ? { x, y } : null;
  }

  /** Mouse wheel steps since last frame (positive = scroll down / zoom out). */
  wheelDelta(): number {
    return this.wheel;
  }
}
