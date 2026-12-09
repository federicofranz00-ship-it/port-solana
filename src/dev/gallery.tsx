import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import './gallery.css';

interface Variant {
  n: number;
  raw: string;
  files: Record<string, string>;
  size?: [number, number];
}
interface Entry {
  pack: string;
  kind: 'sprite' | 'texture' | 'reference';
  variants: Variant[];
  chosen: number | null;
  published?: Record<string, string>;
}
interface Manifest {
  assets: Record<string, Entry>;
}

// The gallery always lives at <root>/dev/gallery/, so assets resolve relative to the page.
// This works in dev, on Vercel and inside a Claude artifact (served from a sub-path).
const BASE = new URL('../../assets/', location.href).href;
const IS_DEV = import.meta.env.DEV;
/** Art scale: characters are stored at 128 px/m, everything else at 64 px/m. */
const ppm = (id: string) => (id.startsWith('chr_') ? 128 : 64);
const PAINTS = ['#f3f3f0', '#c8102e', '#1f4fa3', '#2de2d2', '#ff8a7a', '#ffd166', '#1c1c1f', '#4c8c3a'];

function App() {
  const [m, setM] = useState<Manifest | null>(null);
  const [err, setErr] = useState('');
  const load = () =>
    fetch(`${BASE}manifest.json?${Date.now()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.statusText)))
      .then(setM)
      .catch((e) => setErr(String(e)));
  useEffect(() => {
    load();
  }, []);

  if (err) return <p class="empty">No assets yet ({err}).</p>;
  if (!m) return <p class="empty">Loading…</p>;
  const ids = Object.keys(m.assets);
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const g = id.split('_')[0];
    groups.set(g, [...(groups.get(g) ?? []), id]);
  }

  return (
    <>
      <header>
        <h1>Project Americas · asset gallery</h1>
        <a class="back" href="../../index.html">← Play the game</a>
        <p>
          {ids.length} assets · {ids.reduce((s, id) => s + m.assets[id].variants.length, 0)} variants ·{' '}
          {IS_DEV ? 'click a variant to publish it' : 'read-only (choices are made in the dev build)'}
        </p>
      </header>
      {[...groups].map(([g, list]) => (
        <section key={g}>
          <h2>{GROUP_NAMES[g] ?? g}</h2>
          {list.map((id) => (
            <Card key={id} id={id} e={m.assets[id]} all={m} onChange={load} />
          ))}
        </section>
      ))}
    </>
  );
}

const GROUP_NAMES: Record<string, string> = {
  veh: 'Vehicles',
  chr: 'Characters',
  tex: 'Textures',
  bld: 'Buildings',
  veg: 'Vegetation',
  prop: 'Props',
};

function Card({ id, e, all, onChange }: { id: string; e: Entry; all: Manifest; onChange: () => void }) {
  const [busy, setBusy] = useState<number | null>(null);
  const chosen = e.variants.find((v) => v.n === e.chosen) ?? null;

  const choose = async (n: number) => {
    if (!IS_DEV) return;
    setBusy(n);
    const r = await fetch(`/__assets/choose?id=${id}&n=${n}`, { method: 'POST' });
    setBusy(null);
    if (!r.ok) alert(await r.text());
    onChange();
  };

  return (
    <div class="card">
      <div class="card-head">
        <b>{id}</b>
        <span class={`kind ${e.kind}`}>{e.kind}</span>
        {chosen ? <span class="ok">✓ v{chosen.n}</span> : <span class="todo">not chosen</span>}
        {chosen?.size && (
          <span class="dim">
            {chosen.size[0]}×{chosen.size[1]} px · {(chosen.size[0] / ppm(id)).toFixed(2)}×{(chosen.size[1] / ppm(id)).toFixed(2)} m
          </span>
        )}
      </div>
      {chosen && <Showcase id={id} e={e} v={chosen} all={all} />}
      <div class="variants">
        {e.variants.map((v) => (
          <button
            key={v.n}
            class={`variant ${v.n === e.chosen ? 'sel' : ''}`}
            onClick={() => choose(v.n)}
            disabled={busy !== null}
            title={v.raw}
          >
            <img src={BASE + (v.files.tiled ?? v.files.main ?? Object.values(v.files)[0])} loading="lazy" />
            {!v.files.main && (
              <div class="parts-mini">
                {Object.entries(v.files).map(([k, f]) => (
                  <img key={k} src={BASE + f} title={k} />
                ))}
              </div>
            )}
            <span>{busy === v.n ? '…' : `v${v.n}`}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The chosen variant, shown the way the game will use it. */
function Showcase({ id, e, v, all }: { id: string; e: Entry; v: Variant; all: Manifest }) {
  if (e.kind === 'texture') return <TexturePreview src={BASE + v.files.main} />;
  if (v.files.paint) return <VehiclePreview id={id} v={v} all={all} />;
  if (!v.files.main) return <CharacterPreview files={v.files} />;
  return (
    <div class="stage">
      <img src={BASE + v.files.main} class="shadowed" />
    </div>
  );
}

function TexturePreview({ src }: { src: string }) {
  return <div class="stage tex" style={{ backgroundImage: `url(${src})` }} />;
}

function VehiclePreview({ id, v, all }: { id: string; v: Variant; all: Manifest }) {
  const [paint, setPaint] = useState(PAINTS[0]);
  const [layer, setLayer] = useState('body');
  const ref = useRef<HTMLCanvasElement>(null);
  const base = id.replace(/_body$/, '');
  const layers: Record<string, string | undefined> = { body: v.files.main };
  for (const l of ['interior', 'engine', 'trunk']) {
    const le = all.assets[`${base}_${l}`];
    const lv = le?.variants.find((x) => x.n === le.chosen);
    if (lv) layers[l] = lv.files.main;
  }

  useEffect(() => {
    const src = layers[layer] ?? v.files.main;
    Promise.all([loadImg(BASE + src), loadImg(BASE + v.files.paint)]).then(([img, mask]) => {
      const c = ref.current;
      if (!c) return;
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.clearRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0);
      // tinted copy of the paint mask, multiplied over the sprite
      const t = document.createElement('canvas');
      t.width = img.width;
      t.height = img.height;
      const tg = t.getContext('2d')!;
      tg.drawImage(mask, 0, 0, img.width, img.height);
      tg.globalCompositeOperation = 'source-in';
      tg.fillStyle = paint;
      tg.fillRect(0, 0, t.width, t.height);
      g.globalCompositeOperation = 'multiply';
      g.drawImage(t, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(img, 0, 0); // keep original alpha
      g.globalCompositeOperation = 'source-over';
    });
  }, [paint, layer, v.n]);

  return (
    <div class="stage asphalt">
      <canvas ref={ref} class="shadowed" />
      <div class="tools">
        {PAINTS.map((p) => (
          <button key={p} class={`swatch ${p === paint ? 'sel' : ''}`} style={{ background: p }} onClick={() => setPaint(p)} />
        ))}
        <span class="sep" />
        {Object.keys(layers).map((l) => (
          <button key={l} class={`chip ${l === layer ? 'sel' : ''}`} onClick={() => setLayer(l)} disabled={!layers[l]}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Assembles the layered character parts (facing right, the engine's 0°) from their sizes, so the
 * proportions can be judged: feet under the body, arms reaching forward from the shoulders,
 * head over the neck. The character's left is up (-y).
 */
function CharacterPreview({ files }: { files: Record<string, string> }) {
  const S = 3; // display scale
  const [size, setSize] = useState<Record<string, [number, number]>>({});
  const [step, setStep] = useState(0);
  useEffect(() => {
    Promise.all(Object.entries(files).map(([k, f]) => loadImg(BASE + f).then((i): [string, [number, number]] => [k, [i.naturalWidth, i.naturalHeight]]))).then(
      (l) => setSize(Object.fromEntries(l)),
    );
  }, [files]);
  useEffect(() => {
    const t = setInterval(() => setStep((s) => s + 1), 1000 / 12);
    return () => clearInterval(t);
  }, []);
  const t = size.torso;
  const swing = Math.sin(step / 2.2); // walk cycle: feet and arms swing in opposite phase
  const at = (k: string, x: number, y: number, z: number, sx = 1) =>
    files[k] &&
    size[k] && (
      <img
        src={BASE + files[k]}
        style={{ left: `calc(50% + ${x * S}px)`, top: `calc(50% + ${y * S}px)`, zIndex: z, transform: `translate(-50%,-50%) scale(${S * sx},${S})` }}
      />
    );
  // A resting arm hangs down, so from straight above it is foreshortened: squash it along its
  // length (the engine does the same with scale.x). The walk swings it a little forward and back.
  const arm = (k: string, side: number, phase: number) => {
    if (!size[k]) return null;
    const sx = 0.55 + phase * 0.12;
    return at(k, -t[0] * 0.1 + (size[k][0] * sx) / 2, side * (t[1] / 2 - size[k][1] * 0.55), 2, sx);
  };
  return (
    <div class="stage">
      <div class="rig">
        {t && (
          <>
            {at('foot_l', t[0] * 0.3 + swing * 6, -t[1] * 0.16, 1)}
            {at('foot_r', t[0] * 0.3 - swing * 6, t[1] * 0.16, 1)}
            {arm('arm_l', -1, -swing)}
            {arm('arm_r', 1, swing)}
            {at('torso', 0, 0, 3)}
            {at('head', t[0] * 0.04, 0, 4)}
          </>
        )}
      </div>
      <div class="parts">
        {Object.entries(files).map(([k, f]) => (
          <figure key={k}>
            <img src={BASE + f} />
            <figcaption>{k}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, fail) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = fail;
    i.src = src;
  });
}

render(<App />, document.getElementById('app')!);
