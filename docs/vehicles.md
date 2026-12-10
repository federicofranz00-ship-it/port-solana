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

`src/vehicles/sim.ts` runs every fixed step before physics.

- **Wheels:** each wheel spins at its own speed (`omega`), turned by engine torque through the gearbox and by the brakes, with the wheel's inertia plus the engine's (seen through the gear ratio) when the clutch is in. Four substeps per fixed step, implicit in the tyre's stiffness.
- **Tyres:** the force along the tyre follows the slip ratio (how much faster or slower the tyre turns than the road goes by), the force across it the slip angle; both use the same stiffness, so a sliding tyre pushes against its sliding direction. They share one friction limit (load × grip × surface): past it the tyre slides and the force drops 10 %. At low speed the limit along the tyre is up to 50 % larger than across it (`TRACTION`, fading out by ~110 km/h), an arcade allowance for quick launches and stops.
- **Engine and gearbox:** torque curve and rev limiter. The revs follow the driven wheels; the clutch only slips until they reach half the peak-torque rpm. An automatic gearbox shifts on road speed (so a burnout holds first gear on the limiter); a shift dips the drive to 35 % for `shiftTime`. Below ~120 km/h the engine gets up to 60 % extra torque (`PUNCH`), so cars get going like game cars. Lifting off brings engine braking.
- **Brakes:** brake bias and torque per wheel, doubled for every car (`BRAKE_TORQUE_K`), and under braking the tyres take 50 % more force along their length (`BRAKE_GRIP`): a sedan stops from 100 km/h in about 25 m, a sports car in 20 m, a scooter from 60 km/h in 12 m. Braking moves no more weight forward than a 0.5 g stop would, so the rears keep enough grip to hold the tail in line. ABS (`abs`, on every model but the scooter) holds each tyre's braking slip at 90 % of what it can take alongside its cornering, so you can steer while braking; above 2 m/s only. Braking hard, less grip is kept back for steering (the brakes come first). The handbrake locks the rears (`handbrakeGrip` lowers their grip). The keyboard brake squeezes on over ~0.3 s from a 25 % bite.
- **Keyboard driving** (`controls.keys`): ABS is always on, braking cuts the steering lock to 40 %, and braking in a turn the rear brakes let off almost entirely, so stamping on the brake with full lock slides about 20–30° and stops instead of spinning (it used to reach 55–80°).
- **Bikes** have no sideways weight transfer (they lean): on the four-wheel model it put nearly all the load on one side in a turn, and braking then spun them round.
- **Skid marks and smoke** come only from a tyre past its grip: sliding sideways (slide) or spinning or locked against the road (spin, the slip speed in m/s). A burnout pours smoke even standing still.
- **Steering at speed:** the lock shrinks with speed (`steerLock / (1 + v/22)`) and, past ~50 km/h, to what the tyres can use: the angle for a turn at the grip limit plus 60 % of the peak slip angle. A full keyboard press at 200 km/h is a quick lane change, not a spin.
- **Balance:** rear tyres have 25 % more cornering stiffness than the front, so cars settle into mild understeer at the limit.
- **Traction control** (`tcs`, default on): each driven tyre's slip is held at 92 % of what it can take alongside its cornering, so cars pull away without wheelspin; brake and throttle together, the brake wins. Off on the Brawler, Stallion and Rustler.
- **Burnouts** (no traction control, rear drive): flooring it lights the rears for about a second, revs flaring and tail free to step out, then the driver catches it and it hooks up until you lift off. Brake and throttle together from a crawl in first is a line-lock burnout: the front brakes hold the car and the rears spin in a cloud of smoke for as long as you like.
- **AI drivers** (traffic, people fleeing) always drive with traction control and ABS (`sim.assist`).
- **Stability control** (`esc`, 0..1, default 1): a yaw torque cancels rotation beyond what the steering asks for (capped at the grip limit), and pulls the nose back when it swings out past the direction of travel by more than ~6° (the slide that braking with full lock used to start: every car spun at 110 km/h; now they stay under 10°). Lower settings let the tail out further: at 0.6 to 0.65 (the three cars above) it waits until ~20°, so they power-slide and hang the tail out under braking. It is off while the handbrake is held and for 1.2 s after, so handbrake turns and drifts still work. ABS on the rear wheels also puts cornering first: they are light under braking, so their brakes let off as far as the tail needs.
- **Weight transfer** uses the body's real acceleration (world velocity change, in the car's frame) and keeps the total load equal to the car's weight.
- **Suspension:** the body takes up that acceleration through a spring and damper (`springHz`, `damping`), so weight shifts over a few tenths of a second, with a little overshoot on soft cars. The same state is drawn: the body, doors, lids and lamps sway over the tyres and shadow (`roll`, metres per g), leaning out of turns, diving under braking and squatting under power.
- **Tyre relaxation** (`relax`, m): a tyre rolls that far before its cornering force builds, so tall SUV tyres turn in later than low-profile ones.
- **Yaw inertia** (`yawInertia`): multiplies the body's moment of inertia; big, heavy cars are slower to rotate.
- Defaults for these four come from the class (`FEEL` in `src/vehicles/sim.ts`): super and sports cars are tight (2.1 to 2.4 Hz, 0.35 to 0.4 m), sedans in the middle, SUVs, pickups and vans soft and slow to turn in (about 1.15 Hz, 1 m, ×1.3), trucks and the bus softest. A model's JSON can override any of them (the police SUV does).
- **Surfaces:** grip comes from a 1 m raster of the map (`surface.ts`): asphalt 1, grass 0.62, sand 0.5.

