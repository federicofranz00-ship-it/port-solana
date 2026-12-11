import type { Building } from '../map/types';
import { hashStr } from '../map/geom';

/**
 * What kind of shop a building is. The map has one mini-market, one gas station store and one gun
 * shop (hand-made), and a few hundred generic stores: those are split, seeded by their id, into
 * corner stores, liquor stores, pawn shops and clothing stores.
 */
export type StoreKind = 'convenience' | 'liquor' | 'gas' | 'gun' | 'pawn' | 'clothing' | 'jewelry' | 'pharmacy' | 'bank' | 'fastfood' | 'electronics';

export function storeKind(b: Building): StoreKind | null {
  switch (b.type) {
    case 'minimarket':
      return 'convenience';
    case 'gas_store':
      return 'gas';
    case 'gunshop':
      return 'gun';
    case 'jewelry':
    case 'pharmacy':
    case 'bank':
    case 'fastfood':
    case 'electronics':
      return b.type;
    case 'store': {
      const h = hashStr(b.id) % 100;
      return h < 9 ? 'pawn' : h < 21 ? 'clothing' : h < 46 ? 'liquor' : 'convenience';
    }
    default:
      return null;
  }
}

/** Stores with a register and a back-room safe that can be held up. */
export function robbable(b: Building): boolean {
  const k = storeKind(b);
  return k === 'convenience' || k === 'liquor' || k === 'gas' || k === 'gun' || k === 'jewelry' || k === 'pharmacy' || k === 'bank' || k === 'fastfood' || k === 'electronics';
}

const NAME: Record<StoreKind, string> = {
  convenience: 'Corner store',
  liquor: 'Liquor store',
  gas: 'Gas station store',
  gun: 'Gun shop',
  pawn: 'Pawn shop',
  clothing: 'Clothing store',
  jewelry: 'Jewellery store',
  pharmacy: 'Pharmacy',
  bank: 'Bank',
  fastfood: 'Fast food',
  electronics: 'Electronics store',
};

export function storeName(b: Building): string | null {
  if (b.name) return b.name;
  const k = storeKind(b);
  return k ? NAME[k] : null;
}
