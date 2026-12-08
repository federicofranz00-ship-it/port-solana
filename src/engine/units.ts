/** Pixels per meter at zoom 1. All gameplay and physics code works in meters. */
export const PPM = 32;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Shortest-path angle interpolation (radians). */
export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
