/** Tiny observable store shared by the game (writer) and the Preact UI (reader). */
export interface Stats {
  fps: number;
  steps: number;
  entities: number;
  bodies: number;
  x: number;
  y: number;
  speedKmh: number;
  moveState: string;
  zoom: number;
  device: string;
  renderer: string;
  map: string;
}

/** A context action shown at the bottom of the screen ("E  Pick lock"). */
export interface Prompt {
  key: string;
  text: string;
  hold: boolean;
  /** 0..1 while a hold action is in progress. */
  progress: number;
}

/** The car the player is driving. */
export interface VehicleHud {
  name: string;
  kmh: number;
  gear: string;
  /** rpm as a fraction of the redline */
  rpm: number;
  health: number;
  lights: boolean;
  siren: boolean;
  indicator: string;
  police: boolean;
}

export interface UIState {
  debug: boolean;
  paused: boolean;
  stats: Stats | null;
  prompts: Prompt[];
  /** Where the player is, e.g. "Mini-market · ground floor" (empty outdoors). */
  location: string;
  vehicle: VehicleHud | null;
  toast: { text: string; id: number } | null;
  /** Traffic density 0..2 (pause menu). */
  density: number;
  /** Time of day, "HH:MM". */
  clock: string;
}

/** Settings the pause menu can change; the game installs the handlers. */
export const settings = {
  setDensity: (_d: number): void => {},
};

type Listener = (s: UIState) => void;

class Store {
  state: UIState = { debug: false, paused: false, stats: null, prompts: [], location: '', vehicle: null, toast: null, density: 1, clock: '' };
  private listeners = new Set<Listener>();

  set(patch: Partial<UIState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export const uiStore = new Store();
