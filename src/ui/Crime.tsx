import type { MgHud } from '../crime/minigames';
import { pickWire } from '../crime/minigames';
import { shopActions, type ShopHud } from './store';

/** Minigame screens (safe, lockpick, hotwire, register, skimmer), the shop, the casing bar. */

const WIRE: Record<string, string> = { red: '#d8343a', yellow: '#e8c63a', blue: '#3a7bd5', green: '#3aa55a', white: '#eeeeee', brown: '#8a5a30' };

export function MinigameView({ m }: { m: MgHud }) {
  return (
    <div class="mg">
      <h2>{m.title}</h2>
      <div class="mg-body">
        {m.kind === 'safe' && <Safe m={m} />}
        {m.kind === 'lockpick' && <Pick m={m} />}
        {m.kind === 'hotwire' && <Wires m={m} />}
        {m.kind === 'register' && <Register m={m} />}
        {m.kind === 'skimmer' && <Skimmer m={m} />}
      </div>
      <div class="mg-msg">{m.msg}</div>
      <div class="mg-hint">{m.hint}</div>
    </div>
  );
}

function Safe({ m }: { m: Extract<MgHud, { kind: 'safe' }> }) {
  const ticks = [];
  for (let i = 0; i < 100; i++) {
    const a = (i / 100) * Math.PI * 2 - Math.PI / 2;
    const long = i % 5 === 0;
    const r0 = long ? 96 : 102, r1 = 110;
    ticks.push(<line key={i} x1={Math.cos(a) * r0} y1={Math.sin(a) * r0} x2={Math.cos(a) * r1} y2={Math.sin(a) * r1} stroke="#cfd3da" stroke-width={long ? 2 : 1} />);
    if (i % 10 === 0)
      ticks.push(
        <text key={`t${i}`} x={Math.cos(a) * 82} y={Math.sin(a) * 82 + 5} text-anchor="middle" fill="#e8e2d4" font-size="14">
          {i}
        </text>,
      );
  }
  return (
    <div class="mg-safe">
      <svg viewBox="-130 -135 260 265" width="260" height="265">
        <polygon points="-8,-130 8,-130 0,-114" fill="#ffd34d" />
        <circle r="118" fill="#2a2e35" stroke="#555b66" stroke-width="4" />
        <g transform={`rotate(${-m.dial * 3.6})`}>
          {ticks}
          <circle r="40" fill="#3a3f48" stroke="#22252b" stroke-width="3" />
          <rect x="-6" y="-40" width="12" height="30" rx="3" fill="#565c66" />
        </g>
      </svg>
      <div class="mg-side">
        <div class="mg-combo">
          {Array.from({ length: m.n }, (_, i) => (
            <span key={i} class={i < m.set.length ? 'on' : ''}>
              {i < m.set.length ? m.set[i] : '··'}
            </span>
          ))}
        </div>
        <div class="mg-dir">Turn {m.dir > 0 ? 'right ⟳ (D)' : 'left ⟲ (A)'}</div>
        <div class="mg-listen">
          <span>Listen</span>
          <i style={{ width: `${m.ping * 100}%` }} />
        </div>
        <div class="mg-now">{Math.round(m.dial) % 100}</div>
      </div>
    </div>
  );
}

function Pick({ m }: { m: Extract<MgHud, { kind: 'lockpick' }> }) {
  const sx = m.shake ? (Math.random() - 0.5) * 4 * m.shake : 0;
  const t = (m.angle * Math.PI) / 180;
  return (
    <div class="mg-pick">
      <svg viewBox="-120 -120 240 240" width="240" height="240">
        <circle r="100" fill="#8c7a4a" stroke="#5b4e2c" stroke-width="6" />
        <g transform={`translate(${sx},0) rotate(${m.turn * 90})`}>
          <circle r="62" fill="#b39a5a" stroke="#6d5d33" stroke-width="3" />
          <path d="M -9 -30 A 14 14 0 1 1 9 -30 L 6 20 L -6 20 Z" fill="#1d1a12" />
        </g>
        <line x1="0" y1="-4" x2={Math.sin(t) * 115} y2={Math.cos(t) * 115} stroke="#c8ccd2" stroke-width="4" stroke-linecap="round" transform={`translate(${sx},0)`} />
      </svg>
      <div class="mg-side">
        <div class="mg-pins">
          Pins{' '}
          {Array.from({ length: m.pins }, (_, i) => (
            <span key={i} class={i < m.pin ? 'on' : ''} />
          ))}
        </div>
        <div class="mg-bar strain">
          <span>Strain</span>
          <i style={{ width: `${Math.min(1, m.stress) * 100}%` }} />
        </div>
        <div class="mg-picks">{m.picks} pick{m.picks === 1 ? '' : 's'} left</div>
      </div>
    </div>
  );
}

