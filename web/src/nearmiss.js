/**
 * Shrink-wrap snapping for rays that miss or mis-hit the skull:
 *
 *  - nearestSurfaceOnRay(): near-miss fallback — the ray passed close to
 *    the skull (just off the silhouette, or through a hole too small to
 *    hit reliably); snap to the nearest surface point within a threshold.
 *  - nearestNearSideOnRay(): clip-through guard — the ray hit an inner or
 *    far wall (through an opening), or entered backwards through a hole;
 *    snap to the nearest CAMERA-FACING NEAR-SIDE surface point along the
 *    ray, so the pen never lands on the far side of the skull.
 *
 * Together with pickfilter.js this makes drawing "almost shrink-wrap" the
 * skull: clicks stay on the visible near exterior even where the shell
 * has holes and openings.
 *
 * Pure functions — sample along the ray inside the mesh bounds, use the
 * centroid kd-tree to find the closest surface point, and keep the one
 * whose perpendicular distance to the ray is smallest. No three.js.
 */

import { kdNearest } from "./kdtree.js";
import {
  projectPointToMesh,
  projectOntoFacet,
  facetNormalAt,
} from "./geometry.js";

/** Max perpendicular distance (mm) from the ray for a near-miss snap. */
export const NEAR_MISS_SNAP_MM = 3.0;
/** Max perpendicular distance (mm) for the near-side clip-through snap. */
export const NEAR_SIDE_SNAP_MM = 8.0;

const SAMPLE_STEP_MM = 2.0;
const REFINE_STEP_MM = 0.25;
const REFINE_WINDOW_MM = 2.0;

/**
 * Ray–AABB slab intersection → [t0, t1] parameter range where the ray is
 * inside the (padded) bounds, or null when it never enters. `pad`
 * inflates the box so rays passing just outside still get sampled.
 */
function rayBoundsT(o, d, bounds, pad) {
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
  if (t1 < t0) return null;
  return [t0, t1];
}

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

  // Inflate the bounds by the threshold so rays passing just outside the
  // mesh box (the near-miss case) still get sampled.
  const tRange = rayBoundsT(o, d, bounds, thresholdMm + 1e-6);
  if (!tRange) return null; // ray never enters the bounds
  const [t0, t1] = tRange;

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

/**
 * Nearest CAMERA-FACING NEAR-SIDE surface point to the ray — the
 * clip-through guard for thin shells with openings.
 *
 * A ray that slipped through an eye socket / foramen / hole can hit the
 * far wall's INNER surface, which is front-facing from the cavity side
 * (normal · rayDir < 0) and would be accepted verbatim; and a backwards
 * hole entry projects to the nearest centroid, which can still be the
 * far wall. Both land the pen on the wrong side. This search marches the
 * ray, projects each sample onto the mesh, and keeps only surface points
 * that pass BOTH tests:
 *
 *   (a) near-side hemisphere: (P − center)·(camPos − center) > 0
 *   (b) camera-facing facet:  n·(camPos − P) > 0   (winding-order normal)
 *
 * then returns the valid point closest to the ray (perpendicular distance
 * ≤ thresholdMm), or null when no camera-facing bone lies under the ray —
 * the caller rejects the click instead of clipping through.
 *
 * ray: { origin: [x,y,z], direction: [x,y,z] (normalised) }
 * mesh: working mesh { positions, tree }; bounds: AABB as plain arrays
 * camPos: camera position [x,y,z] (world space; the skull mesh carries an
 *         identity transform, so world == mesh space)
 * center: skull centre [x,y,z] (hemisphere reference — mean vertex)
 */
export function nearestNearSideOnRay(
  ray,
  mesh,
  bounds,
  camPos,
  center,
  thresholdMm = NEAR_SIDE_SNAP_MM
) {
  if (!mesh || !bounds || !camPos || !center) return null;
  const o = ray.origin;
  const d = ray.direction;
  const tRange = rayBoundsT(o, d, bounds, thresholdMm + 1e-6);
  if (!tRange) return null;
  const [t0, t1] = tRange;

  // Unit "towards the camera" direction from the skull centre.
  let nx = camPos[0] - center[0];
  let ny = camPos[1] - center[1];
  let nz = camPos[2] - center[2];
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;

  let best = null;
  let bestT = 0;
  const consider = (t) => {
    const s = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
    const f = kdNearest(mesh.tree, s);
    const p = projectOntoFacet(s, mesh, f);
    // (a) near-side hemisphere test.
    if (
      (p[0] - center[0]) * nx +
        (p[1] - center[1]) * ny +
        (p[2] - center[2]) * nz <=
      0
    )
      return;
    // (b) camera-facing facet normal (winding order; verified against the
    // STL file normals on the reference skull).
    const n = facetNormalAt(mesh, f);
    if (
      n[0] * (camPos[0] - p[0]) +
        n[1] * (camPos[1] - p[1]) +
        n[2] * (camPos[2] - p[2]) <=
      0
    )
      return;
    // Perpendicular distance from p to the ray.
    const vx = p[0] - o[0];
    const vy = p[1] - o[1];
    const vz = p[2] - o[2];
    const tProj = vx * d[0] + vy * d[1] + vz * d[2];
    if (tProj < t0 - 1 || tProj > t1 + 1) return;
    const dist = Math.hypot(
      vx - tProj * d[0],
      vy - tProj * d[1],
      vz - tProj * d[2]
    );
    if (dist <= thresholdMm && (!best || dist < best.dist)) {
      best = { point: p, dist };
      bestT = t;
    }
  };
  const march = (ta, tb, step) => {
    const n = Math.max(Math.ceil((tb - ta) / step), 1);
    for (let i = 0; i <= n; i++) consider(ta + ((tb - ta) * i) / n);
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