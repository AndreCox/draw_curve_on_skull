/**
 * Convergence metric: DEEP burial only.
 *
 * φ>0.5 with penetration ≤0.4 mm is invisible (the 1.2 mm tube still
 * protrudes, polygon offset wins the depth test) — intentional. This script
 * reports the samples that genuinely clip: φ>0.5 AND radial penetration
 * >0.4 mm, measured exactly like conformLift measures it (radial side test,
 * K=24, lateral guard 1.0), so a sample the lift "should have fixed" shows
 * up with the pen value the lift saw — plus how far the lift actually moved
 * it (resampled stage vs final).
 *
 * Usage: node web/tests/deep_burial.mjs [csvPath]
 */
import fs from "node:fs";
import { meshFromFacets, fitCurve, projectOntoFacet, facetNormalAt } from "../src/geometry.js";
import { kdNearestK } from "../src/kdtree.js";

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
let cx = 0, cy = 0, cz = 0;
for (let i = 0; i < positions.length; i += 3) { cx += positions[i]; cy += positions[i + 1]; cz += positions[i + 2]; }
const mm = positions.length / 3;
const centroid = [cx / mm, cy / mm, cz / mm];
mesh.centroid = centroid;

const clicks = fs.readFileSync(CSV, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(",").map(Number));
const stages = {};
const fit = fitCurve(clicks, mesh, { onStage: (n, p) => { stages[n] = p; } });
stages.final = fit.points;
console.log(`L=${fit.lengthMm.toFixed(2)} mm, samples=${fit.points.length}`);

function winding(px, py, pz) {
  let sum = 0;
  for (let f = 0; f < nTri; f++) {
    const o = f * 9;
    const ax = positions[o] - px, ay = positions[o + 1] - py, az = positions[o + 2] - pz;
    const bx = positions[o + 3] - px, by = positions[o + 4] - py, bz = positions[o + 5] - pz;
    const ccx = positions[o + 6] - px, ccy = positions[o + 7] - py, ccz = positions[o + 8] - pz;
    const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz), lc = Math.hypot(ccx, ccy, ccz);
    if (la < 1e-9 || lb < 1e-9 || lc < 1e-9) continue;
    const det = ax * (by * ccz - bz * ccy) - ay * (bx * ccz - bz * ccx) + az * (bx * ccy - by * ccx);
    const denom = la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (ax * ccx + ay * ccy + az * ccz) * lb + (bx * ccx + by * ccy + bz * ccz) * la;
    sum += 2 * Math.atan2(det, denom);
  }
  return sum / (4 * Math.PI);
}

// Same measurement conformLift uses (radial side test, K=24, lateral 1.0).
const LIFT_K = 24;
const LAT_MAX2 = 1.0;
const SIDE_MIN = 0.15;
function radialPen(p) {
  const rx = p[0] - centroid[0], ry = p[1] - centroid[1], rz = p[2] - centroid[2];
  const rl = Math.hypot(rx, ry, rz);
  if (rl < 1e-6) return null;
  const u = [rx / rl, ry / rl, rz / rl];
  const cands = kdNearestK(mesh.tree, p, LIFT_K);
  let bestD2 = Infinity, bestSd = 0;
  for (const f of cands) {
    const nf = facetNormalAt(mesh, f);
    if (nf[0] * u[0] + nf[1] * u[1] + nf[2] * u[2] <= SIDE_MIN) continue;
    const q = projectOntoFacet(p, mesh, f);
    const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2];
    const sd = nf[0] * dx + nf[1] * dy + nf[2] * dz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 - sd * sd > LAT_MAX2) continue;
    if (d2 < bestD2) { bestD2 = d2; bestSd = sd; }
  }
  return bestD2 < Infinity ? -bestSd : null; // null = no candidate (lift marches instead)
}

let nDeep = 0, nShallow = 0, nPhiOnly = 0;
const deep = [];
const t0 = Date.now();
for (let i = 0; i < fit.points.length; i++) {
  const p = fit.points[i];
  const w = winding(p[0], p[1], p[2]);
  if (w <= 0.5) continue;
  const pen = radialPen(p);
  const pre = stages.resampled[i];
  const moved = Math.hypot(p[0] - pre[0], p[1] - pre[1], p[2] - pre[2]);
  const row = { i, p, pen, moved };
  if (pen === null || pen > 0.4) { nDeep++; deep.push(row); }
  else nShallow++;
}
console.log(`winding done ${((Date.now() - t0) / 1000).toFixed(0)}s`);
console.log(`φ>0.5 total: ${nDeep + nShallow + nPhiOnly}  DEEP(pen>0.4 or unmeasured): ${nDeep}  shallow(≤0.4): ${nShallow}`);
for (const r of deep.slice(0, 30)) {
  console.log(
    `  DEEP i=${r.i} pen=${r.pen === null ? "march" : r.pen.toFixed(2)} moved=${r.moved.toFixed(2)} pos=(${r.p.map((v) => v.toFixed(1)).join(",")})`
  );
}