/**
 * Ripple check: does the conform lift add periodic corrugation to the curve?
 *
 * Compares the deflection-angle distribution (direction change per sample)
 * at three stages on the real skull:
 *   1. resampled   — pre-lift polyline (spline + smoothing only)
 *   2. final       — post-lift polyline
 *   3. tube        — rendered Catmull-Rom centerline (viewer.js, r=1.2mm)
 *
 * Corrugation would show as a elevated p90/p99 and counts at >5°/>10°
 * in (2)/(3) vs (1) — facet-scale jitter leaking through the lift.
 *
 * Usage: node web/tests/ripple_check.mjs [csvPath]
 */
import fs from "node:fs";
import * as THREE from "three";
import { meshFromFacets, fitCurve } from "../src/geometry.js";

const STL = new URL("../public/data/skull.stl", import.meta.url).pathname;
const CSV =
  process.argv[2] ||
  new URL("../../results/curve_20261007_170830/clicked_points.csv", import.meta.url)
    .pathname;

const buf = fs.readFileSync(STL);
const nTri = buf.readUInt32LE(80);
const positions = new Float32Array(nTri * 9);
let off = 84;
for (let t = 0; t < nTri; t++) {
  off += 12;
  for (let v = 0; v < 3; v++) {
    positions[t * 9 + v * 3] = buf.readFloatLE(off);
    positions[t * 9 + v * 3 + 1] = buf.readFloatLE(off + 4);
    positions[t * 9 + v * 3 + 2] = buf.readFloatLE(off + 8);
    off += 12;
  }
  off += 2;
}
const mesh = meshFromFacets(positions, nTri);

const clicks = fs
  .readFileSync(CSV, "utf8")
  .split(/\r?\n/)
  .filter((l) => l.trim())
  .map((l) => l.split(",").map(Number));

const stages = {};
const fit = fitCurve(clicks, mesh, { onStage: (name, pts) => { stages[name] = pts; } });

function deflections(points) {
  const n = points.length;
  const seg = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    seg[i] = Math.hypot(
      points[i + 1][0] - points[i][0],
      points[i + 1][1] - points[i][1],
      points[i + 1][2] - points[i][2]
    );
  }
  const defl = [];
  for (let i = 1; i < n - 1; i++) {
    const d1 = seg[i - 1], d2 = seg[i];
    if (d1 < 1e-9 || d2 < 1e-9) { defl.push(180); continue; }
    const dot =
      ((points[i][0] - points[i - 1][0]) * (points[i + 1][0] - points[i][0]) +
        (points[i][1] - points[i - 1][1]) * (points[i + 1][1] - points[i][1]) +
        (points[i][2] - points[i - 1][2]) * (points[i + 1][2] - points[i][2])) /
      (d1 * d2);
    defl.push((Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI);
  }
  return defl;
}

function report(label, defl) {
  const s = [...defl].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.round(p * (s.length - 1)))];
  const c = (t) => defl.filter((d) => d > t).length;
  console.log(
    `${label.padEnd(22)} n=${defl.length}  p50=${q(0.5).toFixed(2)}°  p90=${q(0.9).toFixed(2)}°  p99=${q(0.99).toFixed(2)}°  max=${s[s.length - 1].toFixed(1)}°  >5°:${c(5)}  >10°:${c(10)}  >20°:${c(20)}  >30°:${c(30)}`
  );
}

console.log(`clicks: ${clicks.length}, L=${fit.lengthMm.toFixed(2)} mm`);
for (const name of ["resampled", "smoothed", "lifted", "finished", "final"]) {
  if (stages[name]) report(`${name} polyline`, deflections(stages[name]));
}
report("final polyline", deflections(fit.points));
const vecs = fit.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
const curve = new THREE.CatmullRomCurve3(vecs, false, "catmullrom", 0.5);
report(
  "tube centerline (render)",
  deflections(curve.getPoints(1600).map((v) => [v.x, v.y, v.z]))
);