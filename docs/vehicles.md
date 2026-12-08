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

Current roster:

| Model | Drive | 0-100 | Top speed | Brake 100-0 |
|---|---|---|---|---|
| sedan "Meridian" | FWD | 8.8 s | 175 km/h | 37 m |
| compact "Pipit" | FWD | 10.7 s | 154 km/h | 39 m |
| muscle "Brawler" | RWD, no ABS | 6.6 s | 208 km/h | 46 m |
| sports "Vesper" (rear engine) | RWD | 4.0 s | 253 km/h | 31 m |
| suv "Cascade" | AWD | 9.2 s | 160 km/h | 42 m |
| pickup "Haulmark" | AWD | 8.5 s | 164 km/h | 44 m |
| police "Patrol Interceptor" | RWD | 6.0 s | 200 km/h | 36 m |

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
