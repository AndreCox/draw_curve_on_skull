import { test } from "node:test";
import assert from "node:assert/strict";
import {
  meshFromFacets,
  arclengthFlat,
  flattenPoints,
  projectPointToMesh,
  fitCurve,
  fitCurveLegacy,
  facetNormalAt,
  conformLift,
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

// Thin curved shell — a "cranial bone" analogue: dome top z = f(x, y),
// bottom wall 1.2 mm below it, over [0,20]². A chord between widely spaced
// clicks on the dome sags ~1.9 mm below the top surface — deeper than half
// the shell — so nearest-centroid projection coin-flips to the inner wall.
// That is the legacy failure the user saw as "the curve goes under and
// through the skull". Pass holeR > 0 to punch a circular hole of that
// radius through both walls at the dome centre (10, 10).
function domeShell(holeR = 0) {
  const N = 16;
  const S = 20;
  const TH = 1.2;
  const f = (x, y) => 6 - 0.015 * ((x - 10) ** 2 + (y - 10) ** 2);
  const step = S / N;
  const tris = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const x0 = i * step;
      const x1 = (i + 1) * step;
      const y0 = j * step;
      const y1 = (j + 1) * step;
      if (holeR > 0 && Math.hypot((x0 + x1) / 2 - 10, (y0 + y1) / 2 - 10) < holeR) continue;
      // top wall
      tris.push(x0, y0, f(x0, y0), x1, y0, f(x1, y0), x1, y1, f(x1, y1));
      tris.push(x0, y0, f(x0, y0), x1, y1, f(x1, y1), x0, y1, f(x0, y1));
      // bottom wall
      tris.push(x0, y0, f(x0, y0) - TH, x1, y1, f(x1, y1) - TH, x1, y0, f(x1, y0) - TH);
      tris.push(x0, y0, f(x0, y0) - TH, x0, y1, f(x0, y1) - TH, x1, y1, f(x1, y1) - TH);
    }
  }
  return { mesh: meshFromFacets(new Float64Array(tris), tris.length / 9), f };
}

