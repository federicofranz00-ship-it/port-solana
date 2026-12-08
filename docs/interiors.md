# Interiors

Every building has a walk-in interior. Interiors are built **in place**, under the building's
footprint: there is no loading screen and no teleport. Walking through a door fades the roof,
dims the street around the building and lights up the rooms.

## How it fits together

| File | What it does |
| --- | --- |
| `src/interior/plan.ts` | Procedural floor plans: rooms, walls, doors, windows, stairs, furniture and lights for a building at a level. |
| `src/interior/handmade.ts` | Hand-authored layouts for the key buildings: the mini-market, gun shop and gas-station store. |
| `src/interior/furniture.ts` | Furniture catalogue: sizes in meters, whether it collides, and a fallback colour. |
| `src/interior/instance.ts` | One building's interior at one level: visuals and physics (walls, furniture, door leaves, garage doors). |
| `src/interior/manager.ts` | Streams instances around the player, handles entering and leaving, fades, stairs, locks and garages. |
| `src/game/interact.ts` | Context prompts (`E` / `Q`), with press and hold actions. |
| `tools/check-interiors.ts` | `npm run check:interiors`: validates every building and every floor. |
| `tools/preview-interiors.ts` | Renders sample floor plans to a PNG contact sheet (dev aid). |

### Local frame

Plans are generated in the building's local frame:

- `u` runs along the front wall (the wall with the main entrance) and `v` points inward. The origin is the first corner of that wall.
- Rooms are axis-aligned rects `[u0, v0, u1, v1]`.
- The interior container is placed at the frame origin and rotated to the front wall's angle, so everything inside is drawn directly in `(u, v)` meters.

### Generation

A plan is deterministic, seeded by building id and level. It is built only when the player comes
near, and its steps run in this order:

1. **Layout by building family.**
   - Shops, restaurants and bars: a front room plus back rooms.
   - Houses: living room and kitchen, a hall with the stairs, a bath and bedrooms at the back.
   - Apartments, hotels, offices, clinics and police: a corridor with units off it, a lobby on the ground floor, a stair core, and an elevator when there are 4 or more floors.
   - Motels: each room has its own street door.
   - Warehouses, garages and workshops: a hall with a carved-out office and restroom.
2. **Street doors** from the map's entrances. Back and service doors, and about half of all homes, are locked.
3. **Reachability repair:** any room without a way in gets a door to a reachable neighbour.
4. **Walls** come from the room edges, merged per line, plus the footprint. Door gaps are then cut out of them.
5. **Windows** go on exterior walls of rooms that should have them.
6. **Furniture rules** per room kind. Doorways and stairs are kept clear.
7. **Lights:** about one per 5 m.

Taller buildings have a floor per storey; the roof is level `levels`. Stairs (and elevators) sit
in the same spot on every floor. Only the current floor is built. A single-storey building has
no roof access.

### Runtime

- **Building and dropping instances.** Buildings within 26 m of the player get an instance (at most two new ones per frame), and they are dropped beyond 40 m. While an instance exists, the building's solid footprint body is switched off and its walls and furniture collide instead (one static body with box fixtures).
- **Doors** are dynamic leaves on revolute joints. They swing either way up to ±100°, and a motor springs them shut. The player opens them by walking into them.
  - Locked leaves are static. Hold **E** for 2.5 s next to one to pick the lock.
  - Garage doors roll up and down with **E**.
  - Inner doors only get physics while the player is inside the building.
- **Drawing order** (`zIndex` in the object layer):

  | Layer | zIndex |
  | --- | --- |
  | Street dim overlay | 34 |
  | Interior | 35 |
  | Door leaves of the building you're in | 36 |
  | Player indoors | 37 |
  | Door leaves seen from the street | 12 |

- **Stairs and elevators:** stand on them and press **E** to go up or **Q** to go down. The roof is reached by the stairs only.

## Art

Floor textures (`tex_floor_<material>`) and furniture sprites (`int_<item>`) come from the
`interiors` prompt pack (`assets/prompts/interiors.json`).

- Furniture sprites are painted with the item's back at the top of the image. They are scaled to fit the item's footprint, keeping their proportions.
- Anything missing falls back to the vector drawings in `instance.ts`.

## Checking

```
npm run check:interiors          # all buildings, all floors
npx tsx tools/check-interiors.ts --verbose
npx tsx tools/preview-interiors.ts out.png b1 b83:2
```

The check fails if any building has:

- no rooms, or no street door;
- a room that can't be walked into;
- a floor whose stairs don't line up with the floor below;
- a room outside the footprint;
- furniture outside its room, or overlapping other furniture or the stairs.
