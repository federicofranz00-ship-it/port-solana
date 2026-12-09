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

- **Tyres:** lateral force follows slip angle up to the friction limit (load × grip × surface), then drops into a slide. Drive and brake forces share a friction circle with cornering.
- **Weight transfer:** longitudinal and lateral, scaled by `cgHeight`.
- **Engine and gearbox:** torque curve, automatic gearbox with shift time, rev limiter, and a clutch-slip launch.
- **Brakes:** brake bias, ABS (on or off per car). The handbrake locks the rears (`handbrakeGrip`).
- **Surfaces:** grip comes from a 1 m raster of the map (`surface.ts`): asphalt 1, grass 0.62, sand 0.5.

To tune, run the headless test:

```
npx tsx tools/test-vehicles.ts          # table for every model
npx tsx tools/test-vehicles.ts muscle   # one model with a 0-100 trace
```

Current roster (21 models; `public/vehicles/index.json`):

| Model | Class | Drive | 0-100 | Top speed | Brake 100-0 |
|---|---|---|---|---|---|
| compact "Pipit" | compact | FWD | 10.7 s | 154 km/h | 39 m |
| hatch "Kestrel GTi" (hot hatch) | compact | FWD | 7.7 s | 206 km/h | 36 m |
| sedan "Meridian" | sedan | FWD | 8.8 s | 175 km/h | 37 m |
| lux "Regent" | sedan | RWD, 8-speed | 5.8 s | 218 km/h | 38 m |
| taxi "Cab" | taxi | FWD | 9.4 s | 174 km/h | 39 m |
| muscle "Brawler" | muscle | RWD, no ABS | 6.6 s | 208 km/h | 46 m |
| stallion "Stallion" | muscle | RWD, loose rear | 6.1 s | 237 km/h | 39 m |
| sports "Vesper" (rear engine) | sports | RWD | 4.0 s | 253 km/h | 31 m |
| gt "Meridian GT" | sports | RWD | 4.4 s | 271 km/h | 33 m |
| super "Vortice" (mid engine, frunk) | super | AWD | 2.6 s | 306 km/h | 29 m |
| crossover "Tundra" | suv | FWD | 10.9 s | 156 km/h | 40 m |
| suv "Cascade" | suv | AWD | 9.2 s | 160 km/h | 42 m |
| pickup "Haulmark" | pickup | AWD | 8.5 s | 164 km/h | 44 m |
| rustler "Rustler" (old, 4-speed) | pickup | RWD, no ABS | 9.5 s | 150 km/h | 57 m |
| van "Porter" | van | RWD | 11.9 s | 140 km/h | 44 m |
| boxtruck "Hauler" | truck | RWD | — | 107 km/h | 48 m |
| bus "Metro Liner" | bus | RWD | — | 94 km/h | 49 m |
| police "Patrol Interceptor" | police | RWD | 6.0 s | 200 km/h | 36 m |
| policesuv "Patrol Ranger" | police | AWD | 6.2 s | 188 km/h | 39 m |
| moto "Strada 600" | moto | RWD | 4.8 s | 191 km/h | 33 m |
| scooter "Zippa" | scooter | RWD | — | 80 km/h | 45 m |

**Bikes** (`"bike": true`) have one "door" called `mount` with an empty polygon. The rider stays visible on top, the tyres are drawn on the centre line, and you can get on from either side. Physics still uses four contact points, so `halfTrack` is a small virtual track (0.3 m) and `cgHeight` is low.

Buses and box trucks have only a driver door. Parking stalls take cars up to 5.5 m; the lot by the start point shows a random slice of the roster on each visit. Buses, trucks and the rest of the roster also turn up in traffic (see `docs/traffic.md`), and any traffic car can be carjacked. With debug on (F3), **F6** drops the next model of the roster in front of you.

## Art pipeline

Body sprites are Flow images, 9:16, front at the top. `post.rotate: 90` turns them to face +x.

The interior, engine and trunk layers are Flow *edits* of the chosen body (`editOf`). `post.alignTo` crops them with the body's bounding box so they stack pixel for pixel.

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
- **Driving:** W/S, A/D, Space for the handbrake. H horn, L lights, Z/C indicators, X hazards, G siren (police).
- **Getting out:** E. Above 7 m/s you bail out and the door is left open.
- **Damage:** dents per zone, broken lamps, tyre pops, engine smoke. Fire is followed by an explosion 9 s later.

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