test("fitCurve hugs a thin curved shell where the legacy fit buries it", () => {
  const { mesh, f } = domeShell();
  // Two clicks 22.6 mm apart across the dome apex: the chord sags 1.9 mm,
  // deeper than half the 1.2 mm shell thickness.
  const clicks = [
    [2, 2, f(2, 2)],
    [18, 18, f(18, 18)],
  ];

  // Legacy pipeline: the deep chord points project to the INNER wall.
  const leg = fitCurveLegacy(clicks, mesh);
  let maxBurial = 0;
  for (const p of leg.points) {
    maxBurial = Math.max(maxBurial, f(p[0], p[1]) - p[2]);
  }
  assert.ok(maxBurial > 0.5, `legacy max burial ${maxBurial}`);

  // v2 cling wrap: every point on (or within 0.4 mm of) the TOP surface.
  const fit = fitCurve(clicks, mesh);
  let maxOff = 0;
  for (const p of fit.points) {
    maxOff = Math.max(maxOff, Math.abs(p[2] - f(p[0], p[1])));
  }
  assert.ok(maxOff < 0.4, `max offset ${maxOff}`);

  // Passes through (or very near) the clicks.
  for (const c of clicks) {
    let dMin = Infinity;
    for (const p of fit.points) {
      dMin = Math.min(dMin, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
    }
    assert.ok(dMin < 0.3, `click ${c} is ${dMin} mm from the curve`);
  }

  // Hugging the dome is slightly longer than the 22.6 mm chord.
  assert.ok(fit.lengthMm > 22.5 && fit.lengthMm < 24.5, `L=${fit.lengthMm}`);
});

test("fitCurve bridges a hole in a thin shell instead of collapsing into it", () => {
  // Hole of radius 4 mm through both walls at (10, 10); the chord runs
  // along x = 10 straight across the void. Legacy flings the curve onto
  // the rim (it collapses laterally into the opening); v2 must leave the
  // chord points floating over the void so the span bridges taut.
  const { mesh, f } = domeShell(4);
  const clicks = [
    [10, 3, f(10, 3)],
    [10, 17, f(10, 17)],
  ];
  const chordZ = f(10, 3); // both clicks level -> horizontal chord
  const fit = fitCurve(clicks, mesh);

  let nOver = 0;
  let maxDev = 0;
  let minZ = Infinity;
  for (const p of fit.points) {
    if (Math.hypot(p[0] - 10, p[1] - 10) < 3) {
      nOver++;
      maxDev = Math.max(maxDev, Math.abs(p[2] - chordZ));
      minZ = Math.min(minZ, p[2]);
    }
  }
  // The bridge stays over the hole (not flung sideways onto the rim) ...
  assert.ok(nOver > 100, `only ${nOver} points remain over the hole`);
  // ... near the chord (taut span) ...
  assert.ok(maxDev < 0.5, `bridge deviates ${maxDev} mm from the chord`);
  // ... and never sinks below it toward the missing inner wall.
  assert.ok(minZ >= chordZ - 0.1, `bridge sinks to z=${minZ} (chord ${chordZ})`);
});

test("facetNormalAt returns winding normals and survives degenerate facets", () => {
  const mesh = quadMesh();
  const n0 = facetNormalAt(mesh, 0);
  const n1 = facetNormalAt(mesh, 1);
  assert.ok(Math.abs(n0[2] - 1) < 1e-12 && Math.abs(n0[0]) < 1e-12);
  assert.ok(Math.abs(n1[2] - 1) < 1e-12);
  // Degenerate facet (collinear vertices) -> safe fallback.
  const deg = meshFromFacets(new Float64Array([0, 0, 0, 1, 1, 1, 2, 2, 2]), 1);
  assert.deepEqual(facetNormalAt(deg, 0), [0, 0, 1]);
});

// --- conform lift (v3 cling-film guarantee) ---
// The lift works radially outward from the mesh centroid, so its unit tests
// use the closed domeShell (centroid inside the "cavity", like a real skull)
// rather than the open quad plane.

test("conformLift raises a sunk sample onto the dome surface", () => {
  const { mesh, f } = domeShell();
  // 0.5 mm below the apex (f(10,10) = 6.0): the continuous movement field
  // lifts it by its smoothed penetration — it lands ON the surface.
  const out = conformLift([[10, 10, 5.5]], mesh);
  assert.ok(Math.abs(out[0][0] - 10) < 1e-9 && Math.abs(out[0][1] - 10) < 1e-9);
  assert.ok(
    Math.abs(out[0][2] - f(10, 10)) < 0.05,
    `z=${out[0][2]} vs apex ${f(10, 10)}`
  );
});

test("conformLift leaves above-surface samples alone and conforms micro-relief", () => {
  const { mesh, f } = domeShell();
  const apex = f(10, 10);
  // Exactly on the surface: no penetration -> no movement.
  const on = conformLift([[10, 10, apex]], mesh);
  assert.ok(Math.hypot(on[0][2] - apex) < 1e-9, `on-surface moved to ${on[0][2]}`);
  // Above it (taut span / float): negative penetration -> no movement.
  const above = conformLift([[10, 10, apex + 0.3]], mesh);
  assert.ok(
    Math.hypot(above[0][2] - (apex + 0.3)) < 1e-9,
    `above-surface moved to ${above[0][2]}`
  );
  // Micro-relief sinking (0.1 mm): conforms onto the surface, never past it.
  const micro = conformLift([[10, 10, apex - 0.1]], mesh);
  assert.ok(
    micro[0][2] >= apex - 0.05 && micro[0][2] <= apex + 0.05,
    `micro-relief landed at ${micro[0][2]}`
  );
});

test("conformLift keeps a bridge over a hole floating (no rim suction)", () => {
  // Chord point over the radius-4 hole: the rim is >1 mm lateral, so the
  // lateral guard rejects it and the radial march finds void — the sample
  // must stay on the chord (taut cling-film bridge).
  const { mesh } = domeShell(4);
  const p = [10, 8, 5.265]; // chord level between the two test clicks
  const out = conformLift([p], mesh);
  assert.ok(
    Math.hypot(out[0][0] - p[0], out[0][1] - p[1], out[0][2] - p[2]) < 1e-9,
    `bridge sample moved to (${out[0].map((v) => v.toFixed(3))})`
  );
});

test("conformLift pulls a cavity escapee back onto the outer table", () => {
  const { mesh, f } = domeShell();
  // 0.3 mm BELOW the inner table (apex inner = f - 1.2 = 4.8): the radial
  // march/K-scan skips the down-facing inner table and lands on the top
  // wall — the sample must end up outside the shell.
  const p = [10, 10, 4.5];
  const out = conformLift([p], mesh);
  assert.ok(out[0][2] > f(10, 10) - 0.05, `escapee left at z=${out[0][2]}`);
});