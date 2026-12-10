# Robberies, minigames and the underworld (Step 11)

Code: `src/crime/crime.ts` (stores, hold-ups, cameras, casing, safes, ATMs, pawn shops, the fence),
`src/crime/minigames.ts` (the five minigames, their sounds and gamepad rumble),
`src/crime/stores.ts` (store kinds), `src/ui/Crime.tsx` (minigame, shop and casing screens).

## Stores

The mini-market, the gas station store and the gun shop are hand-made. The ~270 generic stores
are split by their id: about 55 % corner stores, 25 % liquor stores, 11 % clothing stores (Step 12)
and 9 % pawn shops. Corner, liquor and gas station stores and the gun shop can be held up; they
always have a safe in the back (office, else the storeroom). Pawn shops have glass display cases
and a gun rack instead of aisles. Counters stand a metre off the wall so the clerk is behind them.

## The hold-up

Aim a gun at the clerk behind the counter (within 8 m, line of sight). What the clerk does:

| Clerk | Chance | What happens |
|---|---|---|
| Complies | most of the time | Hands up; the register opens after 1.5 s. |
| Stalls | 30 % | "The drawer sticks…": 3–8 s, which only run down while you keep the gun on them. Lower it for 3 s and they press the alarm. |
| Silent alarm | 30 % + up to 35 % for brave clerks (gas stations 45 %) | Pressed 1–7 s in. The police hear of it 18–30 s later, whatever the cameras saw. You only notice if you cased the store. |
| Fights back | armed clerks only: 25–75 % by bravery; gun shop 70 % | Reaches under the counter for a shotgun (or pistol) and shoots. |

The gun shop clerk is always armed; elsewhere about one clerk in five keeps a gun under the
counter (three in five the day after a robbery). Robbing the same store again within a game day
(24 real minutes) finds the register nearly empty and the alarm pressed at once.

**Register** (`E` at the counter once it is open): hold `E` to stuff the notes in the bag
($250–600 corner stores, $350–800 liquor, $200–500 gas, $500–1100 gun shop). One or two dye
packs come up on the way: let go of `E` while "DYE PACK" flashes, or it goes in the bag and bursts
2.5 s later, ruining half the cash. `Q` or `Esc` leaves with what you have. With the clerk gone
(fled or dead) the register can be forced open (hold `E` 3 s, 1.2 s with a crowbar).

**Safe** (back office or storeroom, usually behind a locked door): `E` starts the safe-cracking
minigame; with a cordless drill, hold `Q` for 9 s instead (loud: it counts as a robbery for
anyone who hears it). Inside: $700–2300 in notes (gun shop more), sometimes a cash stack, a
watch, ring or necklace; in the gun shop a pistol, ammo and maybe a bag of cash. The safe opens
as a container: drag the loot to pockets or bag (or leave it and come back). It is restocked
two game days later.

**Loot** is loose notes (`Cash`, $1 each, any amount in one cell) and items, in pockets and the
bag; carry them to a car's trunk like anything else.

## Cameras

Each store has 2–3 cameras in the corners of the sales floor and one in the safe's room: small
dark boxes with a blinking red light. A crime inside the store is reported 6 s later if a working
camera sees it (14 m, 115° view, line of sight). Shoot a camera (a bullet passing within ~0.3 m)
to break it, and footage the broken cameras had not sent yet is never reported: shoot them out
fast. Bars, restaurants, hotels and clinics keep the old rule (anything inside is on camera).

## Casing

Walk around a store for 6 s without aiming (a bar under the location fills): you learn the
cameras, the ways out (and which are locked), where the safe is, whether the clerk is armed today,
and that there is a silent alarm. From then on the cameras show their view cones, exits are
ringed (green open, amber locked), the safe is outlined, and you see when the clerk presses the
alarm.

## Minigames

All five run in the game loop; the player stands still and cannot shoot while one is open.
`Esc` stops any of them.

- **Safe cracking**: a 0–99 dial and a three-number combination, turned right, left, right.
  `A`/`D` turn (slowly at first, faster the longer you hold), the mouse wheel moves one number. Every
  number ticks; the right one, turned the right way *slowly* (under 14 numbers a second), gives a
  loud click, a flash on the "Listen" meter and a gamepad rumble. `E` sets the number; a wrong one
  resets the dial.
- **Lockpicking** (locked car doors, and locked doors of buildings): `A`/`D` move the pick, hold
  `E` to turn the lock. On a pin's sweet spot the lock turns all the way and the pin sets; off it the
  lock stops part way and the pick strains (it shakes and rumbles). Strain too long and the pick
  snaps (one used up). Cars have 2 pins (bikes 1), houses 2, store back doors 3; sports and super
  cars and store doors have smaller sweet spots. A crowbar pries a door open instead (2 s, loud,
  reported as a break-in).
- **Hotwiring**: a parked car has no keys. Once inside, press `W`: join each wire to the terminal of
  the same colour (click the wire, then the terminal; or `W`/`S` and `E`) within 10 s (bikes 3
  wires, 8 s). A wrong join sparks, costs 1.5 s and has a 25 % chance of setting off the alarm;
  running out of time sets it off half the time. Cars that had their engine running when you got
  in (carjacked) and cars you hotwired once start normally.
- **Register**: above.
- **ATM skimmer**: at an ATM (`Q`) with a skimmer, press `E` when the sliding marker is over the
  card slot, three times (the slot narrows each time). Each fumble makes a noise anyone nearby may
  report; four fumbles and you give up. The skimmer then copies cards: about one every 25 s
  by day, one a minute at night, up to 14. `Q` again takes it back with the cloned cards. The bank
  finds a skimmer now and then (on average after 15 minutes) and it is lost.

## ATMs, pawn shops and the fence

ATMs stand on the front wall of about half the corner, liquor and gas station stores (`$` on the
full map). `E` opens the bank (see `docs/economy.md`).

**Pawn shops** (`P` on the map): talk at the counter while the clerk is in (7:00–23:00). They pay
40 % of an item's value for jewellery and electronics, 25 % for guns, 30 % for tools, and sell
lockpicks, crowbars, bolt cutters, drills, toolboxes, jerry cans and first aid kits. They will not
deal with you while you are wanted.

**The fence** (`F` on the map) stands behind a warehouse, day and night. Pays 60 % for jewellery
and electronics, 35 % for guns, $70 for each cloned card, no questions asked; sells skimmers
($450), lockpicks, drills and crowbars.

Buying pays with the smallest notes first; the change comes back as loose notes.

## Police

New crimes: `robbery` (30 heat, "an armed robbery") and `tampering` (4, "somebody tampering with an
ATM"). A robbery is reported by an officer who sees it, a witness who phones it in, the cameras,
or the silent alarm.

## Console

`game.crime.atms`, `game.crime['stores'].get('b1')` (store state: `cash`, `register`, `cams`,
`cased`, `hold`), `game.crime.games.active` (the open minigame).
