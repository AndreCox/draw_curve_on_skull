import test from "node:test";
import assert from "node:assert/strict";
import { meshFromFacets } from "../src/geometry.js";
import {
  nearestSurfaceOnRay,
  nearestNearSideOnRay,
  NEAR_MISS_SNAP_MM,
  NEAR_SIDE_SNAP_MM,
} from "../src/nearmiss.js";

/** Synthetic plane mesh at z=0 spanning [-size, size]² (two tris per cell). */
function planeMesh(size = 50, step = 10) {
  const tris = [];
  for (let x = -size; x < size; x += step)
    for (let y = -size; y < size; y += step) {
      tris.push(x, y, 0, x + step, y, 0, x + step, y + step, 0);
      tris.push(x, y, 0, x + step, y + step, 0, x, y + step, 0);
    }
  return meshFromFacets(new Float64Array(tris), tris.length / 9);
}

const bounds = { min: [-50, -50, -1], max: [50, 50, 1] };
const mesh = planeMesh();

test("ray just off the silhouette snaps to the edge point", () => {
  // Vertical ray at x=51.5 misses the plane (max x = 50) but passes 1.5 mm
  // from the edge point [50, 0, 0] → within threshold, unique nearest.
  const r = nearestSurfaceOnRay(
    { origin: [51.5, 0, 10], direction: [0, 0, -1] },
    mesh,
    bounds
  );
  assert.ok(r, "expected a snap");
  assert.ok(Math.abs(r.dist - 1.5) < 0.2, `dist ${r.dist} ≈ 1.5`);
  assert.ok(Math.abs(r.point[0] - 50) < 0.5, `x ${r.point[0]} ≈ 50`);
  assert.ok(Math.abs(r.point[2]) < 1e-6, "snapped point on the plane");
});

test("ray beyond the threshold does not snap", () => {
  // Horizontal ray 3.5 mm above the plane (> 3 mm threshold) → null.
  const r = nearestSurfaceOnRay(
    { origin: [0, 0, 3.5], direction: [1, 0, 0] },
    mesh,
    bounds
  );
  assert.equal(r, null);
});

test("custom threshold widens the snap zone", () => {
  const ray = { origin: [0, 0, 3.5], direction: [1, 0, 0] };
  assert.equal(nearestSurfaceOnRay(ray, mesh, bounds, 2), null); // 3.5 > 2
  const r = nearestSurfaceOnRay(ray, mesh, bounds, 4); // 3.5 ≤ 4
  assert.ok(r && Math.abs(r.dist - 3.5) < 0.3, `dist ${r && r.dist} ≈ 3.5`);
});

test("ray pointing away from the surface returns null", () => {
  // Origin 2 mm above the plane but travelling upwards: the surface lies
  // behind the ray start, so nothing in front can snap.
  const r = nearestSurfaceOnRay(
    { origin: [0, 0, 2], direction: [0, 0, 1] },
    mesh,
    bounds
  );
  assert.equal(r, null);
});

test("ray far outside the inflated bounds returns null", () => {
  const r = nearestSurfaceOnRay(
    { origin: [60, 0, 5], direction: [0, 0, -1] },
    mesh,
    bounds
  );
  assert.equal(r, null);
});

test("missing mesh/bounds → null", () => {
  assert.equal(
    nearestSurfaceOnRay(
      { origin: [0, 0, 2], direction: [0, 0, -1] },
      null,
      bounds
    ),
    null
  );
  assert.equal(
    nearestSurfaceOnRay({ origin: [0, 0, 2], direction: [0, 0, -1] }, mesh, null),
    null
  );
});

// ---------- nearestNearSideOnRay: the clip-through guard ----------

/**
 * Two-plate "shell": a near plate at z=+5 spanning [-20,20]² (normal +z,
 * facing a camera at +z) and a far plate at z=-5 spanning [-40,40]² whose
 * normal is ALSO +z — its face towards the cavity is the far wall's inner
 * surface, front-facing for any ray that slipped through an opening.
 */
function shellMesh() {
  const tris = [];
  const plate = (z, half, step = 10) => {
    for (let x = -half; x < half; x += step)
      for (let y = -half; y < half; y += step) {
        // CCW seen from +z → winding normal +z.
        tris.push(x, y, z, x + step, y, z, x + step, y + step, z);
        tris.push(x, y, z, x + step, y + step, z, x, y + step, z);
      }
  };
  plate(5, 20); // near plate (camera side)
  plate(-5, 40); // far plate, inner face towards the cavity
  return meshFromFacets(new Float64Array(tris), tris.length / 9);
}

const shell = shellMesh();
const shellBounds = { min: [-40, -40, -5], max: [40, 40, 5] };
const shellCam = [0, 0, 100];
const shellCenter = [0, 0, 0];

test("near-side snap: ray over the far wall lands on the near rim, not the far side", () => {
  // Ray at x=25 misses the near plate (ends at x=20) and would hit the far
  // plate's inner surface at (25,0,-5) — front-facing, the clip-through
  // bug. The snap must find camera-facing near-side bone instead: the near
  // plate's rim at (20,0,5), 5 mm from the ray.
  const r = nearestNearSideOnRay(
    { origin: [25, 0, 50], direction: [0, 0, -1] },
    shell, shellBounds, shellCam, shellCenter
  );
  assert.ok(r, "expected a snap");
  assert.ok(Math.abs(r.point[2] - 5) < 0.5, `z ${r.point[2]} ≈ 5 (near plate, not far)`);
  assert.ok(Math.abs(r.point[0] - 20) < 0.5, `x ${r.point[0]} ≈ 20 (near rim)`);
  assert.ok(r.dist <= NEAR_SIDE_SNAP_MM + 1e-6, `dist ${r.dist} ≤ threshold`);
});

test("near-side snap: threshold respected — too-far rim is rejected", () => {
  // Same ray with a 3 mm threshold: the rim is 5 mm away → no snap (the
  // caller rejects the click rather than clipping through).
  const r = nearestNearSideOnRay(
    { origin: [25, 0, 50], direction: [0, 0, -1] },
    shell, shellBounds, shellCam, shellCenter, 3
  );
  assert.equal(r, null);
});

test("near-side snap: direct hit on the near plate returns the point under the ray", () => {
  const r = nearestNearSideOnRay(
    { origin: [0, 0, 50], direction: [0, 0, -1] },
    shell, shellBounds, shellCam, shellCenter
  );
  assert.ok(r, "expected a snap");
  assert.ok(Math.abs(r.point[2] - 5) < 0.5, `z ${r.point[2]} ≈ 5`);
  assert.ok(r.dist < 0.5, `dist ${r.dist} ≈ 0 (point lies under the ray)`);
});

test("near-side snap: no camera-facing bone under the ray → null", () => {
  // Ray at x=35 passes beside the near plate over the far wall only; the
  // nearest near-side bone (the rim at x=20) is 15 mm away → rejected.
  const r = nearestNearSideOnRay(
    { origin: [35, 0, 50], direction: [0, 0, -1] },
    shell, shellBounds, shellCam, shellCenter
  );
  assert.equal(r, null);
});

test("near-side snap: missing camPos/center → null", () => {
  const ray = { origin: [0, 0, 50], direction: [0, 0, -1] };
  assert.equal(nearestNearSideOnRay(ray, shell, shellBounds, null, shellCenter), null);
  assert.equal(nearestNearSideOnRay(ray, shell, shellBounds, shellCam, null), null);
});