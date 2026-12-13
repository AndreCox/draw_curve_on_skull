/**
 * Shrink-wrap surface picking for thin-shell skull STLs.
 *
 * The skull slices have small holes. A click whose ray passes through a
 * hole enters the shell interior and would otherwise land on the inner
 * wall or the far side — the "clipping through" bug. chooseSurfaceHit()
 * keeps the pen shrink-wrapped to the near exterior:
 *
 *   - first hit facing the ray (normal · rayDir < 0) → accept it;
 *   - first hit facing away (ray entered through a hole/edge) → flagged
 *     frontFace=false, and the caller shrink-wraps the entry point back
 *     onto the nearest mesh surface via the centroid kd-tree.
 *
 * Pure function — no three.js: hits are { point: {x,y,z}, normal:
 * {x,y,z}|null } sorted near→far (three.js Raycaster order); rayDir is
 * normalized.
 */
export function chooseSurfaceHit(hits, rayDir) {
  if (!hits || hits.length === 0) return null;
  const first = hits[0];
  const n = first.normal;
  if (!n) return { point: first.point, frontFace: true }; // no normal info: accept
  const dot = n.x * rayDir.x + n.y * rayDir.y + n.z * rayDir.z;
  return { point: first.point, frontFace: dot < 0 };
}