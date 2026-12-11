import { test } from "node:test";
import assert from "node:assert/strict";
import {
  meshFromFacets,
  arclengthFlat,
  flattenPoints,
  projectPointToMesh,
  fitCurve,
  MIN_CLICK_SPACING_MM,
} from "../src/geometry.js";

// Two-triangle quad on the z=0 plane: (0,0) (10,0) (10,10) / (0,0) (10,10) (0,10)
function quadMesh() {
  const positions = new Float32Array([
    0, 0, 0, 10, 0, 0, 10, 10, 0,
    0, 0, 0, 10, 10, 0, 0, 10, 0,
  ]);
  return meshFromFacets(positions, 2);
}

test("arclength matches cumulative Euclidean distance", () => {
  const flat = flattenPoints([[0, 0, 0], [3, 4, 0], [3, 4, 12]]);
  const s = arclengthFlat(flat);
  assert.equal(s[0], 0);
  assert.ok(Math.abs(s[1] - 5) < 1e-12);
  assert.ok(Math.abs(s[2] - 17) < 1e-12);
});

test("projection lands on the triangle plane when inside", () => {
  const mesh = quadMesh();
  const p = projectPointToMesh([8, 2, 5], mesh);
  assert.ok(Math.abs(p[0] - 8) < 1e-9);
  assert.ok(Math.abs(p[1] - 2) < 1e-9);
  assert.ok(Math.abs(p[2]) < 1e-9);
});

test("projection clamps to the nearest edge when outside", () => {
  const mesh = quadMesh();
  // Nearest centroid is facet 1; plane point (12,5) is outside (x>10).
  // Closest edge point is (10,5) on the vb-vc edge.
  const p = projectPointToMesh([12, 5, 0.001], mesh);
  assert.ok(Math.abs(p[0] - 10) < 1e-6, `x=${p[0]}`);
  assert.ok(Math.abs(p[1] - 5) < 1e-6, `y=${p[1]}`);
  assert.ok(Math.abs(p[2]) < 1e-6);
});

test("dedup removes consecutive clicks under 0.1 mm", () => {
  const mesh = quadMesh();
  const pts = [
    [1, 1, 0],
    [1, 1, 0.05], // 0.05 mm away -> dropped
    [4, 2, 0],
    [7, 5, 0],
    [9, 9, 0],
  ];
  const fit = fitCurve(pts, mesh);
  assert.equal(fit.points.length, 400);
  // First sample starts at the first unique point region
  assert.ok(Math.abs(fit.sMm[0]) < 1e-12);
});

test("fitCurve requires at least 2 unique points", () => {
  const mesh = quadMesh();
  assert.throws(
    () => fitCurve([[1, 1, 0], [1, 1, 0.01]], mesh),
    /at least 2 unique points/
  );
  assert.throws(() => fitCurve([[1, 1, 0]], mesh), /at least 2 unique points/);
});

test("fitCurve on the plane keeps z=0 and orders arc length", () => {
  const mesh = quadMesh();
  const pts = [
    [1, 1, 0],
    [4, 2, 0],
    [7, 5, 0],
    [9, 9, 0],
  ];
  const fit = fitCurve(pts, mesh);
  assert.equal(fit.points.length, 400);
  for (const p of fit.points) {
    assert.ok(Math.abs(p[2]) < 1e-6, `z=${p[2]}`);
  }
  assert.ok(fit.lengthMm > 11 && fit.lengthMm < 14, `len=${fit.lengthMm}`);
  assert.ok(Math.abs(fit.lengthMm - fit.sMm[399]) < 1e-12);
  for (let i = 1; i < 400; i++) {
    assert.ok(fit.sMm[i] >= fit.sMm[i - 1]);
  }
});

test("fitCurve smooths: window-21 average flattens spikes", () => {
  const mesh = quadMesh();
  // Straight line of clicks -> output should be straight (deviation ~0)
  const pts = [[1, 1, 0], [3, 3, 0], [5, 5, 0], [7, 7, 0]];
  const fit = fitCurve(pts, mesh);
  let maxDev = 0;
  for (const p of fit.points) {
    maxDev = Math.max(maxDev, Math.abs(p[0] - p[1])); // line y=x -> x-y=0
  }
  assert.ok(maxDev < 1e-9, `deviation ${maxDev}`);
});

test("spacing constant matches the Python core", () => {
  assert.equal(MIN_CLICK_SPACING_MM, 0.1);
});