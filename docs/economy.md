# Money, shops, the safehouse and saving (Step 12)

Code: `src/economy/economy.ts` (bank, ATMs, clothing store, safehouse, garage, sleeping, save and
load), `src/economy/save.ts` (IndexedDB), `src/economy/home.ts` (which building is the safehouse),
`src/ui/Economy.tsx` (money HUD, ATM and clothing screens). Gun shop and corner store purchases use
the shop screen from Step 11 (`src/crime/crime.ts`). Car customization is not built yet.

## Cash and the bank

Cash is the loose notes you carry (`Cash`, plus cash stacks, wallets and cash bags). It shows on
the right under the title, with the bank balance under it. The bank is a number kept by the game.

**ATMs** (`$` on the full map): `E` → "Use the ATM". Deposit $100, $500, $1,000 or all of it;
withdraw $100–$5,000. Withdrawn notes go to pockets, then the bag (whatever does not fit stays in
the bank). The hospital bill and the police fine only take the cash you carry, so bank your money
before trouble. Shops take cash only: withdraw before you buy.

## Shops

| Shop | Where | Sells |
|---|---|---|
| Gun shop (`b2`) | counter, while the clerk is in | pistol $650, SMG $1,900, pump shotgun $1,100, assault rifle $2,600, knife $60, bat $40, 9 mm ×30 $45, shells ×12 $40, rifle rounds ×30 $90, body armour $350, first aid kit $90 |
| Corner, liquor and gas station stores | counter | snack bar $3, soda $2, first aid kit $90 |
| Clothing stores (about 1 store in 9) | counter | clothes (below) |
| Pawn shops, the fence | counter / behind a warehouse | see `docs/robbery.md` |

The gun shop and pawn shops will not serve you while you are wanted. The buy offer is hidden
while you aim (aiming at the clerk is a hold-up). A pack is all or nothing: if it does not fit in
your pockets and bag, you are not charged.

## Clothing store

`E` at the counter: "Clothing store: try things on". Four rows, each with ◀ ▶:

- **Top** (torso and arms), **Hair and hat** (head), **Shoes** (feet): taken from any of the people
  in the game (your own, hoodie, tourist, elder, suit, jogger, clerk, delivery, worker, gardener,
  chef). The character rig swaps those sprites (`CharacterRig.setOutfit`).
- **Trousers**: one of ten colours.

You see the change on yourself at once. Prices: top $120, head $60, trousers $50, shoes $80, only
for the slots you changed. **Buy** pays and keeps them; `Esc` (or walking off) puts everything back.

## The safehouse

The lock-up garage nearest the start point is yours (`H` on the map, green). Its office is a
bedroom and its garage floor is cleared, with up to three parking bays facing the roller door. Its
doors are never locked to you, and nobody else is inside.

- **Bed**: `E` → "Sleep and save" (not while wanted). Sleeps to 08:00 when that is 2–12 hours away,
  otherwise 8 hours; heals you fully; saves the game.
- **Garage**: drive a car in, stop on a free bay and get out: "*Car* stored in the garage." Stored
  cars are yours (no hotwiring) and keep their colour, engine damage and trunk
  contents. Drive one out and the bay is free again; a car that burns is gone. Cars stored in the
  garage are put back whenever you come within 90 m.
- No respray at your own door.

## Saving

One save slot in the browser's IndexedDB (`project-americas` → `saves` → `slot1`). What is saved:
where you are, health and armour, the weapon in hand, the time of day, the bank, pockets and bag,
your clothes, and the cars in the garage. Not saved: the wanted level (a loaded game is never
wanted), stores robbed, cars parked on the street, people.

- **Sleeping** in the safehouse saves.
- **Autosave** every 2 minutes while you are on foot, not wanted and no screen is open (a small
  "Saved" under the money).
- **Pause menu** (`Esc`/`P`): Save (not while driving), Load, New game (asks, then deletes the
  save and restarts).
- At start, the save is loaded if there is one ("Game loaded (saved …)"); otherwise a new game
  begins where it always did, with a hint about the safehouse.

## Pay-and-spray

Respraying at a garage or workshop door ($250 cash) still loses the police if they do not see you
do it, and now also clears any heat left over when you are not wanted.

## Console

`game.economy.bank`, `game.economy.outfit`, `game.economy.home` (building, bed, bays and stored
cars), `game.economy.save(true)`, `game.economy.load(true)`.
