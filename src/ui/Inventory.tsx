import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import { inventory } from '../inventory/inventory';
import { Grid, type Stack } from '../inventory/grid';
import { item, KIND_COLOR } from '../inventory/items';

/**
 * The inventory screen: pockets and backpack on the left, an open container (a car's trunk) on
 * the right. Drag items between grids; R (or right-click) while dragging turns an item; a
 * right-click on an item moves it across in one go; Shift+click splits a stack.
 */

const BASE = import.meta.env.BASE_URL;
const missingIcons = new Set<string>();

interface Drag {
  from: Grid;
  uid: number;
  rot: boolean;
  /** Cell of the item that was grabbed (so it stays under the cursor). */
  gx: number;
  gy: number;
  x: number;
  y: number;
}

interface Hover {
  grid: Grid;
  cx: number;
  cy: number;
}

function cellSize(g: Grid): number {
  return Math.max(24, Math.min(46, Math.floor(600 / g.cols)));
}

function Icon({ id, w, h, rot, cell }: { id: string; w: number; h: number; rot: boolean; cell: number }) {
  const d = item(id);
  const [bad, setBad] = useState(missingIcons.has(d.icon));
  const iw = d.w * cell - 6, ih = d.h * cell - 6;
  if (bad)
    return (
      <span class="inv-glyph" style={{ fontSize: `${Math.min(w, h) * cell * 0.32}px` }}>
        {d.name
          .split(' ')
          .map((s) => s[0])
          .join('')
          .slice(0, 2)
          .toUpperCase()}
      </span>
    );
  return (
    <img
      class="inv-icon"
      src={`${BASE}assets/sprites/${d.icon}.png`}
      draggable={false}
      onError={() => {
        missingIcons.add(d.icon);
        setBad(true);
      }}
      style={{ width: `${iw}px`, height: `${ih}px`, transform: `translate(-50%, -50%) rotate(${rot ? 90 : 0}deg)` }}
    />
  );
}

