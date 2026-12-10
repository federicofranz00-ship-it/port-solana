import { useEffect, useState } from 'preact/hooks';
import { atmActions, outfitActions, type OutfitHud } from './store';

/** Cash and bank under the clock, the ATM screen, the clothing store, the autosave mark. */

const fmt = (n: number) => `$${Math.floor(n).toLocaleString()}`;

export function Money({ m }: { m: { cash: number; bank: number } }) {
  return (
    <div class="money">
      <b>{fmt(m.cash)}</b>
      <span>bank {fmt(m.bank)}</span>
    </div>
  );
}

export function AtmView({ a }: { a: { bank: number; cash: number } }) {
  return (
    <div class="shop atm">
      <div class="shop-head">
        <h2>ATM</h2>
        <button class="shop-x" onClick={() => atmActions.close()}>
          ✕
        </button>
      </div>
      <div class="atm-bal">
        <div>
          <span>Bank balance</span>
          <b>{fmt(a.bank)}</b>
        </div>
        <div>
          <span>Cash on you</span>
          <b class="cash">{fmt(a.cash)}</b>
        </div>
      </div>
      <p>Money in the bank is safe: the hospital and the police only take the cash you carry.</p>
      <div class="atm-row">
        <span>Deposit</span>
        {[100, 500, 1000].map((n) => (
          <button key={n} disabled={a.cash < n} onClick={() => atmActions.deposit(n)}>
            {fmt(n)}
          </button>
        ))}
        <button disabled={a.cash <= 0} onClick={() => atmActions.deposit(0)}>
          All
        </button>
      </div>
      <div class="atm-row">
        <span>Withdraw</span>
        {[100, 500, 1000, 5000].map((n) => (
          <button key={n} disabled={a.bank < n} onClick={() => atmActions.withdraw(n)}>
            {fmt(n)}
          </button>
        ))}
      </div>
      <div class="mg-hint">Esc to leave</div>
    </div>
  );
}

export function OutfitView({ o }: { o: OutfitHud }) {
  return (
    <div class="shop outfit">
      <div class="shop-head">
        <h2>Clothing store</h2>
        <span class="shop-cash">{fmt(o.cash)}</span>
        <button class="shop-x" onClick={() => outfitActions.close()}>
          ✕
        </button>
      </div>
      <p>Try things on: you see them on yourself. Pay for what you changed, or Esc to put it all back.</p>
      {o.rows.map((r) => (
        <div class="shop-row" key={r.key}>
          <span class="n">{r.label}</span>
          <button onClick={() => outfitActions.cycle(r.key, -1)}>◀</button>
          <span class="v">
            {r.key === 'pants' ? <i class="swatch" style={{ background: r.value }} /> : r.value}
          </span>
          <button onClick={() => outfitActions.cycle(r.key, 1)}>▶</button>
          <span class="p">{r.changed ? fmt(r.price) : ''}</span>
        </div>
      ))}
      <div class="outfit-foot">
        <span>Total {fmt(o.total)}</span>
        <button disabled={o.total > o.cash} onClick={() => outfitActions.buy()}>
          {o.total > 0 ? 'Buy' : 'Done'}
        </button>
      </div>
    </div>
  );
}

/** A small "Saved" that fades out after an autosave. */
export function SavedMark({ at }: { at: number }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!at) return;
    setShow(true);
    const id = setTimeout(() => setShow(false), 2500);
    return () => clearTimeout(id);
  }, [at]);
  return show ? <div class="saved">Saved</div> : null;
}
