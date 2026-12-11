import { render } from 'preact';
import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import { EditorModel, ROAD_PRESETS, round, type Sel } from './model';
import { draw, toScreen, toWorld, type Overlay, type View } from './draw';
import { dist, sub, add } from '../../map/geom';
import type { Vec } from '../../map/types';
import { emptyMap, type BuildingType, type Control, type Entrance, type LotKind, type MapData, type PropType, type RoadKind, type RoofMaterial, type Surface } from '../../map/types';
import './editor.css';

const ROOT = new URL('../../', location.href).href;
const IS_DEV = import.meta.env.DEV;
const HANDLE = 8; // pick radius, screen px

type Tool = 'select' | 'road' | 'building' | 'lot' | 'prop' | 'spawn';
const TOOLS: [Tool, string, string][] = [
  ['select', 'Select', 'V'],
  ['road', 'Road', 'R'],
  ['building', 'Building', 'B'],
  ['lot', 'Lot', 'L'],
  ['prop', 'Prop', 'P'],
  ['spawn', 'Spawn', 'S'],
];

const BUILDING_TYPES: BuildingType[] = ['house', 'apartment', 'store', 'minimarket', 'gunshop', 'gas_store', 'restaurant', 'bar', 'office', 'warehouse', 'garage', 'motel', 'workshop', 'hotel', 'police', 'clinic', 'jewelry', 'mall', 'fastfood', 'bank', 'pharmacy', 'nightclub', 'gym', 'electronics', 'laundromat', 'barber'];
const PROP_TYPES: PropType[] = ['palm', 'tree', 'bush', 'bench', 'bin', 'hydrant', 'streetlight', 'gas_pump', 'gas_canopy', 'parked_car', 'ac_unit', 'container', 'road_closed', 'lifeguard_tower', 'umbrella', 'mangrove'];
const SURFACES: Surface[] = ['grass', 'dirt', 'concrete', 'plaza', 'parking', 'sand', 'water', 'asphalt', 'marsh'];
const LOT_KINDS: LotKind[] = ['generic', 'park', 'parking', 'gas_station', 'beach', 'sea', 'plaza', 'yard', 'land', 'water', 'runway', 'field', 'golf', 'container_yard'];
const CONTROLS: Control[] = ['auto', 'signal', 'stop', 'allstop', 'yield', 'none', 'roundabout'];
const ROAD_KINDS: RoadKind[] = ['street', 'avenue', 'alley', 'coastal', 'highway'];
const ROOFS: (RoofMaterial | '')[] = ['', 'membrane', 'tar', 'terracotta', 'metal', 'gravel', 'glass', 'pastel'];

type Drag =
  | { t: 'pan'; sx: number; sy: number; cx: number; cy: number }
  | { t: 'node'; id: string; moved: boolean }
  | { t: 'ctrl'; road: string; i: number; moved: boolean }
  | { t: 'vertex'; kind: 'building' | 'lot'; id: string; i: number; moved: boolean }
  | { t: 'move'; sel: Sel; start: Vec; orig: Vec[]; moved: boolean }
  | { t: 'rect'; a: Vec; b: Vec };

async function fetchMap(name: string): Promise<MapData> {
  const r = await fetch(`${ROOT}maps/${name}.json?t=${Date.now()}`);
  if (!r.ok) throw new Error(`maps/${name}.json: ${r.status}`);
  return r.json();
}

