# Project Americas — 2D Top-Down Open-World Crime Sandbox

Development name: **Project Americas** (a just-for-fun codename; the final name is still open). An original game in the open-world crime genre:
one original protagonist, a fictional sunny coastal city, free roam only (no story yet).
No names, characters, logos, map layout or art from any existing game.

---

## 1. Tech stack (decided)

| Area | Choice | Why |
|---|---|---|
| Language / build | TypeScript + Vite | Fast dev loop, static build that Vercel hosts for free |
| Rendering | PixiJS v8 (WebGL/WebGPU) | Thousands of sprites, filters (lighting, tint, rain), render textures for map chunks |
| Physics | planck.js (Box2D port) | Real rigid bodies: car collisions, hinged doors (revolute joints), props, pedestrians |
| Vehicle model | Custom tire/slip model on top of planck | Per-vehicle handling (grip, drift, drivetrain, gears, mass) |
| Audio | Howler.js + Web Audio | Engine pitch by RPM, sirens with doppler, positional sound |
| UI | HTML/CSS overlay (Preact) | Menus, phone, shops, minigames, mod shop |
| Save | IndexedDB | Cash, garage, car mods, trunk contents, stats |
| Asset tools | Node scripts + `sharp` | Image generation, background removal, trimming, atlas packing |
| Hosting | GitHub repo → Vercel (auto deploy on push) | Public link that anyone can play |

## 2. Core architecture

- **World units**: 1 m = 32 px at zoom 1. Camera zooms out with speed.
- **Map = road graph, not tiles.** Roads are splines (curves, bends, irregular angles, different widths),
  each with lanes, direction, speed limit and markings. Intersections, sidewalks, crosswalks and the
  **lane graph** used by traffic are generated from that data. The map is baked into chunk textures
  (1024 px) and streamed around the player. A built-in **map editor** (dev-only page) is used to draw
  and adjust the city.
- **Simulation bubble**: full AI and physics near the player; cheap, abstract simulation farther away;
  spawn and despawn at the edges.
- **Entities + systems**: a light entity/component layout (Transform, Body, Sprite, Vehicle, Ped, AI,
  Inventory, Interactable, Witness, Wanted…), with systems that update each frame.
- **Vehicles are rigs, not one sprite**: body, door L/R (rear doors on 4-door cars), hood/frunk,
  trunk, 4 wheels (they steer), lights, damage overlays, and an "opening" layer (cabin, engine bay,
  cargo area) shown under each part. Each part has a hinge point and an opening angle or
  "flip" (hood and trunk are drawn squashing or flipping up). Rig data is stored as JSON per model.
- **Characters are layered rigs**: legs, torso, arms, head and hair/hat, plus held item, animated
  procedurally (walk, run, sprint, crouch, aim, punch, push door, open car door, sit in car,
  hands up, fall, die). This gives smooth animation without hundreds of hand-drawn frames,
  and lets clothing swaps reuse the same rig.
- **Every building has an interior (hard requirement).** No building is a solid box: every one
  has at least one working door and a full interior you can walk into.
  - Interiors sit in place, under the building's footprint. When you step inside, the roof fades out,
    the street dims, and the interior lights up. There's no loading screen and no teleport.
  - A **procedural floor-plan generator** builds interiors per building type (house, apartment,
    store, restaurant, bar, office, warehouse, garage, motel, workshop…). It splits the footprint
    into rooms and corridors, puts doors between rooms, windows on the outside walls, stairs, and
    furniture following each room type's rules. Each building has a fixed seed, so its interior is
    always the same. Interiors are created only when you're nearby.
  - **Key buildings are made by hand** in the editor: robbable stores, gun shops, the safehouse,
    the police station, the hospital, mod shops and pawn shops.
  - **Taller buildings have several floors.** Stairs and elevators switch floors, only the current
    floor is drawn, and the roof can be reached too.
  - Locked buildings can be lockpicked or broken into (house break-ins), and NPCs live and work inside.
  - A dev check (`npm run check:interiors`) fails the build if any building has no interior or no door.

## 3. Art pipeline (Nano Banana via Google Flow, driven in the browser)

1. A **style bible** (`docs/style.md`): straight top-down (orthographic) camera, sun from the
   top-left, painterly-realistic look, color palette, and pixel scale per asset type.
