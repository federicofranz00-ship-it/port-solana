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

export interface UIState {
  debug: boolean;
  paused: boolean;
  stats: Stats | null;
}

type Listener = (s: UIState) => void;

class Store {
  state: UIState = { debug: false, paused: false, stats: null };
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