To tune, run the headless test:

```
npx tsx tools/test-vehicles.ts          # table for every model
npx tsx tools/test-vehicles.ts muscle   # one model with a 0-100 trace
```

Besides 0-100, top speed, braking, lateral g and the handbrake turn it prints `spin` (seconds of launch wheelspin in 6 s), `tap@<km/h>` (max sideslip after a 0.25 s full steering press near top speed), `hold@<km/h>` (max sideslip with 2 s of full lock) and `turn-in` (seconds to reach 63 % of the settled yaw rate after a half steering step at 70 km/h: about 0.12 s for sports cars, 0.18 s for sedans, 0.25 s for SUVs, 0.5 s for the truck and bus). A spin shows up as 90° or more. `brake+steer` is the max sideslip braking from 110 km/h with full steering (keyboard brake ramp), and `burnout` the rear tyre slip speed and how far the car creeps on brake + throttle for 3 s.

`npx tsx tools/trace-vehicle.ts <model> <km/h> <seconds>` prints a step-by-step trace of a steering press.

Current roster (21 models; `public/vehicles/index.json`):

| Model | Class | Drive | 0-100 | Top speed | Brake 100-0 |
|---|---|---|---|---|---|
| compact "Pipit" | compact | FWD | 10.6 s | 154 km/h | 37 m |
| hatch "Kestrel GTi" (hot hatch) | compact | FWD | 7.5 s | 206 km/h | 34 m |
| sedan "Meridian" | sedan | FWD | 8.7 s | 175 km/h | 35 m |
| lux "Regent" | sedan | RWD, 8-speed | 5.7 s | 218 km/h | 36 m |
| taxi "Cab" | taxi | FWD | 9.3 s | 174 km/h | 37 m |
| muscle "Brawler" | muscle | RWD, no ABS | 6.6 s | 208 km/h | 43 m |
| stallion "Stallion" | muscle | RWD, loose rear | 6.1 s | 237 km/h | 36 m |
| sports "Vesper" (rear engine) | sports | RWD | 3.9 s | 253 km/h | 29 m |
| gt "Meridian GT" | sports | RWD | 4.2 s | 271 km/h | 31 m |
| super "Vortice" (mid engine, frunk) | super | AWD | 2.6 s | 306 km/h | 27 m |
| crossover "Tundra" | suv | FWD | 10.8 s | 156 km/h | 38 m |
| suv "Cascade" | suv | AWD | 9.2 s | 160 km/h | 39 m |
| pickup "Haulmark" | pickup | AWD | 8.5 s | 164 km/h | 41 m |
| rustler "Rustler" (old, 4-speed) | pickup | RWD, no ABS | 9.5 s | 150 km/h | 55 m |
| van "Porter" | van | RWD | 11.9 s | 140 km/h | 41 m |
| boxtruck "Hauler" | truck | RWD | — | 107 km/h | 46 m |
| bus "Metro Liner" | bus | RWD | — | 94 km/h | 46 m |
| police "Patrol Interceptor" | police | RWD | 6.0 s | 200 km/h | 34 m |
| policesuv "Patrol Ranger" | police | AWD | 6.2 s | 188 km/h | 36 m |
| moto "Strada 600" | moto | RWD | 4.6 s | 191 km/h | 32 m |
| scooter "Zippa" | scooter | RWD | — | 80 km/h | 45 m |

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
- **Driving:** W/S, A/D, Space for the handbrake; W and S together in a Brawler, Stallion or Rustler is a burnout. H horn, L lights, Z/C indicators, X hazards, G siren (police).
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
