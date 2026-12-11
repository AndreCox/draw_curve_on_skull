/**
 * Near-miss shrink-wrap: when a ray passes close to the skull but misses
 * (just off the silhouette, or through a hole too small to hit reliably),
 * find the nearest surface point to the ray within a threshold so the pen
 * still lands on the skull instead of being rejected. Together with
 * pickfilter.js (hole entries snap back to the near side) this makes
 * drawing "almost shrink-wrap" the skull.
 *
 * Pure function — samples along the ray inside the mesh bounds, uses the
 * centroid kd-tree to find the closest surface point, and keeps the one
 * whose perpendicular distance to the ray is smallest. No three.js.
 */

import { projectPointToMesh } from "./geometry.js";

/** Max perpendicular distance (mm) from the ray for a near-miss snap. */
export const NEAR_MISS_SNAP_MM = 3.0;

const SAMPLE_STEP_MM = 2.0;
const REFINE_STEP_MM = 0.25;
const REFINE_WINDOW_MM = 2.0;

/**
 * ray: { origin: [x,y,z], direction: [x,y,z] (normalised) }
 * mesh: working mesh { positions, tree } from geometry.js
 * bounds: { min: [x,y,z], max: [x,y,z] } — the mesh's AABB as plain arrays
 *
 * Returns { point: [x,y,z], dist: number } | null when no surface point
 * lies within thresholdMm of the ray.
 */
export function nearestSurfaceOnRay(
  ray,
  mesh,
  bounds,
  thresholdMm = NEAR_MISS_SNAP_MM
) {
  if (!mesh || !bounds) return null;
  const o = ray.origin;
  const d = ray.direction;

  // Ray–AABB intersection (slab method) → t range inside the bounds,
  // inflated by the threshold so rays passing just outside the mesh box
  // (the near-miss case) still get sampled.
  const pad = thresholdMm + 1e-6;
  let t0 = -Infinity;
  let t1 = Infinity;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-12) {
      if (o[a] < bounds.min[a] - pad || o[a] > bounds.max[a] + pad)
        return null; // parallel, outside slab
    } else {
      let ta = (bounds.min[a] - pad - o[a]) / d[a];
      let tb = (bounds.max[a] + pad - o[a]) / d[a];
      if (ta > tb) {
        const tmp = ta;
        ta = tb;
        tb = tmp;
      }
      if (ta > t0) t0 = ta;
      if (tb < t1) t1 = tb;
    }
  }
  t0 = Math.max(t0, 0);
  if (t1 < t0) return null; // ray never enters the bounds

  // Coarse march along the ray; project each sample onto the mesh and keep
  // the surface point with the smallest perpendicular distance to the ray.
  let best = null;
  let bestT = 0;
  const march = (ta, tb, step) => {
    const n = Math.max(Math.ceil((tb - ta) / step), 1);
    for (let i = 0; i <= n; i++) {
      const t = ta + ((tb - ta) * i) / n;
      const p = projectPointToMesh(
        [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t],
        mesh
      );
      const vx = p[0] - o[0];
      const vy = p[1] - o[1];
      const vz = p[2] - o[2];
      const tProj = vx * d[0] + vy * d[1] + vz * d[2];
      if (tProj < ta - 1 || tProj > tb + 1) continue;
      const dist = Math.hypot(
        vx - tProj * d[0],
        vy - tProj * d[1],
        vz - tProj * d[2]
      );
      if (dist <= thresholdMm && (!best || dist < best.dist)) {
        best = { point: p, dist };
        bestT = t;
      }
    }
  };
  march(t0, t1, SAMPLE_STEP_MM);
  if (!best) return null;

  // Refine around the best sample so the snap distance is accurate.
  const r0 = Math.max(t0, bestT - REFINE_WINDOW_MM);
  const r1 = Math.min(t1, bestT + REFINE_WINDOW_MM);
  const saved = best;
  best = null;
  march(r0, r1, REFINE_STEP_MM);
  return best || saved;
}