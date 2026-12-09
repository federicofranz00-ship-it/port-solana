# Pedestrians and NPC life (Step 8)

Code: `src/peds/` (`peds.ts` brains, `navgraph.ts` sidewalk graph, `interiorLife.ts` people inside
buildings, `clock.ts` time of day). The NPC body, rig and steering stay in `src/game/npc.ts`
(mode `ped` means "steer toward the velocity the Peds brain sets").

## Time of day

`Clock` starts at 09:30 and runs one game minute per real second (a day is 24 real minutes). The
HUD shows it above the minimap. Schedules, shop hours and who is home asleep read it; Step 15 will
hang the light cycle on it. Debug: `game.peds.clock.minutes = 23 * 60`.

## Sidewalk graph

`PedGraph` is built once from the map data:

- **Sidewalk chains** along both sides of every road at `halfWidth + sidewalk × 0.45`, a node
  every ~6.5 m, joined round corners with Bézier arcs, and a ring round each roundabout.
- **Crossings**: zebra crossings at signalled junctions (landing nodes at the zebra's ends,
  `Crossing { node, key, signal }`); unsignalled crossings at other junctions and dead ends.
- **Bus shelters**: the walking line steps round them (detour nodes at the kerb).
- **Doors**: every building door (`front`, `back`, `garage`) gets a node linked to the nearest
  sidewalk node that is not blocked by a building or a road centre line.
- **Bus stops**: a waiting spot and facing per stop.

`route(a, b)` is A* with a binary heap. Crossings cost extra (+6 signalled, +10 plain) so people
prefer to stay on their side.

## Walking

People (the player too) are drawn 1.3× life size (`HUMAN_SCALE` in `src/engine/units.ts`) so they read next to cars from the top-down camera; their collision circle is 0.32 m (`CHAR_RADIUS`), which still fits the narrowest 0.95 m doors.

`goTo(ped, target, then)` routes over the graph with straight first and last legs. Each person
keeps a lateral offset on the sidewalk, steps aside for anyone just ahead (people and the player),
and side-steps when stuck. After 7 s stuck out of view they are put on their next node, and after
16 s out of view they are removed.

At a crossing they wait at the kerb:

- **Signalled crossings** use `signals.pedWalk(node, key)`: walk while the crossed road's traffic
  stage is red and more than 5 s of the phase remain. Brave, impatient people jaywalk after 12 s
  if no car will reach the crossing within 7 s.
- **Unsignalled crossings** wait for a gap (no car within 6 m, none arriving within 5 s).

## Who is on the street

About `26 × hour factor × traffic density` people are kept around the player. They appear on a
sidewalk 26–78 m away and out of view, or step out of a building door (fading in, even in view),
and are removed beyond 105 m out of view. Each one heads for a building the hour suggests
(work in the morning, errands, lunch at noon, home or the bar in the evening, home at night),
walks there and goes in through the door (fading out).

Street jobs:

| Job | What they do |
| --- | --- |
| Joggers | Run between far-off sidewalk nodes, more in the morning and evening |
| Bus riders | Wait at stops (1–3, phone in hand), board when a bus halts (`traffic.onBusStop`); 0–2 get off |
| Taxi fares | Wave at the kerb; the nearest free taxi pulls over (`traffic.requestStop`), they get in the kerb-side rear door, ride 25–60 s, and get out at a kerb further on |
| Drivers | Private cars sometimes pull over (`traffic.kerbAhead`); the driver gets out and the car is parked (`traffic.park`) |
| Car owners | Walk to a kerb-parked car, open the door, get in, and pull out into traffic (`traffic.adopt`) |
| Deliveries | A van parks with hazards on by a shop (7:00–18:30); the driver carries 2–4 boxes in, then drives off |
| Gardeners | Crouch and work at 2–4 spots in front of a house (8:00–17:00) |
| Road works | A coned-off dug-up patch on the sidewalk with a worker digging and one watching (7:00–17:30) |

Traffic drivers who bailed out of their car (Step 7) are taken over as walkers once they calm
down.

### Getting in and out of cars

NPCs use the player's door animation: walk to the door point, open it (`doorGoal`), slide into
the seat while fading out, `seatNpc`, close the door. Getting out runs it backwards. If the player
takes a car its owner is walking to, the owner fights back or flees and reports it.

## People inside

`InteriorLife` fills every interior the moment it is built (the player is within 26 m), placed
by the furniture and the hour, at most 7 per floor and 40 in all:

- **Shops** (7:00–23:00, gas stations all night): clerks behind the counter, shoppers at shelves
- **Restaurants** (10:30–23:30): cooks at the stoves, diners at tables, a waiter
- **Bars** (16:00–3:00): bartender, drinkers on stools and at tables, pool players
- **Homes and hotels**: asleep in bed at night (22:30–6:30); otherwise cooking, on the sofa or at
  the table (more in the evening); hotel front desk
- **Offices** (8:00–18:30): receptionist, desk workers, meetings
- **Clinics** (8:00–20:00): receptionist, waiting patients, someone on the exam bed
- **Workshops, warehouses, garages** (7:00–18:00): workers at benches and racks

Sitting and lying people have their body switched off and are placed exactly. Occupants are
drawn only while the player is inside that building (or once they have run outside). Each
interior is refilled every game hour while the player is not in it.

## Reactions

`peds.crime(kind, p, severity, victim?)` is how anything tells bystanders a crime happened.
Anyone calm within the radius (12 m threat, 22 m assault, 32 m carjack or hit-and-run, 60 m
gunfire) with a clear line of sight (ray cast against static geometry) reacts, by personality
(brave, nosy, dutiful):

- **Call the police**: a phone icon with a progress ring over their head; after 6–9 s
  `onPoliceCalled(p, kind)` fires and "A witness called the police" shows. Knocking the caller
  down, punching them or aiming at them stops the call. Step 10 hooks the wanted level onto
  `onPoliceCalled` (and `peds.reports`).
- **Film**: hold the phone up and keep 6–13 m away.
- **Fight back**: brave people when the player is unarmed; they punch, and three hits within 6 s
  knock the player down.
- **Flee**: run from the threat for 6–10 s; panic spreads to calm people within 6 m. Some call
  the police once they are safe.
- **Inside**: people at work or at home duck and stay put, and may call.

Current hooks: punches (`systems.ts` → `peds.punched`), cars hitting people
(`vehicles/manager.ts` → `peds.hitByCar`; a crime if the player was driving), carjacking (the
boarding phase turning to `jack`), smashing a car window (`boarding.breakIn`), and threats.
Step 9 adds gunfire.

Each person has 3 hp: punches take 1, a car 1.5–3. At 0 they are knocked out for 8–14 s, then get
up and run.

## Mugging

Hold **right mouse** (aim) at someone within 8 m: they put their hands up (almost always if the
player has a weapon, otherwise by bravery; brave ones fight or run). Within 1.9 m **E** takes
their wallet (`wallet` item, worth $85, stacks to 5). They run once the player lowers the aim or
the wallet is gone.

## Debug

- F3 shows `n people (m inside)`.
- `game.peds.describe()` lists every person's job, act and goal.
- `game.peds.crime('test', [x, y], 2)` triggers a reaction.
