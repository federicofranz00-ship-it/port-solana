import type { Input } from '../engine/input';
import { uiStore } from '../ui/store';

/**
 * Minigames: safe cracking, lockpicking, hotwiring, emptying a register and fitting an ATM
 * skimmer. Each one runs in the game loop (reads the input), the UI draws its `hud()`. While one
 * is open the player stands still and cannot shoot (`modal.open`). Esc stops it.
 */

/** A minigame or a shop screen is open: the player does not move or shoot. */
export const modal = { open: false };

let current: Minigame | null = null;

// --- sound and rumble --------------------------------------------------------------------------

let ac: AudioContext | null = null;
let noise: AudioBuffer | null = null;

function audio(): AudioContext | null {
  try {
    if (!ac) {
      ac = new AudioContext();
      noise = ac.createBuffer(1, ac.sampleRate * 0.25, ac.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state === 'suspended') void ac.resume();
    return ac;
  } catch {
    return null;
  }
}

/** A short filtered noise burst: dial ticks, the tumbler click, pins, sparks. */
export function click(vol: number, freq: number, len = 0.025): void {
  const c = audio();
  if (!c || !noise) return;
  const src = c.createBufferSource();
  src.buffer = noise;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = 6;
  const g = c.createGain();
  const t = c.currentTime;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  src.connect(f).connect(g).connect(c.destination);
  src.start(t, Math.random() * 0.2, len + 0.01);
}

/** A tone: the register drawer, success and failure. */
export function tone(freq: number, len: number, vol = 0.15, type: OscillatorType = 'triangle', slide = 1): void {
  const c = audio();
  if (!c) return;
  const o = c.createOscillator();
  o.type = type;
  const t = c.currentTime;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(freq * slide, t + len);
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + len);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + len + 0.02);
}

/** Gamepad rumble (where the browser supports it). */
export function rumble(strong: number, weak: number, ms: number): void {
  for (const p of navigator.getGamepads?.() ?? []) {
    const act = (p as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, o: object) => Promise<unknown> } }) | null)?.vibrationActuator;
    act?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
  }
}

// --- the minigames -------------------------------------------------------------------------------

export type MgHud =
  | { kind: 'safe'; title: string; hint: string; msg: string; dial: number; dir: number; set: number[]; n: number; ping: number }
  | { kind: 'lockpick'; title: string; hint: string; msg: string; angle: number; turn: number; stress: number; pin: number; pins: number; picks: number; shake: number }
  | { kind: 'hotwire'; title: string; hint: string; msg: string; left: string[]; right: string[]; links: [number, number][]; cur: number; side: 0 | 1; sel: number; time: number; total: number; spark: number }
  | { kind: 'register'; title: string; hint: string; msg: string; got: number; total: number; dye: boolean; dyed: boolean }
  | { kind: 'skimmer'; title: string; hint: string; msg: string; pos: number; zone: [number, number]; stage: number; stages: number; miss: number };

export abstract class Minigame {
  /** null while running; true = done, false = failed or stopped. */
  result: boolean | null = null;
  msg = '';
  protected msgT = 0;

  constructor(public onEnd: (ok: boolean) => void) {}

  abstract update(dt: number, input: Input): void;
  abstract hud(): MgHud;

  /** Esc. */
  stop(): void {
    if (this.result === null) this.result = false;
  }

  protected say(m: string, t = 2): void {
    this.msg = m;
    this.msgT = t;
  }

  protected tickMsg(dt: number): void {
    if (this.msgT > 0 && (this.msgT -= dt) <= 0) this.msg = '';
  }
}

/**
 * Safe cracking: three numbers on a 0–99 dial, turned right, left, right. The ticks grow louder
 * and higher as the dial nears the right number, which gives a deep thunk and a rumble (any speed);
 * E sets the number (one either side still counts). A wrong number only resets that number.
 */
export class SafeCrack extends Minigame {
  private combo: number[];
  private dirs = [1, -1, 1];
  private dial = 0;
  private step = 0;
  private holdT = 0;
  private lastDir = 0;
  private ping = 0;
  private set: number[] = [];

  constructor(onEnd: (ok: boolean) => void, private title = 'Crack the safe') {
    super(onEnd);
    const a = Math.floor(Math.random() * 100);
    let b = a, c = a;
    while (Math.abs(b - a) < 15) b = Math.floor(Math.random() * 100);
    while (Math.abs(c - b) < 15 || c === a) c = Math.floor(Math.random() * 100);
    this.combo = [a, b, c];
    this.dial = (a + 50) % 100;
  }