function App({ model, mapName }: { model: EditorModel; mapName: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [tool, setTool] = useState<Tool>('select');
  const [sel, setSel] = useState<Sel | null>(null);
  const [preset, setPreset] = useState('Street 1+1');
  const [bType, setBType] = useState<BuildingType>('store');
  const [pType, setPType] = useState<PropType>('palm');
  const [lanes, setLanes] = useState(false);
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<Vec>([0, 0]);

  // Mutable interaction state (not React state: changes every pointer move).
  const st = useRef({
    view: { cx: model.data.spawn.x, cy: model.data.spawn.y, ppm: 3, w: 800, h: 600 } as View,
    drag: null as Drag | null,
    hover: null as Sel | null,
    roadFrom: null as string | null,
    lotPts: [] as Vec[],
    cursor: [0, 0] as Vec,
    space: false,
    dirtyDraw: true,
    lastRebuild: 0,
  }).current;
  const stateRef = useRef({ tool, sel, preset, bType, pType, lanes });
  stateRef.current = { tool, sel, preset, bType, pType, lanes };

  const redraw = () => (st.dirtyDraw = true);

  useEffect(() => model.onChange(() => (redraw(), refresh(0))), [model]);
  useEffect(() => void redraw(), [tool, sel, lanes]);

  // Render loop + resize.
  useEffect(() => {
    const cv = canvasRef.current!;
    const ctx = cv.getContext('2d')!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let raf = 0;
    const resize = () => {
      const r = cv.getBoundingClientRect();
      cv.width = Math.round(r.width * dpr);
      cv.height = Math.round(r.height * dpr);
      redraw();
    };
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (!st.dirtyDraw) return;
      st.dirtyDraw = false;
      const v = { ...st.view, w: cv.width / dpr, h: cv.height / dpr };
      st.view.w = v.w;
      st.view.h = v.h;
      const s = stateRef.current;
      const from = st.roadFrom ? model.node(st.roadFrom) : undefined;
      const o: Overlay = {
        sel: s.sel,
        hover: st.hover,
        lanes: s.lanes,
        cursor: st.cursor,
        roadFrom: s.tool === 'road' && from ? [from.x, from.y] : undefined,
        rect: st.drag?.t === 'rect' ? [st.drag.a, st.drag.b] : undefined,
        lotPts: s.tool === 'lot' ? st.lotPts : undefined,
      };
      draw(ctx, model, v, o, dpr);
    };
    resize();
    window.addEventListener('resize', resize);
    loop();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [model]);

  const world = (e: PointerEvent | WheelEvent | MouseEvent): Vec => {
    const r = canvasRef.current!.getBoundingClientRect();
    return toWorld(st.view, [e.clientX - r.left, e.clientY - r.top]);
  };
  const tol = () => HANDLE / st.view.ppm;
  const snap = (p: Vec, e: { altKey: boolean }): Vec => (e.altKey ? p : [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2]);

  /** Throttled live rebuild while dragging geometry-affecting handles. */
  const liveRebuild = () => {
    const now = performance.now();
    if (now - st.lastRebuild > 90) {
      model.rebuild();
      st.lastRebuild = now;
    }
    redraw();
  };

  const finishLot = () => {
    if (st.lotPts.length >= 3) {
      let id = '';
      model.edit((d) => (id = model.addLot(d, st.lotPts, 'generic', 'concrete').id));
      setSel({ kind: 'lot', id });
    }
    st.lotPts = [];
    redraw();
  };

  const onPointerDown = (e: PointerEvent) => {
    const cv = canvasRef.current!;
    cv.setPointerCapture(e.pointerId);
    const p = world(e);
    const s = stateRef.current;
    if (e.button === 1 || e.button === 2 || st.space) {
      if (e.button === 2 && s.tool === 'road' && st.roadFrom) {
        st.roadFrom = null;
        redraw();
        return;
      }
      if (e.button === 2 && s.tool === 'lot' && st.lotPts.length) {
        finishLot();
        return;
      }
      st.drag = { t: 'pan', sx: e.clientX, sy: e.clientY, cx: st.view.cx, cy: st.view.cy };
      return;
    }
    if (e.button !== 0) return;
    const sp = snap(p, e);

    if (s.tool === 'select') {
      // Handles of the current selection first.
      const scr = toScreen(st.view, p);
      const near = (q: Vec) => dist(toScreen(st.view, q), scr) <= HANDLE;
      if (s.sel?.kind === 'road') {
        const r = model.road(s.sel.id);
        const i = r?.points?.findIndex(near) ?? -1;
        if (i >= 0) {
          st.drag = { t: 'ctrl', road: s.sel.id, i, moved: false };
          return;
        }
        if (e.detail >= 2 || e.shiftKey) {
          // double-click (or shift-click) on the selected road adds a curve point
          const rg = model.geo.roads.get(s.sel.id);
          if (rg && rg.line.project(p).d <= rg.hw + 1) {
            let i2 = 0;
            const id = s.sel.id;
            model.edit((d) => (i2 = model.addControlPoint(d, id, p)));
            st.drag = { t: 'ctrl', road: id, i: i2, moved: true };
            return;
          }
        }
      }
      if (s.sel?.kind === 'building' || s.sel?.kind === 'lot') {
        const poly = s.sel.kind === 'building' ? model.building(s.sel.id)?.poly : model.lot(s.sel.id)?.poly;
        const i = poly?.findIndex(near) ?? -1;
        if (i >= 0) {
          st.drag = { t: 'vertex', kind: s.sel.kind, id: s.sel.id, i, moved: false };
          return;
        }
      }
      const hit = model.pick(p, tol());
      setSel(hit);
      if (!hit) return;
      if (hit.kind === 'node') st.drag = { t: 'node', id: hit.id, moved: false };
      else if (hit.kind === 'building') st.drag = { t: 'move', sel: hit, start: p, orig: model.building(hit.id)!.poly.map((q) => [...q] as Vec), moved: false };
      else if (hit.kind === 'lot') st.drag = { t: 'move', sel: hit, start: p, orig: model.lot(hit.id)!.poly.map((q) => [...q] as Vec), moved: false };
      else if (hit.kind === 'prop') {
        const pr = model.prop(hit.id)!;
        st.drag = { t: 'move', sel: hit, start: p, orig: [[pr.x, pr.y]], moved: false };
      }
      return;
    }
    if (s.tool === 'road') {
      let id = '';
      const from = st.roadFrom;
      model.edit((d) => {
        const n = model.nodeAt(d, sp, tol());
        id = n.id;
        if (from) model.addRoad(d, from, n.id, ROAD_PRESETS[s.preset]);
      });
      st.roadFrom = id;
      setSel({ kind: 'node', id });
      return;
    }
    if (s.tool === 'building') {
      st.drag = { t: 'rect', a: sp, b: sp };
      return;
    }
    if (s.tool === 'lot') {
      if (e.detail >= 2) finishLot();
      else st.lotPts.push(sp);
      redraw();
      return;
    }
    if (s.tool === 'prop') {
      let id = '';
      model.edit((d) => (id = model.addProp(d, sp, s.pType).id));
      setSel({ kind: 'prop', id });
      return;
    }
    if (s.tool === 'spawn') model.edit((d) => (d.spawn = { x: round(sp[0]), y: round(sp[1]) }));
  };

  const onPointerMove = (e: PointerEvent) => {
    const p = world(e);
    st.cursor = p;
    setCursor(p);
    const d = st.drag;
    if (!d) {
      const h = stateRef.current.tool === 'select' ? model.pick(p, tol()) : null;
      if (JSON.stringify(h) !== JSON.stringify(st.hover)) st.hover = h;
      redraw();
      return;
    }
    const sp = snap(p, e);
    const once = (dd: { moved: boolean }) => {
      if (!dd.moved) {
        model.checkpoint();
        dd.moved = true;
      }
    };
    if (d.t === 'pan') {
      st.view.cx = d.cx - (e.clientX - d.sx) / st.view.ppm;
      st.view.cy = d.cy - (e.clientY - d.sy) / st.view.ppm;
      redraw();
    } else if (d.t === 'node') {
      once(d);
      const n = model.node(d.id)!;
      n.x = round(sp[0]);
      n.y = round(sp[1]);
      liveRebuild();
    } else if (d.t === 'ctrl') {
      once(d);
      const r = model.road(d.road)!;
      r.points![d.i] = [round(sp[0]), round(sp[1])];
      liveRebuild();
    } else if (d.t === 'vertex') {
      once(d);
      const poly = d.kind === 'building' ? model.building(d.id)!.poly : model.lot(d.id)!.poly;
      poly[d.i] = [round(sp[0]), round(sp[1])];
      redraw();
    } else if (d.t === 'move') {
      once(d);
      const delta = sub(snap(p, e), snap(d.start, e));
      if (d.sel.kind === 'prop') {
        const pr = model.prop(d.sel.id)!;
        [pr.x, pr.y] = add(d.orig[0], delta).map(round) as Vec;
      } else {
        const poly = d.sel.kind === 'building' ? model.building(d.sel.id)!.poly : model.lot(d.sel.id)!.poly;
        d.orig.forEach((q, i) => (poly[i] = add(q, delta).map(round) as Vec));
      }
      redraw();
    } else if (d.t === 'rect') {
      d.b = sp;
      redraw();
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    const d = st.drag;
    st.drag = null;
    if (!d) return;
    if (d.t === 'node' && d.moved) {
      const n = model.node(d.id)!;
      const other = model.data.nodes.find((o) => o.id !== d.id && dist([o.x, o.y], [n.x, n.y]) <= tol());
      if (other) {
        model.mergeNodes(model.data, d.id, other.id);
        setSel({ kind: 'node', id: other.id });
      }
    }
    if (d.t === 'rect') {
      const [a, b] = [d.a, d.b];
      if (Math.abs(b[0] - a[0]) >= 2 && Math.abs(b[1] - a[1]) >= 2) {
        const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
        let id = '';
        model.edit((dd) => (id = model.addBuilding(dd, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], stateRef.current.bType).id));
        setSel({ kind: 'building', id });
      }
      redraw();
      return;
    }
    if ('moved' in d && d.moved) {
      model.rebuild();
      model.emit();
    }
    void e;
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const before = world(e);
    st.view.ppm = Math.min(40, Math.max(0.25, st.view.ppm * Math.exp(-e.deltaY * 0.0015)));
    const after = world(e);
    st.view.cx += before[0] - after[0];
    st.view.cy += before[1] - after[1];
    redraw();
  };

  // Keyboard.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      if (tgt.tagName === 'INPUT' || tgt.tagName === 'SELECT' || tgt.tagName === 'TEXTAREA') return;
      const s = stateRef.current;
      if (e.code === 'Space') {
        st.space = true;
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) model.redo();
        else model.undo();
        setSel(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        model.redo();
        setSel(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') {
        st.roadFrom = null;
        st.lotPts = [];
        setSel(null);
        redraw();
        return;
      }
      if (e.key === 'Enter' && s.tool === 'lot') return finishLot();
      if ((e.key === 'Delete' || e.key === 'Backspace') && s.sel) {
        const victim = s.sel;
        model.edit((d) => model.remove(d, victim));
        setSel(null);
        return;
      }
      if (e.key.toLowerCase() === 'g') return setLanes((v) => !v);
      const t = TOOLS.find(([, , k]) => k.toLowerCase() === e.key.toLowerCase());
      if (t) {
        setTool(t[0]);
        st.roadFrom = null;
        st.lotPts = [];
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') st.space = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [model]);

  const save = async () => {
    const json = JSON.stringify(model.data);
    if (!IS_DEV) return download();
    const r = await fetch(`/__map/save?name=${encodeURIComponent(model.data.name)}`, { method: 'POST', body: json });
    if (r.ok) {
      model.dirty = false;
      setStatus(`Saved maps/${model.data.name}.json (${(json.length / 1024).toFixed(0)} KB)`);
    } else setStatus(`Save failed: ${await r.text()}`);
    refresh(0);
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(model.data)], { type: 'application/json' }));
    a.download = `${model.data.name}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const openFile = (f: File) =>
    f.text().then((t) => {
      model.load(JSON.parse(t));
      setSel(null);
      setStatus(`Loaded ${f.name}`);
    });

  const d = model.data;
  const counts = `${d.nodes.length} nodes · ${d.roads.length} roads · ${d.buildings.length} buildings · ${d.lots.length} lots · ${d.props.length} props`;
  return (
    <div class="ed">
      <header class="bar">
        <a class="home" href={`${ROOT}`}>← Game</a>
        <b>Map editor</b>
        <span class="name">{d.name}{model.dirty ? ' •' : ''}</span>
        <div class="tools">
          {TOOLS.map(([t, label, key]) => (
            <button class={tool === t ? 'on' : ''} onClick={() => { setTool(t); st.roadFrom = null; st.lotPts = []; }} title={`${label} (${key})`}>
              {label} <kbd>{key}</kbd>
            </button>
          ))}
        </div>
        {tool === 'road' && (
          <select value={preset} onChange={(e) => setPreset((e.target as HTMLSelectElement).value)}>
            {Object.keys(ROAD_PRESETS).map((k) => <option>{k}</option>)}
          </select>
        )}
        {tool === 'building' && (
          <select value={bType} onChange={(e) => setBType((e.target as HTMLSelectElement).value as BuildingType)}>
            {BUILDING_TYPES.map((k) => <option>{k}</option>)}
          </select>
        )}
        {tool === 'prop' && (
          <select value={pType} onChange={(e) => setPType((e.target as HTMLSelectElement).value as PropType)}>
            {PROP_TYPES.map((k) => <option>{k}</option>)}
          </select>
        )}
        <label class="chk"><input type="checkbox" checked={lanes} onChange={() => setLanes(!lanes)} /> Lanes <kbd>G</kbd></label>
        <span class="spacer" />
        <button onClick={() => { model.undo(); setSel(null); }}>Undo</button>
        <button onClick={() => { model.redo(); setSel(null); }}>Redo</button>
        {IS_DEV && <button class="primary" onClick={save}>Save</button>}
        <button onClick={download}>Download</button>
        <label class="file">Open…<input type="file" accept=".json" onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void openFile(f); }} /></label>
      </header>
      <main>
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onWheel={onWheel}
          onContextMenu={(e) => e.preventDefault()}
        />
        <aside class="inspector">
          <Inspector model={model} sel={sel} setSel={setSel} mapName={mapName} />
          <Help tool={tool} />
        </aside>
      </main>
      <footer class="bar status">
        <span>{cursor[0].toFixed(1)}, {cursor[1].toFixed(1)} m</span>
        <span>{counts}</span>
        <span>rebuild {model.buildMs.toFixed(0)} ms · {model.geo.lanes.lanes.size} lanes · {model.geo.lanes.connectors.length} connectors</span>
        <span class="msg">{status}</span>
      </footer>
    </div>
  );
}

function Help({ tool }: { tool: Tool }) {
  const tips: Record<Tool, string[]> = {
    select: ['Click to select, drag to move.', 'Drag a node onto another to merge.', 'Road selected: double-click or Shift-click on it to add a curve point, drag the squares.', 'Building/lot selected: drag the corner dots.', 'Delete removes the selection.'],
    road: ['Click to place nodes; each click adds a road from the previous one.', 'Clicking an existing road splits it (T-junction).', 'Right-click or Esc ends the chain.'],
    building: ['Drag a rectangle. Entrance faces the nearest road.', 'Rotate or edit corners with Select.'],
    lot: ['Click corners; double-click, Enter or right-click closes.'],
    prop: ['Click to place the chosen prop.'],
    spawn: ['Click to set the player spawn (★).'],
  };
  return (
    <div class="help">
      {tips[tool].map((t) => <p>{t}</p>)}
      <p class="dim">Pan: right/middle drag or Space+drag · Zoom: wheel · Alt: no grid snap · Ctrl+Z/Y undo/redo · Ctrl+S save</p>
    </div>
  );
}

// --- inspector -----------------------------------------------------------------------------------

function Num({ label, value, step = 1, min, onChange }: { label: string; value: number | undefined; step?: number; min?: number; onChange: (v: number) => void }) {
  return (
    <label class="f">
      <span>{label}</span>
      <input type="number" step={step} min={min} value={value ?? 0} onChange={(e) => onChange(Number((e.target as HTMLInputElement).value))} />
    </label>
  );
}
function Txt({ label, value, onChange }: { label: string; value: string | undefined; onChange: (v: string) => void }) {
  return (
    <label class="f">
      <span>{label}</span>
      <input value={value ?? ''} onChange={(e) => onChange((e.target as HTMLInputElement).value)} />
    </label>
  );
}
function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T | undefined; options: readonly T[]; onChange: (v: T) => void }) {
  return (
    <label class="f">
      <span>{label}</span>
      <select value={value ?? ''} onChange={(e) => onChange((e.target as HTMLSelectElement).value as T)}>
        {options.map((o) => <option value={o}>{o || '—'}</option>)}
      </select>
    </label>
  );
}
function Chk({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="f">
      <span>{label}</span>
      <input type="checkbox" checked={value} onChange={() => onChange(!value)} />
    </label>
  );
}

function Inspector({ model, sel, setSel, mapName }: { model: EditorModel; sel: Sel | null; setSel: (s: Sel | null) => void; mapName: string }) {
  const d = model.data;
  const del = () => {
    if (!sel) return;
    model.edit((dd) => model.remove(dd, sel));
    setSel(null);
  };
  if (!sel) {
    return (
      <section>
        <h3>Map</h3>
        <Txt label="name" value={d.name} onChange={(v) => model.edit((dd) => (dd.name = v.replace(/[^a-z0-9_-]/gi, '').toLowerCase() || mapName))} />
        <Pick label="ground" value={d.ground} options={SURFACES} onChange={(v) => model.edit((dd) => (dd.ground = v))} />
        <Num label="width (m)" value={d.bounds.x1 - d.bounds.x0} step={50} onChange={(v) => model.edit((dd) => (dd.bounds.x1 = dd.bounds.x0 + v))} />
        <Num label="height (m)" value={d.bounds.y1 - d.bounds.y0} step={50} onChange={(v) => model.edit((dd) => (dd.bounds.y1 = dd.bounds.y0 + v))} />
        <p class="dim">Spawn {d.spawn.x.toFixed(1)}, {d.spawn.y.toFixed(1)}</p>
        <p><a href={`${ROOT}?map=${d.name}`} target="_blank">Play this map →</a></p>
        <button onClick={() => { if (confirm('Start an empty map? Unsaved changes are kept in undo.')) { model.edit((dd) => Object.assign(dd, emptyMap('untitled'))); setSel(null); } }}>New empty map</button>
      </section>
    );
  }
  if (sel.kind === 'node') {
    const n = model.node(sel.id);
    if (!n) return null;
    const ng = model.geo.nodes.get(n.id);
    const set = (fn: (x: NonNullable<typeof n>) => void) => model.edit((dd) => fn(dd.nodes.find((x) => x.id === sel.id)!));
    return (
      <section>
        <h3>Node {n.id}</h3>
        <Num label="x" value={n.x} step={0.5} onChange={(v) => set((x) => (x.x = v))} />
        <Num label="y" value={n.y} step={0.5} onChange={(v) => set((x) => (x.y = v))} />
        <Pick label="control" value={n.control ?? 'auto'} options={CONTROLS} onChange={(v) => set((x) => (v === 'auto' ? delete x.control : (x.control = v)))} />
        {n.control === 'roundabout' && <Num label="radius" value={n.radius ?? 18} onChange={(v) => set((x) => (x.radius = v))} />}
        <p class="dim">{ng?.ends.length ?? 0} roads · resolved: {ng?.control ?? '—'}</p>
        <button class="danger" onClick={del}>Delete node + roads</button>
      </section>
    );
  }
  if (sel.kind === 'road') {
    const r = model.road(sel.id);
    if (!r) return null;
    const set = (fn: (x: NonNullable<typeof r>) => void) => model.edit((dd) => fn(dd.roads.find((x) => x.id === sel.id)!));
    const rg = model.geo.roads.get(r.id);
    return (
      <section>
        <h3>Road {r.id}</h3>
        <Txt label="name" value={r.name} onChange={(v) => set((x) => (v ? (x.name = v) : delete x.name))} />
        <Pick label="kind" value={r.kind} options={ROAD_KINDS} onChange={(v) => set((x) => (x.kind = v))} />
        <Num label="lanes a→b" value={r.lanesF} min={0} onChange={(v) => set((x) => (x.lanesF = Math.max(0, v)))} />
        <Num label="lanes b→a" value={r.lanesB} min={0} onChange={(v) => set((x) => (x.lanesB = Math.max(0, v)))} />
        <Num label="lane width" value={r.laneWidth} step={0.1} onChange={(v) => set((x) => (x.laneWidth = v))} />
        <Num label="median" value={r.median} step={0.5} min={0} onChange={(v) => set((x) => (v ? (x.median = v) : delete x.median))} />
        <Num label="sidewalk" value={r.sidewalk} step={0.5} min={0} onChange={(v) => set((x) => (x.sidewalk = v))} />
        <Num label="speed km/h" value={r.speed} step={5} onChange={(v) => set((x) => (x.speed = v))} />
        <Chk label="markings" value={r.markings ?? r.kind !== 'alley'} onChange={(v) => set((x) => (x.markings = v))} />
        <div class="row">
          <button onClick={() => set((x) => { [x.a, x.b] = [x.b, x.a]; [x.lanesF, x.lanesB] = [x.lanesB, x.lanesF]; x.points?.reverse(); })}>Flip direction</button>
          <button onClick={() => set((x) => delete x.points)} disabled={!r.points?.length}>Straighten</button>
        </div>
        <p class="dim">{r.a} → {r.b} · {rg ? `${rg.line.length.toFixed(0)} m · ${rg.width.toFixed(1)} m wide` : ''} · {r.points?.length ?? 0} curve points</p>
        <button class="danger" onClick={del}>Delete road</button>
      </section>
    );
  }
  if (sel.kind === 'building') {
    const b = model.building(sel.id);
    if (!b) return null;
    const set = (fn: (x: NonNullable<typeof b>) => void) => model.edit((dd) => fn(dd.buildings.find((x) => x.id === sel.id)!));
    const setE = (i: number, fn: (e: Entrance) => void) => set((x) => fn(x.entrances[i]));
    return (
      <section>
        <h3>Building {b.id}</h3>
        <Txt label="name" value={b.name} onChange={(v) => set((x) => (v ? (x.name = v) : delete x.name))} />
        <Pick label="type" value={b.type} options={BUILDING_TYPES} onChange={(v) => set((x) => (x.type = v))} />
        <Num label="floors" value={b.floors} min={1} onChange={(v) => set((x) => (x.floors = Math.max(1, v)))} />
        <Pick label="roof" value={b.roof ?? ''} options={ROOFS} onChange={(v) => set((x) => (v ? (x.roof = v) : delete x.roof))} />
        <Txt label="roof sprite" value={b.roofSprite} onChange={(v) => set((x) => (v ? (x.roofSprite = v) : delete x.roofSprite))} />
        <Chk label="key building" value={!!b.key} onChange={(v) => set((x) => (v ? (x.key = true) : delete x.key))} />
        <div class="row">
          <button onClick={() => set((x) => (x.poly = model.rotatePoly(x.poly, -Math.PI / 36)))}>⟲ 5°</button>
          <button onClick={() => set((x) => (x.poly = model.rotatePoly(x.poly, Math.PI / 36)))}>⟳ 5°</button>
          <button onClick={() => set((x) => (x.poly = model.rotatePoly(x.poly, Math.PI / 2)))}>90°</button>
        </div>
        <h4>Entrances</h4>
        {b.entrances.map((e, i) => (
          <div class="ent">
            <Pick label="kind" value={e.kind} options={['front', 'back', 'service', 'garage'] as const} onChange={(v) => setE(i, (x) => (x.kind = v))} />
            <Num label={`edge 0–${b.poly.length - 1}`} value={e.edge} min={0} onChange={(v) => setE(i, (x) => (x.edge = ((v % b.poly.length) + b.poly.length) % b.poly.length))} />
            <Num label="t (0–1)" value={round(e.t)} step={0.05} onChange={(v) => setE(i, (x) => (x.t = Math.min(0.95, Math.max(0.05, v))))} />
            <button onClick={() => set((x) => x.entrances.splice(i, 1))}>Remove</button>
          </div>
        ))}
        <div class="row">
          <button onClick={() => set((x) => x.entrances.push({ edge: model.streetEdge(x.poly), t: 0.5, kind: 'front' }))}>+ Entrance</button>
          <button onClick={() => set((x) => x.entrances.push({ edge: (model.streetEdge(x.poly) + 2) % x.poly.length, t: 0.5, kind: 'back' }))}>+ Back door</button>
        </div>
        <button class="danger" onClick={del}>Delete building</button>
      </section>
    );
  }
  if (sel.kind === 'lot') {
    const l = model.lot(sel.id);
    if (!l) return null;
    const set = (fn: (x: NonNullable<typeof l>) => void) => model.edit((dd) => fn(dd.lots.find((x) => x.id === sel.id)!));
    return (
      <section>
        <h3>Lot {l.id}</h3>
        <Pick label="kind" value={l.kind} options={LOT_KINDS} onChange={(v) => set((x) => (x.kind = v))} />
        <Pick label="surface" value={l.surface} options={SURFACES} onChange={(v) => set((x) => (x.surface = v))} />
        <div class="row">
          <button onClick={() => set((x) => (x.poly = model.rotatePoly(x.poly, -Math.PI / 36)))}>⟲ 5°</button>
          <button onClick={() => set((x) => (x.poly = model.rotatePoly(x.poly, Math.PI / 36)))}>⟳ 5°</button>
        </div>
        <p class="dim">{l.poly.length} corners</p>
        <button class="danger" onClick={del}>Delete lot</button>
      </section>
    );
  }
  const p = model.prop(sel.id);
  if (!p) return null;
  const set = (fn: (x: NonNullable<typeof p>) => void) => model.edit((dd) => fn(dd.props.find((x) => x.id === sel.id)!));
  return (
    <section>
      <h3>Prop {p.id}</h3>
      <Pick label="type" value={p.type} options={PROP_TYPES} onChange={(v) => set((x) => (x.type = v))} />
      <Num label="rotation °" value={Math.round(((p.rot ?? 0) * 180) / Math.PI)} step={15} onChange={(v) => set((x) => (x.rot = (v * Math.PI) / 180))} />
      {p.w !== undefined && <Num label="w" value={p.w} step={0.5} onChange={(v) => set((x) => (x.w = v))} />}
      {p.h !== undefined && <Num label="h" value={p.h} step={0.5} onChange={(v) => set((x) => (x.h = v))} />}
      <button class="danger" onClick={del}>Delete prop</button>
    </section>
  );
}

// --- boot ----------------------------------------------------------------------------------------

async function boot() {
  const name = new URLSearchParams(location.search).get('map') ?? 'city';
  const mount = document.getElementById('app')!;
  let data: MapData;
  try {
    data = await fetchMap(name);
  } catch {
    data = emptyMap(name);
  }
  const model = new EditorModel(data);
  (window as unknown as { editor: EditorModel }).editor = model; // console access for debugging
  window.addEventListener('beforeunload', (e) => {
    if (model.dirty) e.preventDefault();
  });
  render(<App model={model} mapName={name} />, mount);
}
void boot();
