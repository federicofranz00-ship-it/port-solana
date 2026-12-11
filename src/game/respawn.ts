import type { Game } from './Game';
import type { Vec } from '../map/types';
import { inventory } from '../inventory/inventory';
import { item } from '../inventory/items';
import { uiStore } from '../ui/store';
import { isWeapon } from '../combat/weapons';

/**
 * After the player dies (hospital) or is arrested (police station): a short banner, then they
 * are put outside the nearest clinic or the police station with full health. The hospital bills
 * them; an arrest takes their weapons and ammo, and a fine unless they gave themselves up.
 */
export type RespawnKind = 'hospital' | 'arrest' | 'surrender';

/** Pays from the cash items the player carries (smallest first; change comes back as loose notes). */
export function payCash(amount: number): number {
  let paid = 0;
  const stacks = [...inventory.pockets.items, ...inventory.bag.items].filter((s) => item(s.id).kind === 'cash').sort((a, b) => item(a.id).value - item(b.id).value);
  for (const s of stacks) {
    while (paid < amount && inventory.count(s.id) > 0) {
      if (inventory.use(s.id, 1) <= 0) break;
      paid += item(s.id).value;
    }
    if (paid >= amount) break;
  }
  // change, in notes
  if (paid > amount) inventory.give('cash', paid - amount);
  inventory.changed();
  return Math.min(paid, amount);
}

/** Total value of the cash items carried. */
export function cashCarried(): number {
  let v = 0;
  for (const s of [...inventory.pockets.items, ...inventory.bag.items]) if (item(s.id).kind === 'cash') v += item(s.id).value * s.qty;
  return v;
}

function placeFor(game: Game, kind: RespawnKind, from: Vec): { p: Vec; face: number } | null {
  const peds = game.peds;
  if (!peds) return null;
  const want = kind === 'hospital' ? 'clinic' : 'police';
  let best: { p: Vec; face: number } | null = null;
  let bd = Infinity;
  for (const d of peds.graph.doors) {
    if (d.kind !== 'front' || d.b.type !== want) continue;
    const dd = Math.hypot(d.out[0] - from[0], d.out[1] - from[1]);
    if (dd < bd) (bd = dd), (best = { p: d.out, face: Math.atan2(d.n[1], d.n[0]) });
  }
  return best;
}

export function respawn(game: Game, kind: RespawnKind): void {
  const { ecs } = game;
  const e = ecs.query('player', 'transform')[0];
  if (e === undefined) return;
  const t = ecs.req(e, 'transform');
  const from: Vec = [t.x, t.y];
  let sub = '';
  if (kind === 'hospital') {
    const bill = Math.min(cashCarried(), 500);
    const paid = bill > 0 ? payCash(bill) : 0;
    sub = paid > 0 ? `Hospital bill: $${paid}` : 'Treated for free (you had no cash)';
  } else {
    // weapons and ammo are confiscated
    for (const g of [inventory.pockets, inventory.bag])
      for (const s of [...g.items]) if (isWeapon(s.id) || item(s.id).kind === 'ammo') g.take(s.id, s.qty);
    inventory.changed();
    if (kind === 'arrest') {
      const fine = Math.min(cashCarried(), 1000);
      const paid = fine > 0 ? payCash(fine) : 0;
      sub = `Weapons confiscated${paid > 0 ? ` · fine $${paid}` : ''}`;
    } else sub = 'You gave yourself up · weapons confiscated, no fine';
  }
  const bd = game.vehicles?.boarding;
  if (bd?.busy) bd.eject(false);
  game.police?.clear();
  uiStore.set({ banner: { title: kind === 'hospital' ? 'Hospitalized' : 'Arrested', sub, tone: kind === 'hospital' ? 'red' : 'blue' } });
  const spot = placeFor(game, kind, from);
  window.setTimeout(() => {
    if (spot) {
      game.interiors?.exit();
      const b = ecs.req(e, 'body');
      b.setPosition({ x: spot.p[0], y: spot.p[1] });
      b.setLinearVelocity({ x: 0, y: 0 });
      t.x = t.px = spot.p[0];
      t.y = t.py = spot.p[1];
      const c = ecs.req(e, 'character');
      c.facing = c.prevFacing = spot.face;
      c.handsUp = false;
      c.level = 0;
      game.camera.snapTo(spot.p[0], spot.p[1]);
    }
    game.combat?.revivePlayer();
    window.setTimeout(() => uiStore.set({ banner: null }), 2600);
  }, 900);
}
