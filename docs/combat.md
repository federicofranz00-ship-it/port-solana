# Combat and weapons (Step 9)

Code: `src/combat/` (`weapons.ts` the stats table, `combat.ts` health, damage, shooting, melee and
the player's controls, `ai.ts` the gunfighter brain), `src/game/respawn.ts` (hospital and arrest),
`src/ui/Hud.tsx` (health, ammo, weapon wheel, banners). The held weapon is drawn by the rig
(`src/game/rig.ts`).

## Health

Every character has a `health` component: 100 hp and 0–100 armour. Armour soaks 70 % of a hit
until it is used up. Hits make people flinch and stagger; a bat knocks them down half the time.
At 0 hp the rig drops to the ground (`rig.die()`), the body stops colliding after a moment and is
cleared after a few minutes (sooner once out of view). Pedestrians keep their older 3-point
knockout count for fist fights, so a punch-up still ends with someone on the floor, not dead.

Gunfire from NPCs does 60 % damage to the player (about seven pistol hits from full health).
Getting run over hurts in proportion to the impact; an exploding car hurts everyone within its
blast radius.

Medkits (+50), snacks and sodas heal; an armour vest sets armour to 100. Double-click them in the
inventory to use them.

## Weapons

| Weapon | Damage | Range | Rate | Magazine | Ammo | Drive-by |
|---|---|---|---|---|---|---|
| Fists | 9 | 0.9 m | 2.5/s | | | |
| Baseball bat | 34 | 1.35 m | 1.4/s | | | |
| Knife | 42 | 1.05 m | 2.2/s | | | |
| Pistol | 26 | 45 m | 4.5/s | 15 | 9 mm | yes |
| SMG | 17 | 35 m | 13/s auto | 30 | 9 mm | yes |
| Pump shotgun | 8 × 15 | 20 m | 1.15/s | 6 | shells | |
| Assault rifle | 32 | 75 m | 9/s auto | 30 | rifle | |

Guns are hitscan: a ray from the muzzle against walls, cars and people. Damage falls off past
55 % of the range. Each shot draws a tracer, a muzzle flash, a synthesized gunshot (heard
hundreds of metres away) and a hit effect: blood, a spark and a bullet hole on walls, dents and
smashed glass on cars. A shot near a wheel pops the tyre; a shot through the cabin may hit the
driver; enough hits set the engine on fire and the car explodes.

**Aim cone.** Hold the right mouse button to aim. The cone shows where shots can land: narrow
when aimed and still, wider from the hip, wider while moving, and it blooms with every shot and
settles back. Crouching tightens it.

**Ammo** comes from the inventory (`ammo_9mm`, `ammo_shells`, `ammo_rifle`). Weapons reload by
themselves when the magazine runs dry; `R` reloads early.

**Cover.** Crouch (`C`) next to a wall or a car and most rounds aimed at you hit the cover
instead (78 %).

**Drive-by.** In a car, hold right mouse and click to shoot a pistol or SMG out of a side window.
You cannot shoot through your own windscreen: the cone turns red near the bonnet.

## Controls

- Right mouse: aim; click: shoot, punch or swing.
- Hold `F` (gamepad LB): weapon wheel, time slows to a quarter; point at a slot and let go.
- `1`–`7`: quick select; the mouse wheel cycles weapons while aiming.
- `R` (pad RB): reload.
- `F7` (debug): every weapon, 120 of each ammo and full armour.

## NPCs

About 7 % of brave pedestrians carry a pistol. If they see a crime, or you hurt them, they may
fight back with the shared gunfighter brain (`ai.ts`): keep a preferred range, strafe, crouch to
reload, wait a reaction delay before the first shot, then fire bursts with an aim error that grows
with distance and with how fast you move. Without a line of sight they head for where they last
saw you. They give up and run when badly hurt or when you are far away. Police and SWAT use the
same brain in Step 10.

Hurting people with weapons is a crime that witnesses react to (shooting, assault, murder).
Walking up to a body lets you search it for a wallet and, if they had one, their pistol.

## Death

When the player dies: the screen shows **Hospitalized**, then you wake up outside the nearest
clinic with full health. The hospital bill takes up to $500 of the cash you carry. Arrests
(Step 10) work the same way at the police station: weapons and ammo are confiscated and there is
a fine of up to $1000, unless you gave yourself up.
