export const RADIAL_SPAWN_RADIUS = 900;

/**
 * Maps the renderer's monotonic node index onto one full turn. The caller
 * supplies the number of nodes it can actually admit, so a bounded working set
 * still occupies the complete circle when the canonical graph is larger.
 */
export function radialSpawnPosition(index: number, expectedNodes: number, radius = RADIAL_SPAWN_RADIUS): [number, number] {
  const count = Math.max(1, Math.floor(expectedNodes));
  const normalized = Math.max(0, Math.floor(index)) / count;
  const angle = normalized * Math.PI * 2;
  const x = Math.cos(angle) * radius, y = Math.sin(angle) * radius;
  return [Math.abs(x) < 1e-10 ? 0 : x, Math.abs(y) < 1e-10 ? 0 : y];
}
