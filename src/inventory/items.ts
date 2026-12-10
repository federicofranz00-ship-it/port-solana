/**
 * Item definitions. Size is in grid cells (one cell is about a hand's width), weight in kg,
 * value in dollars (what a fence pays). `stack` lets several fit in one cell group (ammo, cash).
 * `icon` is a sprite id from the art pipeline; the UI falls back to a coloured tile with a glyph.
 */

export type ItemKind = 'cash' | 'valuable' | 'electronics' | 'weapon' | 'ammo' | 'tool' | 'consumable';

export interface ItemDef {
  id: string;
  name: string;
  kind: ItemKind;
  w: number;
  h: number;
  weight: number;
  value: number;
  stack?: number;
  /** Ammo this weapon uses / the ammo type this box is. */
  ammo?: string;
  desc: string;
  icon: string;
}

const def = (d: Omit<ItemDef, 'icon'> & { icon?: string }): ItemDef => ({ icon: `itm_${d.id}`, ...d });

export const ITEMS: Record<string, ItemDef> = Object.fromEntries(
  [
    // money
    def({ id: 'cash', name: 'Cash', kind: 'cash', w: 1, h: 1, weight: 0.001, value: 1, stack: 20000, desc: 'Loose notes. Every dollar counts.' }),
    def({ id: 'cash_stack', name: 'Cash stack', kind: 'cash', w: 1, h: 1, weight: 0.1, value: 500, stack: 10, desc: 'A banded stack of twenties.' }),
    def({ id: 'wallet', name: 'Wallet', kind: 'cash', w: 1, h: 1, weight: 0.15, value: 85, stack: 5, desc: "Somebody's wallet: a few notes and cards that will be cancelled by tonight." }),
    def({ id: 'cash_bag', name: 'Bag of cash', kind: 'cash', w: 2, h: 2, weight: 4, value: 6000, desc: 'A canvas bank bag stuffed with notes.' }),
    def({ id: 'gold_bar', name: 'Gold bar', kind: 'valuable', w: 2, h: 1, weight: 12.4, value: 14000, desc: 'Heavy. Very heavy.' }),
    // jewellery
    def({ id: 'necklace', name: 'Diamond necklace', kind: 'valuable', w: 1, h: 1, weight: 0.1, value: 3200, desc: 'Sparkles even in the dark.' }),
    def({ id: 'watch', name: 'Luxury watch', kind: 'valuable', w: 1, h: 1, weight: 0.15, value: 1400, stack: 3, desc: 'Automatic movement, sapphire glass.' }),
    def({ id: 'ring', name: 'Gold ring', kind: 'valuable', w: 1, h: 1, weight: 0.02, value: 450, stack: 5, desc: 'Somebody is missing this.' }),
    def({ id: 'jewelry_box', name: 'Jewellery box', kind: 'valuable', w: 2, h: 1, weight: 1.2, value: 2600, desc: 'A lacquered box full of rings and chains.' }),
    // electronics
    def({ id: 'phone', name: 'Smartphone', kind: 'electronics', w: 1, h: 1, weight: 0.2, value: 280, desc: 'Locked, but it will sell.' }),
    def({ id: 'laptop', name: 'Laptop', kind: 'electronics', w: 2, h: 2, weight: 2, value: 750, desc: 'Thin, silver, warm.' }),
    def({ id: 'camera', name: 'Camera', kind: 'electronics', w: 2, h: 1, weight: 0.9, value: 520, desc: 'A mirrorless camera with a zoom lens.' }),
    def({ id: 'console', name: 'Game console', kind: 'electronics', w: 2, h: 2, weight: 3.2, value: 340, desc: 'Still in the box.' }),
    def({ id: 'tv', name: 'Flat TV', kind: 'electronics', w: 4, h: 3, weight: 14, value: 600, desc: 'Fifty-five inches. Needs two hands.' }),
    // weapons
    def({ id: 'pistol', name: 'Pistol', kind: 'weapon', w: 2, h: 1, weight: 0.9, value: 650, ammo: 'ammo_9mm', desc: 'A compact 9 mm semi-automatic.' }),
    def({ id: 'smg', name: 'SMG', kind: 'weapon', w: 3, h: 2, weight: 3, value: 1900, ammo: 'ammo_9mm', desc: 'Sprays 9 mm faster than you can count.' }),
    def({ id: 'shotgun', name: 'Pump shotgun', kind: 'weapon', w: 4, h: 1, weight: 3.4, value: 1100, ammo: 'ammo_shells', desc: 'Twelve gauge. Loud.' }),
    def({ id: 'rifle', name: 'Assault rifle', kind: 'weapon', w: 4, h: 2, weight: 3.9, value: 2600, ammo: 'ammo_rifle', desc: 'Long reach, big kick.' }),
    def({ id: 'knife', name: 'Knife', kind: 'weapon', w: 1, h: 2, weight: 0.3, value: 60, desc: 'A folding knife.' }),
    def({ id: 'bat', name: 'Baseball bat', kind: 'weapon', w: 4, h: 1, weight: 1, value: 40, desc: 'Aluminium.' }),
    // ammo
    def({ id: 'ammo_9mm', name: '9 mm rounds', kind: 'ammo', w: 1, h: 1, weight: 0.012, value: 1, stack: 60, desc: 'Fits pistols and SMGs.' }),
    def({ id: 'ammo_shells', name: 'Shotgun shells', kind: 'ammo', w: 1, h: 1, weight: 0.04, value: 2, stack: 24, desc: 'Twelve gauge buckshot.' }),
    def({ id: 'ammo_rifle', name: 'Rifle rounds', kind: 'ammo', w: 1, h: 1, weight: 0.016, value: 2, stack: 60, desc: 'For the assault rifle.' }),
    // tools
    def({ id: 'lockpick', name: 'Lockpick set', kind: 'tool', w: 1, h: 1, weight: 0.05, value: 40, stack: 5, desc: 'Opens car doors quietly. Picks snap sometimes.' }),
    def({ id: 'drill', name: 'Cordless drill', kind: 'tool', w: 2, h: 2, weight: 2.8, value: 220, desc: 'For safes and deposit boxes.' }),
    def({ id: 'crowbar', name: 'Crowbar', kind: 'tool', w: 3, h: 1, weight: 2.2, value: 25, desc: 'Persuades doors and cash drawers.' }),
    def({ id: 'bolt_cutters', name: 'Bolt cutters', kind: 'tool', w: 3, h: 1, weight: 2.6, value: 60, desc: 'Chains and padlocks.' }),
    def({ id: 'gas_can', name: 'Jerry can', kind: 'tool', w: 2, h: 2, weight: 10, value: 30, desc: 'Twenty litres of petrol.' }),
    def({ id: 'toolbox', name: 'Toolbox', kind: 'tool', w: 3, h: 2, weight: 6, value: 120, desc: 'Fixes what you broke.' }),
    def({ id: 'skimmer', name: 'ATM skimmer', kind: 'tool', w: 1, h: 1, weight: 0.2, value: 450, desc: 'Fits over an ATM card slot and copies every card. Collect it later.' }),
    def({ id: 'card_data', name: 'Cloned cards', kind: 'valuable', w: 1, h: 1, weight: 0.01, value: 70, stack: 50, desc: 'Card data from a skimmer. Only a fence will touch these.' }),
    def({ id: 'armor_vest', name: 'Body armour', kind: 'consumable', w: 2, h: 2, weight: 3.2, value: 350, desc: 'A soft vest with trauma plates. Double-click to put it on.' }),
    // consumables
    def({ id: 'medkit', name: 'First aid kit', kind: 'consumable', w: 2, h: 1, weight: 0.8, value: 70, stack: 2, desc: 'Patches you up (+50 health). Double-click to use.' }),
    def({ id: 'snack', name: 'Snack bar', kind: 'consumable', w: 1, h: 1, weight: 0.06, value: 3, stack: 6, desc: 'Peanut and caramel.' }),
    def({ id: 'soda', name: 'Soda can', kind: 'consumable', w: 1, h: 1, weight: 0.35, value: 2, stack: 4, desc: 'Lukewarm.' }),
  ].map((d) => [d.id, d]),
);

export const KIND_COLOR: Record<ItemKind, string> = {
  cash: '#3f7d46',
  valuable: '#8a6a1e',
  electronics: '#2f5b8a',
  weapon: '#6b2f2f',
  ammo: '#6b5a2f',
  tool: '#4a4f58',
  consumable: '#2f6b66',
};

export function item(id: string): ItemDef {
  const d = ITEMS[id];
  if (!d) throw new Error(`unknown item ${id}`);
  return d;
}
