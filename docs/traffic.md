# Traffic

Code: `src/traffic/` — `signals.ts` (light controllers), `graph.ts` (lane-graph lookups and GPS
routing), `traffic.ts` (the drivers). The lane graph itself is built in `src/map/build.ts`
(`LaneGraph`, `Connector`, junction control).

## Junction control

Every map node resolves to a control (`auto` picks one, see `docs/map.md`):

| Control | Behaviour |
|---|---|
| `signal` | Light controller (below). Lamps on the `traffic_light` props show the state. |
| `stop` | The minor road ends stop fully at the line, then go when the junction is clear. |
| `allstop` | Everyone stops; first to stop goes first. |
| `yield` / roundabout entry | Slow, go on a gap. |
| `none` | Free flow (plain road continuations). |

Left turns across oncoming traffic always need a gap (unless a green arrow protects them).

### Signal phases

Each signal junction cycles through its phase groups (one group per axis: the two opposite
approaches). A group with a multi-lane approach first gets a **protected left** phase (6 s green
arrow, everything else red), then its main green, in which left turns are permissive (gap needed).
Each green is followed by 3 s yellow and 1.5 s all-red. Green lengths: 20 s where an avenue or
coastal road meets, 16 s for multi-lane groups, 12 s otherwise. Every junction starts at an offset
hashed from its id, so the city does not switch in lockstep.

On yellow a driver stops only if it can do so comfortably; otherwise it carries on.

## Drivers

A traffic car follows a path of lane and connector polylines: `[lane, connector, next lane]`. On
entering a lane it picks its turn at the far end (weighted random; buses prefer straight), which
fixes the lane it must be in, and changes lanes toward it when the neighbouring lane is clear.

* **Steering**: the front axle aims at a point 3.5–13 m ahead on the path (further during lane
  changes and passes). Long vehicles cut corners on the kerb side rather than swing into the
  oncoming lane.
* **Speed**: the lowest of the lane limit × personal cruise factor (0.88–1.15), a curve limit
  (3.2 m/s² lateral), the stop-line speed and the following speed.
* **Following**: the path ahead is sampled every 1.5 m from the car's centre; cars (as three discs),
  the player and pedestrians on it count. Gap kept ≈ 2.2 m + 1.3 s.
* **Junctions**: brake for red / stop signs / no gap; once a driver passes its line with a go it is
  committed. Drivers also hold at the line while another car is still crossing their path in the
  junction. Waits longer than about 9 s at a stop or yield end in a go (anti-deadlock).
* **Getting around**: a car stopped behind something that is not moving (a parked car in the lane,
  an abandoned or wrecked car, the player) changes lane if it can, or edges past through the
  oncoming lane when that is clear. Patient drivers (≈ a third) just wait and honk at the player.
* **Stuck**: wedged after a crash → backs up for 1.4 s; stuck for 25 s out of sight → despawned.

### Reactions

| Trigger | Reaction |
|---|---|
| Player car blocking the lane | Honk after ~1.5 s, then go around (hot-headed drivers sooner). |
| Player on foot in the road | Stop short, honk. |
| Player honks nearby | Some honk back. |
| Player car about to hit them | Swerve sideways, brake hard, honk. |
| Hit by the player, hard (dv > 6.5) or a timid driver | Flee: 1.5× speed, ignores lights, turns away from the player. |
| Hit by the player, hot-headed | Road rage: chases the player's car; when the player stops close or is on foot, gets out, storms up and shoves the player (or kicks the car). |
| Hit by the player, otherwise | Stunned for 2.5 s with hazards, then honks and drives on. |
| Any other crash | Stunned 2–4 s with hazards. |
| Engine wrecked / on fire | Driver bails out and runs. |

Carjacking a traffic car works like any occupied car (Step 5): the AI lets go of it.

## Buses and stops

Bus stops (`geo.busStops`, shelter prop `bus_stop`) are placed deterministically on the kerb lane of
about a fifth of the streets longer than 70 m. Buses (1–3 in the bubble) pull up with their nose at
the stop, signal, wait 6 s and pull out.

## Parked cars

Besides the parking lots, the kerb lane of multi-lane streets (`street` kind, 2+ lanes per
direction) has mid-block kerbside stalls (≈ 40 % filled, never near a bus stop or within 34 m of
the junction). They are ordinary parked cars streamed by the vehicle manager; traffic changes lane
around them.

## Simulation bubble and density

Traffic lives within 135 m of the player: cars are spawned out of view (≥ 60 m away, on a lane, not
near another car) and despawned beyond 155 m when out of view. The target count is
`24 × density`. Density is set in the pause menu (Off / Light 0.5 / Normal 1 / Heavy 1.6) and kept
in `localStorage` (`ps.density`).

Model mix (weights): sedan 14, compact 10, hatch 10, SUV 8, crossover 8, taxi 7, pickup 6, van 5,
lux 3, muscle 3, rustler 3, box truck 3, moto 3, scooter 3, stallion 2, sports 2, GT 1, super 0.5.

## GPS

`M` opens the full map. Click to set a waypoint; right-click (or click the pin) clears it. The
route is the fastest drive over the lane graph (A* by lane length ÷ limit, lane changes allowed),
re-planned every second from the player's position and heading, and drawn in purple on the full map
and on the minimap; the pin sits on the minimap rim when off-screen. Arriving within 18 m clears
it.

## Debug

F3 shows the traffic count in the overlay (`cars (n traffic)`); F4 draws the lane graph.

## Hooks used by pedestrians (Step 8)

- `onBusStop(stop, bus)`: called when a bus first halts at a stop.
- `requestStop(car, p, cb)`: an AI car pulls into the kerb lane and stops by `p`
  (`cb('stopped' | 'missed')`); `resume(car)` sends it on. `kerbAhead(car)` finds a kerb point
  ahead.
- `adopt(car, driver)`: puts a parked car with an NPC at the wheel into traffic. `park(car)`
  leaves it parked at the kerb.
- `signals.pedWalk(node, key)`: true while people may cross road `key` at junction `node`.
- Leader detection treats cars pulled over and buses at a stop as stopped obstacles.
