# Police and the wanted level (Step 10)

Code: `src/police/police.ts` (everything below), `src/ui/Hud.tsx` (stars, arrest bar, radio),
`src/game/respawn.ts` (arrest and surrender). Police stations are placed by the city generator (`src/map/gen/city/blocks.ts`).

## Heat and stars

Crimes count only when the police find out:

- **An officer sees it.** Any cop (in a car or on foot) within 50 m with a clear line of sight,
  or the helicopter's searchlight. Counts 1.2×.
- **A witness phones it in.** Pedestrians who saw it call (Step 8); the report arrives when the
  call ends. The police get the crime's position, not the player's.
- **A store camera records it.** Crimes inside stores, mini-markets, gas station stores and gun
  shops are reported 6 s later if one of the store's working cameras sees them (cameras can be shot
  out; see `docs/robbery.md`). In bars, restaurants, hotels and clinics anything inside is on
  camera.
- **A silent alarm.** A clerk being robbed may press it: the police hear 18–30 s later.

| Crime | Heat | | Crime | Heat |
|---|---|---|---|---|
| Disturbance (threat) | 3 | | Shooting someone | 22 |
| Car break-in | 4 | | Murder | 40 |
| Car theft | 6 | | Assaulting an officer | 35 |
| Assault | 7 | | Shooting an officer | 55 |
| Gunfire | 10 | | Killing an officer | 100 |
| Hit-and-run | 12 | | Carjacking | 14 |
| Armed robbery | 30 | | Tampering with an ATM | 4 |

Stars: 1★ from any heat, 2★ at 60, 3★ at 180, 4★ at 400, 5★ at 800. Getting more stars is
deliberately slow:

- **One star at a time.** Any first report gives 1★, however bad the crime. After that the level
  goes up by one star only once the heat is there *and* you have held the current level long
  enough: 20 s at 1★, 30 s at 2★, 45 s at 3★, 60 s at 4★. Even a nonstop gunfight with the
  police takes about two and a half minutes to reach 5★.
- **Repeats count less.** The same kind of crime reported again within 15 s adds only 35 % of
  its heat (killing an officer always counts in full).
- **Shooting an officer counts once per officer.** Further hits on the same officer add nothing
  until they die.

Fleeing in plain sight adds a little heat over time, enough to reach 2★ on its own but no more.

| Stars | Response |
|---|---|
| 1★ | 2 patrol cars. Officers arrest; they shoot only if you shoot at them. |
| 2★ | 3 cars. Officers shoot if you are armed or in a car. |
| 3★ | 4 cars, shotguns and SMGs, roadblocks with spike strips. Lethal force. |
| 4★ | 5 cars and a helicopter with a searchlight. |
| 5★ | 6 units, two of them SWAT vans (armour, assault rifles). |

## Seen, searching, lost

While an officer can see you, the stars stay solid and `lastKnown` follows you. Three seconds
out of sight and the stars blink: the police are **searching** a circle of 40 + 22 × stars metres
round the last known position (its centre is offset by up to a third of the radius, so it
doesn't give your exact spot away). The circle is drawn on the minimap and the full map (`M`),
dashed and flashing red and blue, and fades as the police are about to give up; police cars show
as flashing blips and the helicopter as a white dot. Cars drive to random points on the roads
inside the circle, cops on foot walk to the last position, the helicopter circles it and sweeps
the searchlight. Being seen again clears the circle; the next time they lose you, a new one is
drawn round where they last saw you.

To get away:

- **Leave the circle unseen.** Outside it the "lost" timer runs at full speed; you are clear after
  8 + 4 × stars seconds (12 s at 1★, 28 s at 5★).
- **Hide.** Inside the circle the timer still runs, slowly (a quarter of the speed in the open,
  more than half inside a building, where nobody can see you).
- **Switch cars.** The police look for the car they last saw you in. In a different car (or on
  foot after being seen in one) they recognise you only from about 11 m.
- **Respray.** Stop at a garage or workshop door and press `Q` ($250 in cash): new paint, and if
  nobody is watching, the wanted level is gone.

When they give up, units turn their sirens off and drive away; the helicopter flies off.

## Units

Patrol cars use the `police` and `policesuv` models (SWAT: a dark `van`) with 1–2 officers (SWAT
4). They spawn 70–150 m away on a lane heading toward the scene, out of view, and despawn only
through the police module (more than 320 m away, or after the chase while out of sight).

**Driving.** Out of sight they follow a route on the road graph (`RoadGraph.route`, replanned
every 2.5 s), slowing for bends. With a line of sight and within 55 m they drive straight at
the target: they lead a moving car, every second unit aims ahead of it to box it in, and a car
close behind aims at the target's rear corner for a PIT. Stuck cars back up and retry.

**On foot.** Cops get out when you are on foot within 16 m or stop your car near them. When
lethal force is allowed they use the shared gunfighter brain (`src/combat/ai.ts`); otherwise they
run you down with guns drawn. When you drive off they run back to their car and rejoin the chase.

**Arrest.** A cop within reach (1.7 m on foot, 3.4 m of your car) while you stand still, are on
the ground or have stopped your car fills the arrest bar under the stars (2.2 s). A cop who
catches you running may tackle you. Arrested: you are released outside the Central Police
Station without your weapons and ammo, and with a fine of up to $1000.

**Surrender.** Raise your hands (`X`) near the police: nobody shoots, and the arrest takes 1.2 s.
Weapons are confiscated but there is no fine.

**Roadblocks** (3★+, at most two, one every ~26 s): 90–150 m ahead of a fleeing car on its own
lane, following straight on through junctions: one car per 4 m across every lane of that
direction, an officer behind each, and a spike strip 16 m before them. Every tyre that rolls over
the strip pops (police cars excepted). Once you pass, the cars rejoin the chase.

**Helicopter** (4★+): flies at up to 40 m/s, holds over you while it can see you and circles the
search zone otherwise. Its searchlight finds you within 11 m (6 m in a different car), outdoors
only. Rotor sound and a ground shadow; the light is brighter at night.

## Radio and HUD

The radio feed (top left) gives the dispatch call (`Caller reports a shooting on Harbor
Boulevard. Units respond.`), pursuit updates with the car's colour and model, direction and
street, sightings, roadblocks, spikes, officers down, and the code 4. Each unit has a call sign.
Stars sit under the title in the top right and blink while searching. Up to three sirens sound
at once (nearest first), each on its own cycle; cars close to you switch to the fast yelp.

## Debug

With the debug overlay on (`F3`): `F8` adds a star, `F9` clears the wanted level. In the
console: `game.police.setWanted(3)`, `game.police.units`, `game.police.clear()`.