2. Prompts live in `assets/prompts/*.json` (style prompt + asset prompt + which reference images
   to attach, to keep cars and people consistent). Claude opens Google Flow in the built-in
   browser (you stay signed in there), selects the newest Nano Banana model, pastes each prompt,
   attaches the reference images and generates 4 variations at a time on a flat chroma-key
   background (#FF00FF).
3. Claude reviews every variation on screen, keeps the best, and re-prompts when none fit
   (too much perspective, wrong angle, inconsistent lighting, bad shape).
   The chosen images are downloaded in **batches**: Claude lists the files of each batch and
   you approve the batch in chat. Raw downloads go to `assets/raw/`.
4. Post-processing: chroma-key removal → trim → resize to target scale → outline/shadow pass →
   pack into atlases.
5. Vehicle parts: generate the closed car, then use image editing ("same car, driver door removed,
   cabin visible", "hood open, engine bay visible", "trunk open, cargo area visible") to get the
   opening layers; door/hood/trunk shapes are cut out with the polygons from the rig editor.
6. A **review gallery page** (`/dev/gallery`) shows every asset with its alternatives so you can
   swap choices too.

Volume guide: about 600 final sprites × ~5 variations ≈ 3,000 generations, spread across all
steps. This includes a library of ~200 interior pieces (floors, walls, furniture, appliances,
shelves, beds, desks, plants) that the floor-plan generator reuses across every building. Flow's daily limits and credits apply. Generating in the browser is slower than an API,
so art-heavy steps (2, 5, 6, 8, 13) take longer.

## 4. Feature checklist (must-haves are in bold)

- **Robberies**: **stores, mini-markets, gun shops, gas stations**, liquor stores, ATMs, house break-ins
  at night; clerk AI (complies, stalls, presses a silent alarm, or fights back); register emptying; back-room **safe**.
- **Minigames**: **safe cracking** (dial with audio/rumble clicks), **hotwiring** (wire matching under
  time pressure), **lockpicking** (pick angle + tension), register (hold and fill), ATM skimmer.
- **Cars**: **per-vehicle handling**, **trunk/frunk storage** (grid inventory sized per car), hood/engine
  bay, **customization** (paint, pearl, wheels, tint, livery, plate, spoiler, engine/brakes/suspension/turbo
  upgrades that change handling), damage (dents, smoke, fire, popped tires), radio, horn, lights, indicators.
- **Animations**: **pushing doors** (physics hinge), **getting in/out of cars** (walk to door → open → sit → close),
  carjacking (pull the driver out), hands up, ragdoll-lite falls.
- **NPCs**: **schedules and jobs** (clerks, delivery drivers, taxi drivers, gardeners, construction,
  joggers, cops on patrol), **mugging** (aim → hands up → drop wallet), **car theft**, reactions
  (flee, fight, film you, call police), crowd panic.
- **Police**: **witness → phone call → dispatch** (stop the call by intimidating or knocking out the witness),
  **1–5 stars**, last-known-position search zone, line of sight, pursuit AI, PIT maneuvers, roadblocks,
  spike strips, helicopter (4★+), SWAT vans (5★), busted/wasted, losing heat (hide, change car, repaint).
- **Map**: **irregular roads**, **lanes**, **traffic lights**, stop signs, one-ways, roundabouts, highway with
  ramps, bridges, alleys, parking lots, gas stations, beach, port/industrial area, suburbs, downtown, swamp/countryside.
- **Interiors**: **every building has a walk-in interior** (procedural floor plans plus hand-made key
  buildings), working doors, multiple floors with stairs/elevators, roof fade, lights inside, furniture
  and props, lockable doors, NPCs living and working inside.
- **Traffic**: lane following, lights, yielding, lane changes, honking, crash reactions, parked cars, buses.
- Extras: day/night, weather (rain lowers grip), headlight lighting, minimap + GPS route, phone, safehouse
  and garage, saving, side jobs (taxi, delivery, tow, street races, cars stolen to order), weapon wheel,
  gamepad support, settings menu.

---

## 5. Build steps — one prompt each

Run them in order; each one ends with a playable build pushed to GitHub and deployed to Vercel.
Paste the prompt into a new message (or a new session in this folder).

### Step 1 — Foundation, repo and deploy pipeline
```
Read PLAN.md. Do Step 1: scaffold the project (Vite + TypeScript + PixiJS v8 + planck.js + Preact
for UI), with the folder structure from PLAN.md section 2: game loop with fixed-timestep physics,
input (keyboard, mouse, gamepad), camera with smooth follow and speed zoom, entity/system layout,
debug overlay (FPS, entity count, physics debug draw toggled with F3). Put a placeholder player
(circle) in a gray test world with a few boxes. Create a public GitHub repo "port-solana" (since renamed "project-americas"), push,
link it to a Vercel project so every push to main deploys, and give me the live URL.
```

### Step 2 — Art direction and asset pipeline
```
Read PLAN.md. Do Step 2: write docs/style.md (the style bible), then build the asset pipeline in
tools/: prompt files in assets/prompts, generation in Google Flow through the built-in browser
(newest Nano Banana model, reference images, 4 variations, chroma-key background, batch
downloads I approve), post-processing with sharp (key out, trim, scale, shadow), atlas packer, and the /dev/gallery
page. Generate a style test pack: 1 sedan (with door/hood/trunk opening layers), the protagonist's
layered parts, 1 road + sidewalk sample, 1 store roof and 1 palm tree. Review the variations
yourself, keep the best, re-prompt the bad ones, then show me the pack so I can approve the look
before we mass-produce assets.
```

### Step 3 — Road graph, map data and map editor
```
Read PLAN.md. Do Step 3: the map system. Data format for spline roads (lane count per direction,
widths, speed limit, one-way, markings), auto-generated intersections (with traffic-light or
stop-sign control), sidewalks, crosswalks, curbs and the lane graph. Chunked baking to textures
with streaming. A dev map editor (/dev/editor) to draw/move/curve roads and place lots, buildings
and props. Every building has a footprint, a type, a floor count and entrances facing the
sidewalk or alley (each building will get an interior in Step 4). Build the first district (~1.5 x 1.5 km: downtown blocks with irregular streets, one
avenue with a median, one roundabout, a gas station, a mini-market and a gun shop lot). Add a
minimap. Generate the road, sidewalk, building and prop art the district needs.
```

### Step 4 — Player on foot, doors and interiors
```
Read PLAN.md. Do Step 4: the protagonist's layered rig with procedural animation (idle, walk,
run, sprint, crouch, turn, punch, hands up, fall), collision with the world, an interaction
system (context prompts on E), physics-hinged doors that the player pushes open (and that swing
back), and the interior system: EVERY building must have a walk-in interior (see PLAN.md
section 2). Build the in-place interior renderer (roof fade, dimmed exterior, interior lights),
the procedural floor-plan generator by building type (rooms, corridors, inner doors, windows,
stairs, furniture rules, fixed seed per building, created only when nearby), floors with
stairs/elevators, locked doors, and the `check:interiors` script. Hand-make the mini-market,
gun shop and gas-station store interiors. Generate the interior art library (floors, walls,
furniture, appliances, shelves) and confirm every building in the first district can be entered.
```

### Step 5 — Vehicles: physics, handling and rigs
```
Read PLAN.md. Do Step 5: vehicle physics (tire slip model, drivetrain FWD/RWD/AWD, gears, rev
limiter, handbrake drifts, weight transfer feel, braking/ABS, surface grip) with handling defined
per vehicle in data files. Vehicle rigs: separately animated doors, hood/frunk, trunk, steering
wheels, lights, indicators. The full enter/exit animation (walk to the nearest door, open it,
get in, close it; reverse on exit; leave door open when bailing out at speed), carjacking with
the driver pulled out, locked cars. Damage: dents per zone, smoke, fire, explosion, tire pops.
Build a small rig editor at /dev/rig to set part polygons and hinges. Start with 6 vehicles:
compact, sedan, muscle car, sports car, SUV, pickup, plus the police cruiser.
```

### Step 6 — Trunk, inventory and the vehicle roster
```
Read PLAN.md. Do Step 6: inventory system (player pockets + bag, grid trunk/frunk per vehicle sized
by type, drag-and-drop UI, items with size/weight/value: cash bags, jewelry, electronics, weapons,
ammo, tools like lockpicks and drill). Opening the trunk plays the trunk animation; mid-engine cars
use the frunk. Expand the roster to ~20 vehicles (compacts, sedans, muscle, sports, supercar,
SUVs, pickups, van, box truck, bus, taxi, motorcycle, scooter, police SUV) with distinct handling,
generating and reviewing their art.
```

### Step 7 — Traffic AI and traffic lights
```
Read PLAN.md. Do Step 7: traffic. Signal controllers with phases (protected left turns where
roads are big), stop signs, yielding, lane following on the lane graph, lane changes,
turning at intersections, following distance, reaction to the player (honk, swerve, stop,
road rage, flee), crash reactions, parked cars, buses with stops, spawning/despawning in the
simulation bubble, and a density setting. Add a GPS route on the minimap.
```

### Step 8 — Pedestrians and NPC life
```
Read PLAN.md. Do Step 8: pedestrians. Sidewalk/crosswalk navigation (navmesh from map data),
waiting at crosswalk signals, daily schedules (home → work → errands) and visible jobs: store
clerks, delivery drivers unloading vans, taxi drivers picking up fares, gardeners, construction
workers, joggers, people at bus stops. Reactions: flee, fight back, film, call police
(witness system with a call timer), crowd panic. Mugging: aim or threaten → hands up → hand over
wallet; stealing NPC cars; NPCs entering/exiting their own cars with the same animations; NPCs
going in and out of buildings and living/working inside interiors (cooking, sleeping, serving at
counters, office work). Generate
varied NPC parts (bodies, outfits, heads) for the layered rig.
```

### Step 9 — Combat and weapons
```
Read PLAN.md. Do Step 9: health/armor, melee (fists, bat, knife), firearms (pistol, SMG, shotgun,
rifle) with aim cone, recoil, reload, ammo, bullet tracers, hit reactions, cover-lite (crouch behind
objects), drive-by from vehicles, weapon wheel, death → hospital respawn with a fee. NPC/cop
combat AI. Generate weapon icons and held-weapon sprites.
```

### Step 10 — Police and the wanted system
```
Read PLAN.md. Do Step 10: crimes produce heat only when seen or reported (witness calls, cameras
in stores, cops' line of sight). 1–5 stars with escalating response: patrol cars, more units,
roadblocks and spike strips, helicopter with a searchlight at 4★, SWAT at 5★. Search zone around
the last known position, cops searching it, evasion (break line of sight, hide in alleys/garages,
switch car, repaint at a mod shop). Pursuit AI with PIT maneuvers and boxing in, cops on foot,
arrest (busted: lose weapons and some cash) and surrender. Sirens, radio chatter text, stars HUD.
```

### Step 11 — Robberies and minigames
```
Read PLAN.md. Do Step 11: robbery system. Hold-ups at mini-markets, liquor stores, gas stations
and gun shops: aim at the clerk → clerk AI (comply, stall, silent alarm, fight back, shotgun under
the counter for gun shops) → register (hold-to-fill minigame) → back-room safe. Minigames:
safe cracking (rotating dial, listen for clicks, rumble on gamepad), hotwiring (wire puzzle under
time pressure, alarm chance), lockpicking (cars and back doors), ATM skimmer. Loot goes to
pockets/bag/trunk; sell hot goods at a pawn shop or fence. Store cooldowns, cameras that add
heat, and "casing" a store (spot cameras and exits) before hitting it.
```

### Step 12 — Economy, shops, car customization and saving
```
Read PLAN.md. Do Step 12: cash and bank, gun shop purchases, clothing store (swaps rig layers),
mod shop with a live preview: paint (primary/secondary, metallic/pearl/matte via tint shader),
wheels, window tint, livery, plates, spoilers/body kits, and performance upgrades (engine,
transmission, brakes, suspension, turbo, tires) that change the handling data. Safehouse
with a garage that stores modded cars, sleeping to save, and IndexedDB save/load with
autosave. Pay-and-spray resets heat.
```

### Step 13 — Full city
```
Read PLAN.md. Do Step 13: expand the map with the editor into the full city: downtown, beach
strip with a boardwalk, wealthy island/hills, suburbs with houses, industrial port with
container yards, airport edge, swamp/countryside roads, a highway loop with ramps and bridges,
alleys and parking garages. Place shops, robbable stores, gun shops, mod shops, pawn shops,
gas stations, hospital, police stations. Every building in the city must have a walk-in
interior: add the floor-plan rules and furniture sets each new building type needs (villas,
hotels, offices, warehouses, bars, restaurants, hangars), hand-make the hospital and police
station, and make `check:interiors` pass for the whole map. Generate the district art sets
(buildings, roofs, vegetation, props, water/shoreline, interior furniture) and keep it
performant (chunk streaming, culling, interiors built only near the player).
```

### Step 14 — Side jobs and activities
```
Read PLAN.md. Do Step 14: player jobs and activities: taxi fares, package delivery, tow truck,
street races with checkpoints, "cars to order" export list (steal specific models, deliver
undamaged to the docks), house break-ins at night, random street events (muggings in progress,
car chases, broken-down cars). Phone UI with an app for jobs and contacts.
```

### Step 15 — Atmosphere and polish
```
Read PLAN.md. Do Step 15: day/night cycle with a light map (headlights, street lights, neon,
police light bars), weather (rain with wet-road reflections and lower grip, storms), particles
(tire smoke, sparks, debris, muzzle flash), skid marks, audio (engine sounds by RPM, tires,
sirens, footsteps, ambience, original/royalty-free radio music), screen shake, HUD and menus
polish, settings (graphics, audio, controls rebinding), gamepad support everywhere.
```

### Step 16 — Performance, QA and launch
```
Read PLAN.md. Do Step 16: profile and optimize (aim for 60 FPS on a mid laptop), fix bugs found
by playing through every system, loading screen with asset streaming, a title screen, a controls
page, Open Graph preview image for the link, Vercel Web Analytics, and a final production deploy.
Give me a list of what to build next (story missions, second protagonist, multiplayer…).
```

---

## 6. What the user needs to provide

1. **Image generation** (needed from Step 2): sign in to Google Flow in the built-in browser
   pane when asked. Keep that sign-in. Approve each download batch in chat.
2. **Vercel**: a Vercel account; install the CLI (`npm i -g vercel`) and run `vercel login`,
   or connect the GitHub repo in the Vercel dashboard.
3. **GitHub**: already signed in with `gh`. ✔
4. Optional: an ElevenLabs (or similar) key for generated sound effects; otherwise CC0 sounds.
