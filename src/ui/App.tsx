import { useEffect, useState } from 'preact/hooks';
import { uiStore, type UIState } from './store';

export function App() {
  const [s, setS] = useState<UIState>(uiStore.state);
  useEffect(() => uiStore.subscribe(setS), []);

  return (
    <>
      <div class="brand">PORT SOLANA <span>pre-alpha</span></div>
      <div class="dev-links">
        <a href="dev/editor/index.html">Map editor →</a>
        <a href="dev/gallery/index.html">Asset gallery →</a>
      </div>
      {s.debug && s.stats && <DebugOverlay s={s.stats} />}
      {s.location && <div class="location">{s.location}</div>}
      {s.prompts.length > 0 && (
        <div class="prompts">
          {s.prompts.map((p) => (
            <div class="prompt" key={p.key}>
              <kbd>{p.key}</kbd>
              <span>{p.hold ? `Hold · ${p.text}` : p.text}</span>
              {p.hold && <i style={{ width: `${p.progress * 100}%` }} />}
            </div>
          ))}
        </div>
      )}
      <Controls />
      {s.paused && (
        <div class="pause">
          <h1>Paused</h1>
          <p>Press Esc or P to resume</p>
        </div>
      )}
    </>
  );
}

function DebugOverlay({ s }: { s: NonNullable<UIState['stats']> }) {
  return (
    <div class="debug">
      <div><b>{s.fps}</b> fps · {s.steps} steps/frame · {s.renderer}</div>
      <div>entities {s.entities} · bodies {s.bodies}</div>
      <div>pos {s.x.toFixed(1)}, {s.y.toFixed(1)} m</div>
      <div>speed {s.speedKmh.toFixed(1)} km/h · {s.moveState}</div>
      <div>zoom {s.zoom.toFixed(2)} · input {s.device}</div>
      <div>map {s.map}</div>
      <div class="hint">F3 hides debug · F4 lane graph</div>
    </div>
  );
}

function Controls() {
  const [open, setOpen] = useState(true);
  if (!open)
    return (
      <button class="controls-toggle" onClick={() => setOpen(true)}>
        Controls
      </button>
    );
  return (
    <div class="controls">
      <button class="close" onClick={() => setOpen(false)} aria-label="Hide controls">×</button>
      <div><kbd>WASD</kbd> move</div>
      <div><kbd>Shift</kbd> sprint · <kbd>Alt</kbd> walk</div>
      <div><kbd>Right mouse</kbd> aim at cursor</div>
      <div><kbd>Wheel</kbd> / <kbd>+</kbd><kbd>-</kbd> zoom</div>
      <div><kbd>E</kbd> / <kbd>Q</kbd> interact · <kbd>Click</kbd> punch</div>
      <div><kbd>C</kbd> crouch · <kbd>X</kbd> hands up</div>
      <div><kbd>Esc</kbd> pause · <kbd>F3</kbd> debug</div>
      <div class="muted">Gamepad supported</div>
    </div>
  );
}