  update(dt: number, input: Input): void {
    this.tickMsg(dt);
    this.ping = Math.max(0, this.ping - dt * 3);
    const ax = input.moveAxis().x;
    if (Math.abs(ax) > 0.1) this.holdT += dt;
    else this.holdT = 0;
    // starts slow, speeds up the longer the key is held: sweep fast, then listen slowly
    const speed = ax * (3 + 32 * Math.min(1, this.holdT / 1.2) ** 2);
    const wheel = -input.wheelDelta();
    const move = speed * dt + wheel;
    if (move !== 0) this.turn(move, wheel !== 0 && speed === 0 ? 1 : Math.abs(speed));
    if (input.pressed('interact')) this.enter();
  }

  private turn(by: number, speed: number): void {
    const dir = Math.sign(by);
    const from = this.dial;
    const to = from + by;
    this.lastDir = dir;
    const target = this.combo[this.step];
    // every number passed ticks; the right one, turned the right way and slowly, clicks
    const lo = Math.min(from, to), hi = Math.max(from, to);
    const right = dir === this.dirs[this.step];
    for (let k = Math.ceil(lo); k <= Math.floor(hi); k++) {
      const n = ((k % 100) + 100) % 100;
      const off = Math.min(Math.abs(n - target), 100 - Math.abs(n - target));
      if (n === target && right) {
        // unmistakable: a low thunk under a sharp click
        tone(110, 0.16, speed < 20 ? 0.35 : 0.22, 'square', 0.7);
        click(0.7, 2300, 0.05);
        rumble(0.7, 0.35, 90);
        this.ping = 1;
      } else if (right && off <= 3) click(0.09 + (3 - off) * 0.07, 1500 + (3 - off) * 250, 0.03);
      else click(0.05, 1200);
    }
    this.dial = ((to % 100) + 100) % 100;
  }

  private enter(): void {
    const n = Math.round(this.dial) % 100;
    const t = this.combo[this.step];
    const off = Math.min(Math.abs(n - t), 100 - Math.abs(n - t));
    if (off <= 1 && this.lastDir === this.dirs[this.step]) {
      this.set.push(t);
      this.step++;
      click(0.6, 500, 0.08);
      rumble(0.9, 0.5, 120);
      if (this.step >= 3) {
        tone(220, 0.35, 0.18, 'square', 0.5);
        this.result = true;
      } else this.say(`${t}: ${this.step === 1 ? 'first' : 'second'} number set. Now turn ${this.dirs[this.step] > 0 ? 'right' : 'left'}.`);
    } else {
      tone(140, 0.2, 0.12, 'sawtooth');
      this.say(this.lastDir !== this.dirs[this.step] ? `Wrong way: turn ${this.dirs[this.step] > 0 ? 'right' : 'left'} for this number.` : 'Not that one. Listen for the thunk and try again.');
    }
  }

  hud(): MgHud {
    return {
      kind: 'safe', title: this.title, msg: this.msg,
      hint: 'A / D turn (hold to spin faster) · wheel: one number · E set the number · Esc stop',
      dial: this.dial, dir: this.dirs[this.step] ?? 1, set: this.set, n: 3, ping: this.ping,
    };
  }
}

/**
 * Lockpicking: move the pick (A / D) to each pin's sweet spot and hold E to turn the lock. Off the
 * spot the lock only turns part way and the pick strains; strain too long and it snaps.
 */
export class Lockpick extends Minigame {
  private angle = 0;
  private turnK = 0;
  private stress = 0;
  private shake = 0;
  private pin = 0;
  private sweet = 0;
  private width: number;

  constructor(
    onEnd: (ok: boolean) => void,
    private pins: number,
    hard: number,
    private picks: () => number,
    private snap: () => void,
    private title = 'Pick the lock',
  ) {
    super(onEnd);
    this.width = 11 - hard * 4;
    this.newPin();
  }

  private newPin(): void {
    this.sweet = (Math.random() - 0.5) * 150;
    this.turnK = 0;
  }

  update(dt: number, input: Input): void {
    this.tickMsg(dt);
    const tension = input.held('interact');
    if (!tension) this.angle = Math.max(-85, Math.min(85, this.angle + input.moveAxis().x * 75 * dt));
    const d = Math.abs(this.angle - this.sweet);
    const max = d <= this.width ? 1 : Math.max(0, Math.min(0.9, 1 - (d - this.width) / 40));
    this.shake = 0;
    if (tension) {
      this.turnK = Math.min(max, this.turnK + dt * 1.6);
      if (this.turnK >= max - 0.01 && max < 1) {
        this.stress += dt * 1.25;
        this.shake = 0.3 + this.stress;
        if (Math.random() < dt * 12) click(0.08, 3000, 0.015);
        rumble(0.15 + this.stress * 0.5, 0.2, 40);
        if (this.stress >= 1) {
          this.snap();
          tone(900, 0.12, 0.12, 'square', 0.4);
          this.stress = 0;
          this.turnK = 0;
          if (this.picks() <= 0) {
            this.say('The last pick snapped.');
            this.result = false;
          } else this.say('Snap. Next pick.');
        }
      }
      if (this.turnK >= 1) {
        click(0.5, 700, 0.06);
        rumble(0.7, 0.4, 90);
        this.pin++;
        this.stress = Math.max(0, this.stress - 0.3);
        if (this.pin >= this.pins) {
          tone(500, 0.2, 0.12, 'triangle', 1.5);
          this.result = true;
        } else {
          this.say(`Pin ${this.pin} set.`);
          this.newPin();
        }
      }
    } else {
      this.turnK = Math.max(0, this.turnK - dt * 3);
      this.stress = Math.max(0, this.stress - dt * 0.25);
    }
  }

