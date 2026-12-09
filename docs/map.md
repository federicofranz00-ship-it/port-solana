# Map system (Step 3)

Maps are JSON files in `public/maps/<name>.json` (format: `src/map/types.ts`). Units are meters, x right, y **down**.
Traffic drives on the right.

## Data → geometry

`buildMap(data)` (`src/map/build.ts`, ~60 ms for the district) generates everything else from nodes, roads, lots,
buildings and props:

- **Roads** are Catmull-Rom splines through node a, `points[]`, node b. Each has `lanesF` (a→b), `lanesB` (b→a, 0 =
  one-way), `laneWidth`, `median`, `sidewalk`, `speed` (km/h), `markings`, and a `kind`
  (`street | avenue | alley | coastal | highway`).
- **Junctions**: road ends are trimmed at the node, and a filleted polygon joins them: 3.5 m corner radius at three or
  more ends, 0.6 m otherwise. Sidewalks wrap the corners and curbs are drawn 0.2 m wider. Roundabout nodes (`control:
  'roundabout'`, `radius`) get a ring road and a central island.
- **Control**: `auto` resolves per node. Four or more ends, or three ends that include an avenue, get traffic lights.
  Other three-way junctions get a stop sign on the minor road. Two ends need no control. Signals have two phase groups
  split by axis.
- **Paint**: double yellow on avenues and roads with four or more lanes, dashed yellow on 1+1 roads, dashed white
  lane dividers, edge lines on avenues and the coastal road, crosswalks and stop lines at controlled junctions, and
  parking stalls in parking lots.
- **Lane graph**: lanes per direction (`road>f0`, `road>b1`, …) with stop-line distances, plus junction connectors
  tagged left, straight or right with signal groups, and ring, enter and exit connectors at roundabouts. Press **F4**
  in game to see it.
- **Decor**: traffic lights, stop signs, bus stop shelters, streetlights and hydrants are generated and are not stored in the JSON. Light phases and driver behaviour are in `docs/traffic.md`.

`Shape.layer` order is ground, lots, sidewalks, curbs, asphalt, islands, lines, paint, shadows. Later layers
paint over earlier ones, which is how the junction and sidewalk overlaps resolve.

## Rendering

`MapRenderer` (`src/map/render.ts`) bakes ground shapes into **16 m chunk RenderTextures** at 16, 32 or 64 px/m
(picked from the zoom). Visible chunks bake first; the rest bake at 3 per frame with an LRU cache of 64 chunks.
A bake costs about 0.3 ms. Ground textures tile in world meters (`MATS` table) and have mipmaps. `ObjectStreamer`
creates building and prop views in 48 m cells around the camera and destroys them when they leave.

Physics: buildings, water and props become static bodies (`src/game/mapWorld.ts`). Concave footprints are split
into triangles with earcut.

## Buildings

Every building has a footprint polygon (clockwise on screen), a `type`, `floors`, and `entrances` given as edge index
plus position along that edge, with a kind of front, back, service or garage. It can also have a `roof` material, a
`roofSprite`, a `name`, and `key: true` for the hand-made key buildings. Their interiors come in Step 4.

## Tools

- `npm run gen:map` regenerates `public/maps/district1.json` from `src/map/gen/district1.ts` (seeded; refuses to
  overwrite without `--force`, because the editor may have changed the file).
- `npx tsx tools/preview-map.ts out.png [x0 y0 x1 y1] [ppm] [--lanes]` renders a PNG of the map for review.
- **`/dev/editor/`** is the map editor. Tools: select and drag (V), road (R), building (B), lot (L), prop (P) and
  spawn (S).
  - Drawing a road onto an existing road splits it into a T-junction.
  - Dropping a node on another node merges them.
  - Double-click a selected road to add a curve point.
  - The inspector edits every field. Undo with Ctrl+Z.
  - In dev, Save (Ctrl+S) writes the JSON through `POST /__map/save`. The deployed editor can only download.
- The game loads `?map=<name>` (default `district1`).

## District 1

This is the generated ~1.5 × 1.5 km district:

- An irregular downtown grid, skewed, with alleys.
- Solana Avenue, a 2+2 avenue with a planted median.
- Harbor Boulevard, two one-way streets, and a roundabout.
- Curved suburban streets and the coastal Ocean Drive with a beach and sea.
- Key lots: the gas station (store, canopy, six pumps), the mini-market with parking, and the gun shop with parking.

It has 197 nodes, 333 roads and 1781 buildings.

## Bayline Freeway

A 5 + 5 lane highway (3.7 m lanes, 3 m planted median, no sidewalks, 130 km/h) wraps the district
on the west, north and east, about 4.7 km, with 95 m and ~130 m radius bends. Both ends narrow to
2 + 2 and continue Ocean Drive at the two ends of the beach; two 2 + 2 ramps join the north-west
and north-east corners of the street grid (stop signs on the ramps, nothing on the main line).
The map bounds grow to x -200..1720, y -200..1500, and the sea and beach reach the new edges.

It is `addHighway()` in `src/map/gen/highway.ts`, called by the generator. On a saved (edited)
map run `npx tsx tools/add-highway.ts`, which replaces any earlier copy (ids starting with `hw`).
