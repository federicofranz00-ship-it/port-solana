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

export interface UIState {
  debug: boolean;
  paused: boolean;
  stats: Stats | null;
  prompts: Prompt[];
  /** Where the player is, e.g. "Mini-market · ground floor" (empty outdoors). */
  location: string;
}

type Listener = (s: UIState) => void;

class Store {
  state: UIState = { debug: false, paused: false, stats: null, prompts: [], location: '' };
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