  hud(): MgHud {
    return {
      kind: 'lockpick', title: this.title, msg: this.msg,
      hint: 'A / D move the pick · hold E to turn the lock (let go before it snaps) · Esc stop',
      angle: this.angle, turn: this.turnK, stress: this.stress, pin: this.pin, pins: this.pins, picks: this.picks(), shake: this.shake,
    };
  }
}

const WIRE_COLORS = ['red', 'yellow', 'blue', 'green', 'white', 'brown'];

function shuffle<T>(a: T[]): T[] {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

/**
 * Hotwiring: join each wire on the left to the terminal of the same colour before the time runs
 * out. A wrong join sparks, costs time and may set off the car alarm. Mouse, or W / S and E.
 */
export class Hotwire extends Minigame {
  private left: string[];
  private right: string[];
  private links: [number, number][] = [];
  private cur = 0;
  private side: 0 | 1 = 0;
  private sel = -1;
  private time: number;
  private spark = 0;

  constructor(
    onEnd: (ok: boolean) => void,
    n: number,
    private total: number,
    private onWrong: () => void,
  ) {
    super(onEnd);
    const cols = shuffle(WIRE_COLORS).slice(0, n);
    this.left = cols;
    this.right = shuffle(cols);
    this.time = total;
  }

  update(dt: number, input: Input): void {
    this.tickMsg(dt);
    this.spark = Math.max(0, this.spark - dt * 3);
    this.time -= dt;
    if (this.time <= 0) {
      this.time = 0;
      tone(120, 0.4, 0.15, 'sawtooth');
      this.say('Out of time.');
      this.result = false;
      return;
    }
    const n = this.left.length;
    if (input.pressed('up')) this.cur = (this.cur + n - 1) % n;
    if (input.pressed('down')) this.cur = (this.cur + 1) % n;
    if (input.pressed('interact')) this.pick(this.side, this.cur);
  }

  /** A click on a wire end (side 0, left) or a terminal (side 1, right). */
  pick(side: 0 | 1, i: number): void {
    if (this.result !== null) return;
    if (side === 0) {
      if (this.links.some((l) => l[0] === i)) return;
      this.sel = i;
      this.side = 1;
      this.cur = 0;
      click(0.2, 1500);
      return;
    }
    if (this.sel < 0 || this.links.some((l) => l[1] === i)) return;
    if (this.left[this.sel] === this.right[i]) {
      this.links.push([this.sel, i]);
      click(0.4, 600, 0.05);
      rumble(0.3, 0.3, 60);
      if (this.links.length === this.left.length) {
        tone(110, 0.5, 0.15, 'sawtooth', 1.8);
        this.result = true;
      }
    } else {
      this.spark = 1;
      this.time = Math.max(0, this.time - 1.5);
      click(0.6, 4000, 0.12);
      rumble(1, 0.8, 160);
      this.say('Zap! Wrong terminal.');
      this.onWrong();
    }
    this.sel = -1;
    this.side = 0;
    this.cur = this.left.findIndex((_, k) => !this.links.some((l) => l[0] === k));
    if (this.cur < 0) this.cur = 0;
  }

  hud(): MgHud {
    return {
      kind: 'hotwire', title: 'Hotwire', msg: this.msg,
      hint: 'Click a wire, then the terminal of the same colour (or W / S and E) · Esc stop',
      left: this.left, right: this.right, links: this.links, cur: this.cur, side: this.side, sel: this.sel,
      time: this.time, total: this.total, spark: this.spark,
    };
  }
}

/**
 * Emptying a register: hold E to stuff the notes in the bag. Now and then the clerk slips in a dye
 * pack: let go of E while it shows, or it goes in the bag and bursts, ruining half the cash.
 */
export class RegisterFill extends Minigame {
  private got = 0;
  private dyeT = 0;
  private dyeAt: number[];
  private dyed = false;
  private dyeIn = false;
  private noteT = 0;

  constructor(
    onEnd: (ok: boolean) => void,
    private total: number,
    dyePacks: number,
    private onDye: () => void,
  ) {
    super(onEnd);
    this.dyeAt = Array.from({ length: dyePacks }, () => total * (0.2 + Math.random() * 0.65)).sort((a, b) => a - b);
  }

  get taken(): number {
    return Math.floor(this.got);
  }

  update(dt: number, input: Input): void {
    this.tickMsg(dt);
    if (input.pressed('interact2')) {
      this.result = this.got > 0;
      return;
    }
    const holding = input.held('interact');
    if (this.dyeT > 0) {
      this.dyeT -= dt;
      if (holding && !this.dyeIn) {
        this.dyeIn = true;
        this.dyed = true;
        this.dyeT = 0;
        this.say('That was a dye pack…');
        this.onDye();
      } else if (this.dyeT <= 0) this.say('Dye pack left in the drawer.', 1.5);
      return;
    }
    this.dyeIn = false;
    if (!holding || this.total <= 0) return;
    this.got = Math.min(this.total, this.got + (this.total / 4) * dt);
    this.noteT -= dt;
    if (this.noteT <= 0) {
      this.noteT = 0.09;
      click(0.06, 5000 + Math.random() * 2000, 0.03);
    }
    if (this.dyeAt.length && this.got >= this.dyeAt[0]) {
      this.dyeAt.shift();
      this.dyeT = 0.8;
      tone(1500, 0.08, 0.05, 'square');
    }
    if (this.got >= this.total) {
      tone(660, 0.15, 0.1, 'triangle', 1.3);
      this.result = true;
    }
  }

  stop(): void {
    if (this.result === null) this.result = this.got > 0;
  }

  hud(): MgHud {
    return {
      kind: 'register', title: 'Empty the register', msg: this.msg,
      hint: 'Hold E to fill the bag · let go when a dye pack shows · Q or Esc: take what you have',
      got: Math.floor(this.got), total: this.total, dye: this.dyeT > 0, dyed: this.dyed,
    };
  }
}

/**
 * Fitting a skimmer over an ATM's card slot: a marker slides back and forth, press E when it is
 * over the slot, three times (line up, press on, seal). Each fumble makes noise.
 */
export class SkimmerFit extends Minigame {
  private pos = 0;
  private dir = 1;
  private stage = 0;
  private miss = 0;
  private zone: [number, number] = [0, 0];

  constructor(
    onEnd: (ok: boolean) => void,
    private onFumble: () => void,
  ) {
    super(onEnd);
    this.newZone();
  }

  private newZone(): void {
    const w = 0.16 - this.stage * 0.035;
    const c = 0.2 + Math.random() * 0.6;
    this.zone = [c - w / 2, c + w / 2];
  }

  update(dt: number, input: Input): void {
    this.tickMsg(dt);
    this.pos += this.dir * dt * (0.8 + this.stage * 0.35);
    if (this.pos > 1) (this.pos = 1), (this.dir = -1);
    if (this.pos < 0) (this.pos = 0), (this.dir = 1);
    if (!input.pressed('interact')) return;
    if (this.pos >= this.zone[0] && this.pos <= this.zone[1]) {
      this.stage++;
      click(0.4, 900, 0.05);
      rumble(0.4, 0.3, 70);
      if (this.stage >= 3) {
        this.result = true;
        return;
      }
      this.say(['', 'Lined up.', 'Pressed on.'][this.stage]);
      this.newZone();
    } else {
      this.miss++;
      click(0.5, 300, 0.1);
      this.say('Fumbled it: that made a noise.');
      this.onFumble();
      if (this.miss >= 4) {
        this.say('Too clumsy: somebody will notice.');
        this.result = false;
      }
    }
  }

  hud(): MgHud {
    return {
      kind: 'skimmer', title: 'Fit the skimmer', msg: this.msg,
      hint: 'Press E when the marker is over the card slot (three times) · Esc stop',
      pos: this.pos, zone: this.zone, stage: this.stage, stages: 3, miss: this.miss,
    };
  }
}

/** Runs the open minigame and publishes it to the UI. */
export class Minigames {
  active: Minigame | null = null;
  private sig = '';

  start(m: Minigame): void {
    if (this.active) return;
    this.active = m;
    current = m;
    modal.open = true;
  }

  get busy(): boolean {
    return this.active !== null;
  }

  stop(): void {
    this.active?.stop();
  }

  update(dt: number, input: Input): void {
    const m = this.active;
    if (!m) return;
    if (m.result === null) m.update(dt, input);
    const h = m.hud();
    const sig = JSON.stringify(h);
    if (sig !== this.sig) {
      this.sig = sig;
      uiStore.set({ minigame: h });
    }
    if (m.result !== null) {
      this.active = null;
      current = null;
      modal.open = false;
      this.sig = '';
      uiStore.set({ minigame: null });
      m.onEnd(m.result);
    }
  }
}

/** The hotwire screen's mouse clicks. */
export function pickWire(side: 0 | 1, i: number): void {
  if (current instanceof Hotwire && current.result === null) current.pick(side, i);
}
