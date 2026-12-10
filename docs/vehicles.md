# Vehicles

Step 5 adds drivable cars: tyre physics, rigs with opening parts, boarding and carjacking, damage.

## Data

Each model is a JSON file in `public/vehicles/<id>.json`, listed in `public/vehicles/index.json`.
The shape is `VehicleModel` in `src/vehicles/model.ts`.

The local frame is in meters. The origin is the centre of the body sprite. +x points to the nose, +y to the car's right. The driver sits on the left (-y).

| Field | What it is |
|---|---|
| `art` | Atlas sprite ids: `body`, plus optional `interior`, `engine` (shown under the hood) and `trunk` (shown under the trunk lid). Without `trunk`, the interior shows through. |
| `doors` | Polygon, hinge point, opening angle (signed, rad), side, and the seat behind front doors. |
| `hood` / `trunk` | Lid polygon and the hinge line `hingeX`. `frunk: true` means luggage sits up front (rear-engined cars swap the art). |
| `lights`, `lightbar` | Lamp positions. Police cars have red on the left, blue on the right. |
| `axles`, `tire` | Wheel positions and tyre size. |
| `handling` | See below. |

Edit rig geometry with **/dev/rig** (`dev/rig/index.html`):

- Pick a part, drag its points, double-click an edge to add a vertex, right-click a vertex to delete it.
- The preview animates doors, lids, lights and the steering.
- In dev, Save writes the JSON straight to disk.

## Handling

`src/vehicles/sim.ts` runs every fixed step before physics. The goal is a car that is easy to pick
up and hard to master: it goes where you point it, it forgives letting go, and drifting it well
takes throttle and steering together.

**Tyres.** Each wheel has one grip budget: load × grip × surface. Driving or braking and cornering
share it, so:

- power on a rear-drive car eats the rears' cornering grip (power oversteer);
- power on a front-drive car eats the fronts' (it runs wide);
- a locked wheel (handbrake, or brakes without ABS) slides against its direction of travel and
  does not steer.

Sideways grip builds progressively up to a peak slip angle, then drops by `falloff` (forgiving
0.08 … snappy 0.22). A slide is a state you can hold, not an instant spin. A heavily loaded tyre
grips a little less per kilo (load sensitivity). The rear tyres have 10 % more grip than the
fronts (`REAR_MARGIN`), so at the limit the front goes first: gentle understeer. The muscle cars
take that back with a lower `rearGrip`.

**A spinning tyre pushes along its slip.** With the rears lit up, their force points mostly
forward, so they cannot hold the tail. That is what lets the throttle hold a drift, and why
flooring a rear-drive car out of a corner steps it out.

**Weight transfer.** The body rides on springs (`springHz`, `damping`). The weight follows it:
- it goes forward under braking (capped at a 0.5 g stop) and back under power;
- in a turn it goes to the outside wheels. Before this rework it went to the inside, a sign error.

Braking into a turn lightens the rear and rotates the car; power settles it.

**Steering is about where the car is going.**
- **Lock:** it shrinks with speed (`steerLock / (1 + v/22)`) and, past ~50 km/h, to what the
  tyres can use. A full keyboard press at 200 km/h is a lane change, not a spin. While sliding
  more than ~9° (or with the handbrake held) the whole low-speed lock comes back: drifting needs
  angle.
