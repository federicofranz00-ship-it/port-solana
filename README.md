# Project Americas

A 2D top-down open-world crime sandbox that runs in the browser: free roam in a fictional
sunny coastal city, with robberies, cars you can customize, living NPCs and a wanted system.

**Status:** pre-alpha (Step 10 of 16: police and the wanted level). See [PLAN.md](PLAN.md) for the roadmap.

## Controls

| Action | Keyboard / mouse | Gamepad |
|---|---|---|
| Move | WASD / arrows | Left stick / D-pad |
| Sprint / walk | Shift / Alt | A / L3 |
| Aim | Right mouse | LT + right stick |
| Shoot / punch / swing | Left click | RT |
| Reload | R | RB |
| Weapon wheel | Hold F | Hold LB |
| Pick a weapon | 1–7, mouse wheel while aiming | |
| Crouch (cover) | C | |
| Hands up (surrender) | X | |
| Respray at a garage door | Q (in the car) | |
| Enter / leave a car, interact | E / Q | Y / X |
| Inventory | Tab / I | |
| Zoom | Mouse wheel, + / - | |
| Pause | Esc / P | Start |
| Debug overlay | F3 | Back |

## Development

```powershell
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build into dist/
```

Stack: TypeScript, Vite, PixiJS v8, planck.js, Preact. Deployed on Vercel from `main`.

### Layout

```
src/
  engine/   loop, input, camera, ECS, physics (game-agnostic)
  game/     components, systems, world setup
  combat/   weapons, damage, shooting, gunfighter AI
  peds/     pedestrians, sidewalk graph, time of day
  police/   wanted level, police units, pursuit, roadblocks, helicopter
  traffic/  road graph and traffic drivers
  vehicles/ vehicle simulation, boarding, effects
  ui/       Preact HTML overlay (HUD, menus, debug)
```
