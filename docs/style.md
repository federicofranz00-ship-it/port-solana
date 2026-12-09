# Project Americas — Style Bible

The rules every sprite follows so that thousands of generated images look like one game.

## 1. Camera

- **Straight top-down, orthographic, 90° overhead.** We look down on the roof of the car and the
  top of the head. No side walls, no perspective, no isometric angle, no vanishing point.
- The only exception: very tall buildings may show a tiny parapet lip on the roof edge.
- **Facing:** in source images vehicles point **up** (front at the top of the image).
  Characters face **up** too. The pipeline rotates them to face **+x (right)**, the engine's 0° angle.

## 2. Light

- Sunny, subtropical midday light from the **top-left**.
- **Generated sprites have no cast shadow on the ground.** The engine adds drop shadows
  consistently (offset toward the bottom-right). Soft ambient occlusion and form shading inside the
  object are welcome.
- No baked reflections of a specific environment.

## 3. Look

- **Painterly-realistic, high detail, crisp silhouettes.** Think premium hand-painted 2D game
  art: real materials (paint clear-coat, chrome, rubber, concrete, terracotta, palm fronds), but
  slightly simplified and readable when small.
- Clean edges, no film grain, no text, no logos, no watermarks, no UI.
- Real-world brands are never shown. Vehicles are original designs inspired by broad classes
  (compact hatchback, mid-size sedan, muscle coupe…), never a recognizable real model.

## 4. Palette

Warm subtropical coastal city at golden midday.

| Role | Colors |
|---|---|
| Asphalt | warm dark greys `#2b2b2e` `#3a3a3d`, sun-faded patches |
| Concrete / sidewalk | `#b9b4aa` `#cfc9bd`, light warm grey |
| Pastel architecture | coral `#ff8a7a`, peach `#ffc9a3`, mint `#a8e6cf`, sky `#8fd3f4`, lemon `#ffe29a`, white stucco `#f3efe6` |
| Roofs | terracotta `#c8693f`, tar grey `#55575c`, white membrane `#e6e6e2` |
| Vegetation | palm green `#4c8c3a` `#79b04a`, dry grass `#b8b06a` |
| Accents | neon pink `#ff4fa3`, neon teal `#2de2d2`, sunset orange `#ff9248` |

## 5. Backgrounds and cut-outs

- Sprites (anything that is not a tiling texture) are generated on a **flat, pure magenta
  background `#FF00FF`** with no gradient, no floor and no shadow. The subject must not contain magenta.
- Tiling textures (asphalt, sidewalk, grass, sand, water) fill the whole frame edge to edge and
  must tile seamlessly.

## 6. Scale

The engine works in meters. **Art is stored at 64 px per meter** (2× the 32 px/m game scale, so it
stays sharp when zoomed in and on high-DPI screens).

| Asset | Real size | Stored size |
|---|---|---|
| Person (shoulders) | 0.55 × 0.35 m | ~36 × 24 px (parts drawn larger, then scaled) |
| Compact car | 4.0 × 1.75 m | 256 × 112 px |
| Mid-size sedan | 4.8 × 1.85 m | 307 × 118 px |
| Palm tree crown | ~5 m wide | ~320 px |
| Texture tile | 4 × 4 m | 256 × 256 px |

## 7. Vehicles

- Generated in **clean white paint** so the mod shop can recolor them. The pipeline derives a
  paint mask (bright, low-saturation pixels) that the tint shader uses.
- Windows dark-tinted glass, black rubber tires barely visible beyond the body, chrome trim minimal.
- **Opening layers** come from image edits of the same car: *driver door removed showing seat and
  dashboard*, *hood removed showing engine bay*, *trunk lid removed showing empty cargo area*.
  Door, hood and trunk pieces are cut out with the rig polygons.

## 8. Characters

- Original characters only, never modelled on a character from another game. The protagonist (working design): a man in his mid-thirties with warm brown skin, close-cropped black hair with a skin fade, a thin mustache, athletic build, sky-blue short-sleeve camp-collar shirt with a coral chest stripe, charcoal chinos, white sneakers.
- First a **whole-body overhead sprite** (`chr_<name>_topdown`): seen from the ceiling, facing up,
  only the top of the head, the shoulders, the forearms at the sides and the sneaker toes visible.
  This is the look target and a fallback body.
- Then the **rig parts** are an edit of that sprite, "exploded" with magenta gaps: torso in the
  centre (chest stripe at the front edge), head above, arms far left and right reaching forward,
  sneakers below. The pipeline names the pieces by position around the torso, so the layout
  matters more than the order. Legs are hidden under the torso in a top-down view.
- Resting arms are drawn full length and **foreshortened by the engine** (scale along the arm
  ~0.55), so one arm sprite covers resting, swinging, reaching and aiming.

## 9. Prompt template

Every prompt is assembled as `STYLE PREFIX + asset prompt + background rule + NEGATIVE`.

**STYLE PREFIX**
> Top-down 2D game asset, straight overhead orthographic view looking directly down (90 degrees),
> no perspective, no side faces visible. Painterly-realistic premium hand-painted game art,
> crisp clean silhouette, rich material detail, warm subtropical midday light from the top-left,
> soft form shading, no cast shadow on the ground.

**BACKGROUND (sprites)**
> Isolated on a perfectly flat solid pure magenta (#FF00FF) background, nothing else in the image.

**BACKGROUND (textures)**
> Seamless tileable texture filling the entire square frame edge to edge, uniform lighting, no vignette.

**NEGATIVE**
> No text, no letters, no logos, no watermark, no brand names, no UI, no frame, no border,
> no isometric angle, no 3/4 view, no drop shadow, no ground plane.