function Wires({ m }: { m: Extract<MgHud, { kind: 'hotwire' }> }) {
  const n = m.left.length;
  const y = (i: number) => 30 + i * (200 / Math.max(1, n - 1 || 1)) * (n > 1 ? (n - 1) / n : 1);
  const lx = 40, rx = 260;
  const done = new Set(m.links.map((l) => l[0]));
  const doneR = new Set(m.links.map((l) => l[1]));
  return (
    <div class={`mg-wires ${m.spark > 0.5 ? 'spark' : ''}`}>
      <svg viewBox="0 0 300 230" width="300" height="230">
        <rect x="0" y="0" width="300" height="230" rx="8" fill="#1f2228" />
        {m.links.map(([a, b]) => (
          <path key={`${a}-${b}`} d={`M ${lx} ${y(a)} C 150 ${y(a)}, 150 ${y(b)}, ${rx} ${y(b)}`} stroke={WIRE[m.left[a]]} stroke-width="6" fill="none" />
        ))}
        {m.left.map((c, i) => (
          <g key={`l${i}`} onClick={() => pickWire(0, i)} style={{ cursor: 'pointer' }}>
            <rect x={lx - 34} y={y(i) - 10} width="34" height="20" rx="4" fill={WIRE[c]} stroke={m.sel === i ? '#fff' : m.side === 0 && m.cur === i ? '#ffd34d' : '#000'} stroke-width={m.sel === i || (m.side === 0 && m.cur === i) ? 3 : 1} opacity={done.has(i) ? 0.55 : 1} />
          </g>
        ))}
        {m.right.map((c, i) => (
          <g key={`r${i}`} onClick={() => pickWire(1, i)} style={{ cursor: 'pointer' }}>
            <circle cx={rx + 12} cy={y(i)} r="11" fill="#3a3f48" stroke={m.side === 1 && m.cur === i ? '#ffd34d' : WIRE[c]} stroke-width="4" opacity={doneR.has(i) ? 0.55 : 1} />
          </g>
        ))}
      </svg>
      <div class="mg-bar time">
        <span>{m.time.toFixed(1)} s</span>
        <i style={{ width: `${(m.time / m.total) * 100}%` }} />
      </div>
    </div>
  );
}

function Register({ m }: { m: Extract<MgHud, { kind: 'register' }> }) {
  return (
    <div class="mg-register">
      <div class="mg-cash">
        ${m.got} <small>/ ${m.total}</small>
      </div>
      <div class="mg-bar fill">
        <i style={{ width: `${m.total ? (m.got / m.total) * 100 : 0}%` }} />
      </div>
      <div class={`mg-dye ${m.dye ? 'show' : ''}`}>DYE PACK · LET GO</div>
      {m.dyed && <div class="mg-dyed">A dye pack is in the bag…</div>}
    </div>
  );
}

function Skimmer({ m }: { m: Extract<MgHud, { kind: 'skimmer' }> }) {
  return (
    <div class="mg-skim">
      <div class="mg-track">
        <b style={{ left: `${m.zone[0] * 100}%`, width: `${(m.zone[1] - m.zone[0]) * 100}%` }} />
        <i style={{ left: `${m.pos * 100}%` }} />
      </div>
      <div class="mg-pins">
        {['Line up', 'Press on', 'Seal'].map((t, i) => (
          <span key={t} class={i < m.stage ? 'on' : ''} title={t} />
        ))}
        {m.miss > 0 && <em> {m.miss} fumble{m.miss > 1 ? 's' : ''}</em>}
      </div>
    </div>
  );
}

const TAB_LABEL = { sell: 'Sell', buy: 'Buy', mods: 'Attachments' } as const;

export function ShopView({ s }: { s: ShopHud }) {
  const list = s.tab === 'sell' ? s.sell : s.tab === 'mods' ? s.mods : s.buy;
  return (
    <div class="shop">
      <div class="shop-head">
        <h2>{s.title}</h2>
        <span class="shop-cash">${s.cash.toLocaleString()}</span>
        <button class="shop-x" onClick={() => shopActions.close()}>
          ✕
        </button>
      </div>
      <p>{s.sub}</p>
      {s.tabs.length > 1 && (
        <div class="shop-tabs">
          {s.tabs.map((t) => (
            <button key={t} class={s.tab === t ? 'on' : ''} onClick={() => shopActions.tab(t)}>
              {TAB_LABEL[t]}
            </button>
          ))}
        </div>
      )}
      <div class="shop-list">
        {list.length === 0 && <div class="shop-empty">{s.tab === 'sell' ? 'Nothing they want.' : 'Nothing for sale.'}</div>}
        {list.map((l) => (
          <div class="shop-row" key={l.id} title={l.desc}>
            {l.icon && <img class="ic" src={`${import.meta.env.BASE_URL}assets/sprites/${l.icon}.png`} onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />}
            <span class="n">{l.name}</span>
            <span class="q">{s.tab === 'sell' ? `×${l.qty}` : l.note !== undefined ? l.note : l.qty ? `have ${l.qty}` : ''}</span>
            <span class="p">${l.price.toLocaleString()}</span>
            {s.tab === 'sell' ? (
              <>
                <button onClick={() => shopActions.sell(l.id, false)}>Sell 1</button>
                {l.qty > 1 && <button onClick={() => shopActions.sell(l.id, true)}>All ${(l.price * l.qty).toLocaleString()}</button>}
              </>
            ) : (
              <button disabled={s.cash < l.price || !!l.off} onClick={() => shopActions.buy(l.id)}>
                {s.tab === 'mods' ? 'Fit' : 'Buy'}
              </button>
            )}
          </div>
        ))}
      </div>
      <div class="mg-hint">Esc to leave</div>
    </div>
  );
}

export function CasingBar({ k }: { k: number }) {
  return (
    <div class="casing">
      <span>Casing the store…</span>
      <i style={{ width: `${k * 100}%` }} />
    </div>
  );
}
