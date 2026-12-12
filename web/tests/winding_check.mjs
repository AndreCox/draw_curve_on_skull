/**
 * Ground truth: generalized winding number φ(p) for fitted-curve samples.
 *
 * For the (nearly) closed, consistently wound skull shell:
 *   φ ≈ 1  → p is inside the BONE MATERIAL (curve buried in the shell)
 *   φ ≈ 0  → p is outside the skull / in the cavity region
 * Winding uses facet winding order (verified 100% vs STL file normals on
 * this scan), so it is immune to the normal-jitter mislabelling that
 * confuses centroid-radial wall tests in fold regions.
 *
 * Usage: node web/tests/winding_check.mjs [csvPath]
 */
import fs from "node:fs";
import { meshFromFacets, fitCurve, projectOntoFacet, facetNormalAt } from "../src/geometry.js";
import { kdNearest, kdNearestK } from "../src/kdtree.js";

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

// Precompute per-facet vertex offsets for speed.
const nF = mesh.nFacets;

/** Generalized winding number (Van Oosterom & Strackee solid angle sum). */
function winding(px, py, pz) {
  let sum = 0;
  for (let f = 0; f < nF; f++) {
    const o = f * 9;
    const ax = positions[o] - px, ay = positions[o + 1] - py, az = positions[o + 2] - pz;
    const bx = positions[o + 3] - px, by = positions[o + 4] - py, bz = positions[o + 5] - pz;
    const cx = positions[o + 6] - px, cy = positions[o + 7] - py, cz = positions[o + 8] - pz;
    const la = Math.hypot(ax, ay, az);
    if (la < 1e-9) continue;
    const lb = Math.hypot(bx, by, bz);
    const lc = Math.hypot(cx, cy, cz);
    if (lb < 1e-9 || lc < 1e-9) continue;
    // det[a,b,c]
    const det =
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);
    const denom =
      la * lb * lc +
      (ax * bx + ay * by + az * bz) * lc +
      (ax * cx + ay * cy + az * cz) * lb +
      (bx * cx + by * cy + bz * cz) * la;
    sum += 2 * Math.atan2(det, denom);
  }
  return sum / (4 * Math.PI);
}

// ---- sanity controls ----
// A point clearly inside the cranial cavity (near mesh centroid, offset up):
{
  const c = [0, 0, 0];
  for (let i = 0; i < positions.length; i += 3) { c[0] += positions[i]; c[1] += positions[i + 1]; c[2] += positions[i + 2]; }
  const m = positions.length / 3;
  c[0] /= m; c[1] /= m; c[2] /= m;
  console.log(`control cavity-ish (${c.map((v) => v.toFixed(1))}): φ=${winding(c[0], c[1], c[2]).toFixed(3)}`);
  console.log(`control far away (300,300,300): φ=${winding(300, 300, 300).toFixed(4)}`);
}

// ---- fit + per-sample winding ----
const clicks = fs.readFileSync(CSV, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(",").map(Number));
const fit = fitCurve(clicks, mesh);

// classify each sample: distance to nearest surface + winding
const rows = [];
for (let i = 0; i < fit.points.length; i++) {
  const p = fit.points[i];
  const d = Math.hypot(...p.map((v, k) => v - projectOntoFacet(p, mesh, kdNearest(mesh.tree, p))[k]));
  rows.push({ i, p, d });
}
console.log(`\nsamples: ${rows.length}, L=${fit.lengthMm.toFixed(2)}mm`);

// winding for ALL samples (311k facets × 400 = slow; do every sample but warn)
const t0 = Date.now();
let nInside = 0;
const insideIdx = [];
for (const r of rows) {
  const w = winding(r.p[0], r.p[1], r.p[2]);
  r.w = w;
  if (w > 0.5) { nInside++; insideIdx.push(r.i); }
}
console.log(`winding done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log(`samples with φ>0.5 (inside bone material): ${nInside}/${rows.length}`);
console.log(`indices: ${insideIdx.join(",")}`);

// distribution of φ
const ws = rows.map((r) => r.w).sort((a, b) => a - b);
console.log(`φ percentiles: p1=${ws[(0.01 * (ws.length - 1)) | 0].toFixed(3)} p25=${ws[(0.25 * (ws.length - 1)) | 0].toFixed(3)} med=${ws[(0.5 * (ws.length - 1)) | 0].toFixed(3)} p75=${ws[(0.75 * (ws.length - 1)) | 0].toFixed(3)} p99=${ws[(0.99 * (ws.length - 1)) | 0].toFixed(3)}`);

// where are the inside-bone samples?
for (const i of insideIdx.slice(0, 20)) {
  const r = rows[i];
  console.log(`  INSIDE i=${r.i} φ=${r.w.toFixed(3)} dSurf=${r.d.toFixed(3)} pos=(${r.p.map((v) => v.toFixed(1)).join(",")})`);
}