- **The front wheels follow the slide** (`align`, like a real car's caster). Past ~3° of sideslip
  they turn toward the direction of travel by that share. So:
  - **let go** in a slide and the car straightens itself;
  - **steer into the slide** (countersteer) to hold it;
  - **steer away** to tighten it.

  You can see the wheels countersteer.

**Spin guard.** Past a sideslip that depends on the class (`guard`), a yaw torque pulls the nose
back toward the direction of travel. It is wide on SUVs and family cars (30–42°), looser on sports
cars (55–60°) and the pickups (50°), and loosest on the muscle cars (65°), which can be spun. It
waits 0.6 s after the handbrake so handbrake turns play out.

**Driver aids:**
- **Traction control** (`tcs`, default on) holds the drive to what the tyres can take next to
  their cornering. It backs off once the car is clearly drifting (over ~10°), so the throttle
  holds the angle.
- **ABS** brakes each tyre as hard as it allows next to its cornering. The rears put cornering
  first, and both sides of an axle brake nearly alike (braking very unevenly as the weight rocks
  across made cars wobble).
- **Brakes** are arcade-strong: under braking a tyre takes twice its grip along its length (`BRAKE_GRIP`), so cars stop from 100 km/h in 13–22 m (about 1.3 s). Locked tyres (no ABS) still take 70 % of that, but do not steer. Braking and cornering still share a tyre's grip, but under braking the limit is squarer than a circle (`BRAKE_P` 3): braking with full lock from 100 km/h stops a sedan in about 23 m (it took 27 m) while the car keeps turning. ABS never brakes a tyre past its own grip, so the light inside wheels of a turn do not lock up (a tyre skids for about a third of that stop, down from three quarters).
- **Engine braking:** off both pedals every car slows at about 0.16 g (more at high revs): 100 to 50 km/h in about 6.5 s, 50 to 20 in about 4.5 s. Only a fifth of it goes through the driven tyres (a hint of lift-off rotation); the rest slows the whole car, so lifting mid-corner does not spin a rear-drive car.
- **Keyboard drivers** always have ABS, and the brake key bites at 60 % and is full on 0.1 s later.
- **AI drivers** (traffic, police) always have the aids plus full stability control (`assist`).
- **Bikes** also get full stability control; braking takes away up to 60 % of their steering.

**Burnouts** (no traction control, rear drive): flooring it lights the rears for about a second,
then the driver catches it. Brake and throttle together from a crawl is a line-lock burnout.

**Class feel** (`FEEL` in `sim.ts`, overridable per model in its JSON):

| Field | What it does |
|---|---|
| `springHz`, `damping` | how fast and how floaty the body sways |
| `yawInertia` | how slow the car is to rotate |
| `relax` | metres a tyre rolls before its cornering force builds |
| `roll` | body sway drawn per g |
| `falloff` | how much grip a tyre loses well past its peak slip |
| `align` | how far the front wheels follow a slide |
| `guard` | sideslip in degrees where the spin guard steps in |

**What you see and feel:**
- **Body sway:** the body slides over its tyres and shadow: it leans out of turns, dives under
  braking and squats under power (`roll`, 5–20 cm per g; trucks and SUVs most).
- **Bikes** lean into turns instead: the bike narrows and its top moves to the inside.
- **Skid marks and tyre smoke** come only from a tyre past its grip.
- **Gamepad rumble:** a buzz that grows with the drift angle, and a thump on impacts.
- **The drift score** (`src/vehicles/drift.ts`):
  - it counts speed × angle while you slide;
  - each drift chained within 2 s adds to a multiplier (up to ×5);
  - it banks 2 s after the last slide, and a crash loses it;
  - your best run is kept in the browser (`localStorage` `pa.bestDrift`).

**Surfaces:** grip comes from a 1 m raster of the map (`surface.ts`): asphalt 1, grass 0.62,
sand 0.5.

To tune, run the headless tests:

```
npx tsx tools/test-vehicles.ts          # table for every model
npx tsx tools/test-vehicles.ts muscle   # one model with a 0-100 trace
npx tsx tools/trace-drive.ts gt 75 drift   # step-by-step trace: hold | lift | brake | flick | drift
```

Columns:

| Column | What it measures |
|---|---|
| `0-100`, `top`, `brake` | acceleration, top speed, 100-0 stopping distance |
| `lat` | steady cornering g |
| `hb` | yaw after a 1.5 s handbrake turn from 70 km/h |
| `tap` | max sideslip after a quick full steering press near top speed |
| `hold` | max sideslip with 2 s of full lock at speed: about 7° for normal cars; the muscle cars spin |
| `turn-in` | seconds to 63 % of the settled yaw rate |
| `brake+steer` | max sideslip above 25 km/h braking from 110 with full lock: 5–7° for most, 15–30° for the lively cars |
| `recover` | max sideslip and settling time after a 0.4 s handbrake flick, hands off |
| `drift` | seconds a scripted driver holds 15°+ on the throttle out of 4, and the speed kept. Rear-drive cars with power hold 2.5–4 s; front-drive cars only slide with the handbrake |

Current roster (21 models; `public/vehicles/index.json`). Acceleration follows the class: supercar, sports cars, bikes, muscle cars, police and luxury, hot hatch, family cars, utility vehicles, city car, old pickup, van. Each tier is clearly quicker than the next, and `npx tsx tools/balance.ts` prints 0-50, 0-100, 80-120, stopping distances (straight, and with full lock held, with how long a tyre skids) and coasting times to check it:

| Model | Class | Drive | 0-100 | Top speed | Brake 100-0 |
|---|---|---|---|---|---|
| compact "Pipit" | compact | FWD | 10.0 s | 145 km/h | 18 m |
| hatch "Kestrel GTi" (hot hatch) | compact | FWD | 6.8 s | 177 km/h | 17 m |
| sedan "Meridian" | sedan | FWD | 7.4 s | 171 km/h | 17 m |
| lux "Regent" | sedan | RWD, 8-speed | 5.1 s | 199 km/h | 17 m |
| taxi "Cab" | taxi | FWD | 7.8 s | 174 km/h | 18 m |
| muscle "Brawler" | muscle | RWD, no TCS | 4.6 s | 208 km/h | 19 m |
| stallion "Stallion" | muscle | RWD, no TCS, loose rear | 4.2 s | 237 km/h | 18 m |
| sports "Vesper" (rear engine) | sports | RWD | 3.0 s | 252 km/h | 14 m |
| gt "Meridian GT" | sports | RWD | 3.2 s | 268 km/h | 15 m |
| super "Vortice" (mid engine, frunk) | super | AWD | 2.3 s | 307 km/h | 13 m |
| crossover "Tundra" | suv | FWD | 9.4 s | 153 km/h | 18 m |
| suv "Cascade" | suv | AWD | 8.7 s | 154 km/h | 18 m |
| pickup "Haulmark" | pickup | AWD | 8.4 s | 155 km/h | 19 m |
| rustler "Rustler" (old, 4-speed) | pickup | RWD, no TCS | 10.4 s | 133 km/h | 21 m |
| van "Porter" | van | RWD | 11.1 s | 135 km/h | 19 m |
| boxtruck "Hauler" | truck | RWD | — | 105 km/h | 22 m |
| bus "Metro Liner" | bus | RWD | — | 98 km/h | 22 m |
| police "Patrol Interceptor" | police | RWD | 4.8 s | 203 km/h | 16 m |
| policesuv "Patrol Ranger" | police | AWD | 5.4 s | 188 km/h | 17 m |
| moto "Strada 600" | moto | RWD | 3.4 s | 191 km/h | 16 m |
| scooter "Zippa" | scooter | RWD, no ABS | — | 83 km/h | 18 m (22 m locked) |

**Bikes** (`"bike": true`) have one "door" called `mount` with an empty polygon. The rider stays visible on top, the tyres are drawn on the centre line, and you can get on from either side. Physics still uses four contact points, so `halfTrack` is a small virtual track (0.3 m) and `cgHeight` is low.

Buses and box trucks have only a driver door. Parking stalls take cars up to 5.5 m; the lot by the start point shows a random slice of the roster on each visit. Buses, trucks and the rest of the roster also turn up in traffic (see `docs/traffic.md`), and any traffic car can be carjacked. With debug on (F3), **F6** drops the next model of the roster in front of you.

## Art pipeline

Body sprites are Flow images, 9:16, front at the top. `post.rotate: 90` turns them to face +x.

The interior, engine and trunk layers are Flow *edits* of the chosen body (`editOf`). `post.alignTo` crops them with the body's bounding box so they stack pixel for pixel.

Flow sometimes reframes the car in an edit: the bus interior came back as a short, wide bus. `node tools/check-vehicle-layers.mjs` reports how much of each layer falls outside its body. The bus interior was rebuilt from that Flow image by repeating its seat rows to the 12 m length and fitting it into the body's outline.

For `alignTo` to work, the base raw must exist at `assets/raw/<pack>/<id>/v<n>.png`. That folder is gitignored, so copy the raw there before processing an edit.

To measure rig points, `node tools/vehgrid.mjs out.png veh_x_body` draws a meter grid over a sprite.

At runtime, `src/vehicles/art.ts` cuts the textures:

- the body with holes for the doors and lids;
- each opening part;
- the bays clipped to the lid polygons;
- a paint mask (multiply tint);
- a dent overlay per zone.

## Playing

- **Getting in:** E gets in, or carjacks a car with a driver. Hold E to break into a locked car (this sets off the alarm). Q opens the hood or frunk and the trunk.
- **Driving:** W/S, A/D, Space for the handbrake; W and S together in a Brawler, Stallion or Rustler is a burnout. To drift: flick the handbrake (or brake) into a corner, then hold the throttle and steer where you want to go; let go to straighten. H horn, L lights, Z/C indicators, X hazards, G siren (police).
- **Getting out:** E. Above 7 m/s you bail out and the door is left open.
- **Damage:** dents per zone, broken lamps, tyre pops, engine smoke. Fire is followed by an explosion 9 s later.

## Camera

The camera leads the car and zooms out a little with speed. Past ~110 km/h the view trembles slightly and faint streaks fixed in the world rush past (`streak` particles), to sell the speed.

## Sound

Engines are recorded loops (CC0, credits in `public/audio/CREDITS.md`): 13 seamless loops whose firing frequency climbs in about semitone steps (33 to 131 Hz, listed in `public/audio/engine.json`). Each engine crossfades between the two loops either side of its firing frequency and pitches them to match. The firing frequency is `tone × (rpm / idle)^0.8`, with `tone` by class (a V8 or truck sits low, a scooter high). Throttle opens a low-pass filter and raises the level; lifting off muffles it. The player's car and the three nearest running cars within 55 m are heard. Start-up, gear shifts and the handbrake are recordings; horn, siren, screech, crashes and explosions are still synthesised. The synth engine stands in until the loops have loaded.

Re-make the game files from the source recordings in `assets/raw/audio` with `node tools/convert-audio.mjs assets/raw/audio` (mono, 22.05 kHz, loudness-matched).

## Inventory and cargo

`src/inventory/`:

- `items.ts`: 30 items, each with a grid size, weight (kg), value ($), optional stack size, and an icon `itm_<id>` (UI only, not in the atlas).
- `grid.ts`: a grid container with stacks, rotation and a weight limit. It handles moving, merging, splitting and auto-placing.
- `inventory.ts`: the player's pockets (5×2, 6 kg) and backpack (6×6, 25 kg), plus the container that is open next to them. Carrying more than 8 kg slows you down.
- `storage.ts`: cargo space by vehicle class, plus seeded loot per class. A model can override it with `storage` in its JSON.

Cargo space by class:

| Class | Grid | Max kg | Reached through |
|---|---|---|---|
| compact | 6×4 | 60 | trunk / hatch |
| sedan, taxi, police | 8×5 | 90 | trunk |
| muscle | 7×4 | 70 | trunk |
| sports | 5×3 | 40 | trunk, or the frunk on rear-engined cars |
| super | 4×3 | 25 | frunk |
| suv | 9×6 | 150 | tailgate |
| pickup | 10×6 | 450 | open bed (no lid) |
| van | 12×8 | 800 | rear cargo doors |
| truck | 16×9 | 2500 | roll-up door |
| bus | 6×4 | 120 | luggage bay |
| moto, scooter | 3×2 | 8 / 6 | top case / seat box |

In game:

- **Tab** or **I** opens the inventory. At the back of a car (or the front, for a frunk), **Q** opens the lid and the cargo grid shows next to yours. Walking away or driving off closes it, and the lid shuts.
- **Drag** to move an item. **R** or right-click while dragging turns it. Right-click moves an item across in one go, **Shift**+click splits a stack, and "Take all" empties the container.
- **Locked cars:** with lockpicks, hold E (2.6 s) to pick the lock quietly; each try has a 30% chance of breaking a pick. Hold Q to smash the window instead.