export function InventoryScreen() {
  const [, bump] = useReducer((n: number, _a: void) => n + 1, 0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [tip, setTip] = useState<{ s: Stack; x: number; y: number } | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  const hoverRef = useRef<Hover | null>(null);
  hoverRef.current = hover;

  useEffect(() => inventory.subscribe(() => bump()), []);

  // R turns the dragged item
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.code === 'KeyR' && dragRef.current) setDrag({ ...dragRef.current, rot: !dragRef.current.rot });
    };
    const up = () => {
      if (dragRef.current) drop();
    };
    window.addEventListener('keydown', k);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('keydown', k);
      window.removeEventListener('pointerup', up);
    };
  });

  if (!inventory.visible) return null;

  const carried = inventory.carried();
  const cap = inventory.pockets.maxWeight + inventory.bag.maxWeight;

  function drop() {
    const d = dragRef.current;
    const h = hoverRef.current;
    setDrag(null);
    if (!d || !h) return;
    const s = d.from.items.find((q) => q.uid === d.uid);
    if (!s) return;
    const x = h.cx - (d.rot === s.rot ? d.gx : d.gy);
    const y = h.cy - (d.rot === s.rot ? d.gy : d.gx);
    if (Grid.move(d.from, d.uid, h.grid, x, y, d.rot)) inventory.changed();
  }

  /** Right-click: send the stack to the other side. */
  function quickMove(g: Grid, s: Stack) {
    setTip(null);
    const c = inventory.container?.grid;
    let to: Grid[];
    if (c && g === c) to = [inventory.pockets, inventory.bag];
    else if (c) to = [c];
    else to = g === inventory.pockets ? [inventory.bag] : [inventory.pockets];
    for (const t of to) if (Grid.transfer(g, s.uid, t)) break;
    inventory.changed();
  }

  const dragged = drag ? drag.from.items.find((q) => q.uid === drag.uid) : undefined;

  const renderGrid = (g: Grid) => {
    const cell = cellSize(g);
    const w = g.weight();
    let foot: { x: number; y: number; w: number; h: number; ok: boolean } | null = null;
    if (drag && dragged && hover?.grid === g) {
      const d = item(dragged.id);
      const [fw, fh] = Grid.size(d, drag.rot);
      const x = hover.cx - (drag.rot === dragged.rot ? drag.gx : drag.gy);
      const y = hover.cy - (drag.rot === dragged.rot ? drag.gy : drag.gx);
      const target = g.at(hover.cx, hover.cy);
      const merge = target && target.uid !== dragged.uid && target.id === dragged.id && (d.stack ?? 1) > target.qty;
      const ok = !!merge || (g.fits(d, x, y, drag.rot, drag.from === g ? dragged.uid : undefined) && (drag.from === g || g.roomByWeight(dragged.id) > 0));
      foot = { x, y, w: fw, h: fh, ok };
    }
    return (
      <div class="inv-box" key={g.name}>
        <div class="inv-head">
          <b>{g.name}</b>
          <span class={w > g.maxWeight * 0.9 ? 'heavy' : ''}>
            {w.toFixed(1)} / {g.maxWeight} kg
          </span>
        </div>
        <div
          class="inv-grid"
          style={{ width: `${g.cols * cell}px`, height: `${g.rows * cell}px`, backgroundSize: `${cell}px ${cell}px` }}
          onPointerMove={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const cx = Math.floor((e.clientX - r.left) / cell), cy = Math.floor((e.clientY - r.top) / cell);
            if (!hover || hover.grid !== g || hover.cx !== cx || hover.cy !== cy) setHover({ grid: g, cx, cy });
          }}
          onPointerLeave={() => setHover(null)}
        >
          {g.items.map((s) => {
            const d = item(s.id);
            const [iw, ih] = Grid.size(d, s.rot);
            const lifting = drag?.uid === s.uid;
            return (
              <div
                key={s.uid}
                class={`inv-item${lifting ? ' lifting' : ''}`}
                style={{ left: `${s.x * cell}px`, top: `${s.y * cell}px`, width: `${iw * cell}px`, height: `${ih * cell}px`, '--k': KIND_COLOR[d.kind] } as never}
                onPointerDown={(e) => {
                  if (e.button === 2) return;
                  e.preventDefault();
                  if (e.shiftKey) {
                    if (g.split(s.uid)) inventory.changed();
                    return;
                  }
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setTip(null);
                  setDrag({ from: g, uid: s.uid, rot: s.rot, gx: Math.floor((e.clientX - r.left) / cell), gy: Math.floor((e.clientY - r.top) / cell), x: e.clientX, y: e.clientY });
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (drag) setDrag({ ...drag, rot: !drag.rot });
                  else quickMove(g, s);
                }}
                onDblClick={() => {
                  if (g === inventory.pockets || g === inventory.bag) inventory.onUse?.(s.id);
                }}
                onPointerEnter={(e) => !drag && setTip({ s, x: e.clientX, y: e.clientY })}
                onPointerLeave={() => setTip(null)}
              >
                <Icon id={s.id} w={iw} h={ih} rot={s.rot} cell={cell} />
                {s.qty > 1 && <i class="inv-qty">{s.qty}</i>}
              </div>
            );
          })}
          {foot && (
            <div
              class={`inv-foot ${foot.ok ? 'ok' : 'bad'}`}
              style={{ left: `${foot.x * cell}px`, top: `${foot.y * cell}px`, width: `${foot.w * cell}px`, height: `${foot.h * cell}px` }}
            />
          )}
        </div>
      </div>
    );
  };

  const c = inventory.container;
  return (
    <div
      class="inv-screen"
      onPointerMove={(e) => drag && setDrag({ ...drag, x: e.clientX, y: e.clientY })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div class="inv-panel">
        <div class="inv-title">
          <h2>Inventory</h2>
          <span class={carried > cap * 0.8 ? 'heavy' : ''}>
            Carrying {carried.toFixed(1)} kg · worth ${(inventory.pockets.value() + inventory.bag.value()).toLocaleString()}
          </span>
          <button class="inv-close" onClick={() => inventory.close()} aria-label="Close">
            ×
          </button>
        </div>
        <div class="inv-cols">
          <div class="inv-col">
            {renderGrid(inventory.pockets)}
            {renderGrid(inventory.bag)}
          </div>
          {c && (
            <div class="inv-col">
              <div class="inv-container-title">{c.title}</div>
              {renderGrid(c.grid)}
              <button
                class="inv-takeall"
                onClick={() => {
                  for (const s of [...c.grid.items]) Grid.transfer(c.grid, s.uid, inventory.pockets) || Grid.transfer(c.grid, s.uid, inventory.bag);
                  inventory.changed();
                }}
              >
                Take all
              </button>
            </div>
          )}
        </div>
        <div class="inv-help">
          Drag to move · <kbd>R</kbd> or right-click while dragging to turn · right-click to {c ? 'move across' : 'swap pockets/bag'} · <kbd>Shift</kbd>+click splits a stack ·{' '}
          <kbd>Tab</kbd> / <kbd>Esc</kbd> closes
        </div>
      </div>
      {drag && dragged && (
        <div
          class="inv-ghost"
          style={{
            left: `${drag.x}px`,
            top: `${drag.y}px`,
            width: `${Grid.size(item(dragged.id), drag.rot)[0] * cellSize(drag.from)}px`,
            height: `${Grid.size(item(dragged.id), drag.rot)[1] * cellSize(drag.from)}px`,
            marginLeft: `${-(drag.rot === dragged.rot ? drag.gx : drag.gy) * cellSize(drag.from) - cellSize(drag.from) / 2}px`,
            marginTop: `${-(drag.rot === dragged.rot ? drag.gy : drag.gx) * cellSize(drag.from) - cellSize(drag.from) / 2}px`,
            '--k': KIND_COLOR[item(dragged.id).kind],
          } as never}
        >
          <Icon id={dragged.id} w={Grid.size(item(dragged.id), drag.rot)[0]} h={Grid.size(item(dragged.id), drag.rot)[1]} rot={drag.rot} cell={cellSize(drag.from)} />
        </div>
      )}
      {tip && !drag && (
        <div class="inv-tip" style={{ left: `${tip.x + 14}px`, top: `${tip.y + 14}px` }}>
          <b>{item(tip.s.id).name}</b>
          {tip.s.qty > 1 && <span> ×{tip.s.qty}</span>}
          <p>{item(tip.s.id).desc}</p>
          <div class="dim">
            {(item(tip.s.id).weight * tip.s.qty).toFixed(2)} kg · ${(item(tip.s.id).value * tip.s.qty).toLocaleString()}
          </div>
        </div>
      )}
    </div>
  );
}
