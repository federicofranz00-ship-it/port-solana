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

Physics: buildings, shorelines, walls, railings, pillars and props become static bodies (`src/game/mapWorld.ts`).
The city has over 120k of them, so they are **streamed**: each goes in the 128 m cell of its centre, and cells
within 3 cells of the player are built (traffic lives within ~155 m of the player). Lines are split into short
pieces first. A building whose interior is built has its footprint switched off (`MapWorld.setFootprint`).
Concave footprints are split into triangles with earcut.

## Elevated roads

A node with `level: 1` is up on a deck; a road between a level-1 and a level-0 node is a ramp (`src/map/levels.ts`).
Decks and ramp tops are drawn on a separate plane above ground cars (`Z_DECK`), with railings, a shadow, pillars
every 38 m and embankments under the ramps. `Levels` (`src/game/levels.ts`) tracks who is up: cars and the
player switch level on ramps (up past 25% of the ramp, down below 20%). Level-1 bodies collide only with railings
and other level-1 bodies, traffic only follows cars on its own level, and level-1 roads have full grip. The deck
fades to 40% when the player walks under it.

## Buildings

Every building has a footprint polygon (clockwise on screen), a `type`, `floors`, and `entrances` given as edge index
plus position along that edge, with a kind of front, back, service or garage. It can also have a `roof` material, a
`roofSprite`, a `name`, and `key: true` for the hand-made key buildings. Their interiors come in Step 4.

## Tools

- `npm run gen:map` regenerates `public/maps/city.json` from `src/map/gen/city/` (seeded; refuses to
  overwrite without `--force`, because the editor may have changed the file). It takes about 20 s.
- `npx tsx tools/preview-map.ts out.png [x0 y0 x1 y1] [ppm] [--lanes] [--map file.json]` renders a PNG of the map for review.
- **`/dev/editor/`** is the map editor. Tools: select and drag (V), road (R), building (B), lot (L), prop (P) and
  spawn (S).
  - Drawing a road onto an existing road splits it into a T-junction.
  - Dropping a node on another node merges them.
  - Double-click a selected road to add a curve point.
  - The inspector edits every field. Undo with Ctrl+Z.
  - In dev, Save (Ctrl+S) writes the JSON through `POST /__map/save`. The deployed editor can only download.
- The game loads `?map=<name>` (default `city`).

## The city

An 11 × 11 km coastal city on a bay, loosely shaped like South Florida, with its own street layout. The ground
of the map is water; `land` lots are the mainland and the islands, `water` lots are the river, canals, lakes and
pools. Shore edges are solid; ground roads over water get bridge railings. At build time a water lot under 400 m² is drawn as a
swimming pool (`pool` material with a stone edge) and the rest as darker inland water (`lake`); both are water
for vehicles. Roofs: `glass` on towers of 12+ floors, `pastel` (one painted tint per building) in the beach
quarter and seaside districts. Nothing is built on the beaches, streets included (they are keep-out areas).

- **Geography** (`gen/city/geo.ts`): mainland coast down the west side of the bay, a long barrier island with the
  ocean beach, a port island, two private islands, a chain of small islands on the Venetian-style causeway, a
  park island and a wooded key to the south. A river runs through downtown to the airport; canals and lakes
  inland; swamp ponds and farm fields in the far west.
- **Districts**, each with its own grid angle, block size and irregularity (line jitter, missing block sides,
  jogged junctions, curvy streets, dead ends, alleys, a few diagonals): downtown and the tilted financial
  district on the river, midtown, uptown, northside, a tilted older grid, a mixed industrial belt, a dense
  Havana-style quarter, leafy curving suburbs, a grove on a diagonal grid, an industrial strip by the airport,
  the Art Deco beach quarter, resort and condo strips, villas on the key, and rural roads in the west.
- **Streets** (`gen/city/net.ts`, `planar.ts`): hand-drawn arterials, a coastal boulevard, an old diagonal
  boulevard and five causeways, plus the district grids, are planarised together: every crossing becomes a
  junction, ends that stop just short of a street are pulled onto it, close points merge, short stubs go.
- **Highways**: four elevated expressways (two one-way 3-lane carriageways) meeting at four elevated roundabout
  interchanges, with diamond ramps down to the avenues they cross. Two cross the bay to the beach island. The
  two that run off the north edge come down to the ground and stop at a road-closed barrier (a short stub
  lets cars turn round).
- **Buildings** (`gen/city/blocks.ts`): about 46,700, every one enterable, placed along every street side by
  district (towers downtown, houses with pools and yards in the suburbs, warehouses, hotels on the beach).
- **Key places**: 12 gas stations, 14 mini-markets, 6 gun shops, 5 police stations, 7 clinics and 2 hospitals,
  and the lock-up garage (the safehouse) next to the start point in midtown.
- **Areas**: the airport (runways, terminal, hangars, perimeter fence), the port's container yards, two golf
  courses, parks, the beach (umbrellas, lifeguard towers, palms).

Saves keep money, inventory and garage cars across a map change; the position is used only when the save's
`map` matches.
