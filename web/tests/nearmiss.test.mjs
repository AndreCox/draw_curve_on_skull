import test from "node:test";
import assert from "node:assert/strict";
import { meshFromFacets } from "../src/geometry.js";
import { nearestSurfaceOnRay, NEAR_MISS_SNAP_MM } from "../src/nearmiss.js";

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