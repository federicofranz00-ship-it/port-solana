import type { WeaponDef, WeaponId } from './weapons';

/**
 * Gun attachments, sold at the gun shop and fitted to the player's own guns: a suppressor, an
 * extended magazine, a scope (red dot on handguns and SMGs) and a grip. Each changes the gun's
 * stats (see `withMods`); a suppressed shot is quiet, has no flash and is heard only close by.
 */
export type ModId = 'suppressor' | 'ext_mag' | 'scope' | 'grip';

export interface ModDef {
  name: string;
  desc: string;
  /** Which guns take it, and what it costs for each. */
  fits: Partial<Record<WeaponId, number>>;
}

export const MODS: Record<ModId, ModDef> = {
  suppressor: { name: 'Suppressor', desc: 'Muffles the shot: no muzzle flash, heard only close by, so far fewer people call it in. A little less punch and reach.', fits: { pistol: 450, smg: 700, rifle: 950 } },
  ext_mag: { name: 'Extended magazine', desc: 'About 60 % more rounds before a reload.', fits: { pistol: 220, smg: 380, shotgun: 300, rifle: 450 } },
  scope: { name: 'Scope', desc: 'Red dot (pistol, SMG) or a 4x scope (rifle): much tighter aim and longer reach.', fits: { pistol: 260, smg: 420, rifle: 800 } },
  grip: { name: 'Grip', desc: 'Less kick, and the spread grows slower while you keep firing.', fits: { smg: 300, shotgun: 280, rifle: 350 } },
};

export const MOD_ORDER: ModId[] = ['suppressor', 'ext_mag', 'scope', 'grip'];

/** The sprite that pictures this attachment for this gun (shop list, HUD). */
export function modIcon(w: WeaponId, m: ModId): string {
  if (m === 'suppressor') return 'att_suppressor';
  if (m === 'scope') return w === 'rifle' ? 'att_scope' : 'att_reddot';
  if (m === 'grip') return 'att_grip';
  return w === 'shotgun' ? 'att_shell_carrier' : w === 'rifle' ? 'att_mag_rifle' : 'att_mag_ext';
}

/** Attachments fitted to the player's guns (saved with the game). */
export const fitted: Partial<Record<WeaponId, ModId[]>> = {};

export function hasMod(w: WeaponId, m: ModId): boolean {
  return !!fitted[w]?.includes(m);
}

export function fit(w: WeaponId, m: ModId): void {
  const l = (fitted[w] ??= []);
  if (!l.includes(m)) l.push(m);
}

const cache = new Map<string, WeaponDef>();

/** The gun's stats with these attachments fitted. */
export function withMods(def: WeaponDef, mods: ModId[] | undefined): WeaponDef {
  if (!mods?.length || def.melee) return def;
  const key = `${def.id}:${[...mods].sort().join(',')}`;
  let d = cache.get(key);
  if (d) return d;
  d = { ...def, snd: { ...def.snd } };
  if (mods.includes('suppressor')) {
    d.suppressed = true;
    d.damage *= 0.92;
    d.range *= 0.9;
    d.snd = { f: def.snd.f * 1.7, body: def.snd.body * 0.2, len: def.snd.len * 0.45 };
  }
  if (mods.includes('ext_mag')) d.mag = Math.round(def.mag * 1.6);
  if (mods.includes('scope')) {
    d.spread *= 0.5;
    d.hipSpread *= 0.8;
    d.range *= 1.3;
  }
  if (mods.includes('grip')) {
    d.kick *= 0.5;
    d.bloom *= 0.6;
    d.maxBloom *= 0.75;
  }
  cache.set(key, d);
  return d;
}
