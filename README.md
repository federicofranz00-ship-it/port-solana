# Project Americas

A 2D top-down open-world crime sandbox that runs in the browser: free roam in a fictional
sunny coastal city, with robberies, cars you can customize, living NPCs and a wanted system.

**Status:** pre-alpha (Step 1 of 16: engine foundation). See [PLAN.md](PLAN.md) for the roadmap.

## Controls

| Action | Keyboard / mouse | Gamepad |
|---|---|---|
| Move | WASD / arrows | Left stick / D-pad |
| Sprint / walk | Shift / Alt | A / L3 |
| Aim | Right mouse | LT + right stick |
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
  ui/       Preact HTML overlay (HUD, menus, debug)
```
