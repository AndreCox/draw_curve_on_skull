/**
 * Deflection hotspot diagnostic: where is the final curve jaggy?
 *
 * Lists the samples with the largest direction change in the final
 * polyline, with position, distance to the nearest click, and signed
 * distance to the bone — so hotspots can be attributed:
 *   - near a click      -> the spline itself bends sharply there (user path)
 *   - far from clicks, on a burial/lift region -> movement-field noise
 *   - over a hole rim   -> bridge transition
 * Also counts hotspots in the resampled (pre-lift) stage for comparison.
 *
 * Usage: node web/tests/deflection_hotspots.mjs [csvPath]
 */
import fs from "node:fs";
import { meshFromFacets, fitCurve, projectOntoFacet, facetNormalAt } from "../src/geometry.js";
import { kdNearest } from "../src/kdtree.js";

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
const clicks = fs.readFileSync(CSV, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(",").map(Number));

const stages = {};
const fit = fitCurve(clicks, mesh, { onStage: (nm, p) => { stages[nm] = p; } });

function deflections(points) {
  const n = points.length;
  const seg = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    seg[i] = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1], points[i + 1][2] - points[i][2]);
  }
  const defl = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const d1 = seg[i - 1], d2 = seg[i];
    if (d1 < 1e-9 || d2 < 1e-9) { defl[i] = 180; continue; }
    const dot =
      ((points[i][0] - points[i - 1][0]) * (points[i + 1][0] - points[i][0]) +
        (points[i][1] - points[i - 1][1]) * (points[i + 1][1] - points[i][1]) +
        (points[i][2] - points[i - 1][2]) * (points[i + 1][2] - points[i][2])) / (d1 * d2);
    defl[i] = (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
  }
  return defl;
}

function nearestClickDist(p) {
  let best = Infinity;
  for (const c of clicks) {
    const d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
    if (d < best) best = d;
  }
  return best;
}

function signedDist(p) {
  const f = kdNearest(mesh.tree, p);
  const nf = facetNormalAt(mesh, f);
  const q = projectOntoFacet(p, mesh, f);
  return nf[0] * (p[0] - q[0]) + nf[1] * (p[1] - q[1]) + nf[2] * (p[2] - q[2]);
}

const deflFinal = deflections(fit.points);
const deflRes = stages.resampled ? deflections(stages.resampled) : null;

const rows = fit.points
  .map((p, i) => ({ i, defl: deflFinal[i], p, dClick: nearestClickDist(p), sd: signedDist(p), dRes: deflRes ? deflRes[i] : null }))
  .filter((r) => r.defl > 6)
  .sort((a, b) => b.defl - a.defl);

console.log(`final: ${rows.length} samples with deflection > 6°`);
console.log(" i    defl°   dRes°   dClick  sd(mm)  position");
for (const r of rows.slice(0, 25)) {
  console.log(
    `${String(r.i).padStart(3)}  ${r.defl.toFixed(1).padStart(6)}  ${(r.dRes ?? -1).toFixed(1).padStart(6)}  ${r.dClick.toFixed(1).padStart(6)}  ${r.sd.toFixed(2).padStart(6)}  (${r.p.map((v) => v.toFixed(1)).join(", ")})`
  );
}
// histogram of dClick for hotspots vs all
const hotNear = rows.filter((r) => r.dClick < 5).length;
console.log(`\nhotspots within 5 mm of a click: ${hotNear}/${rows.length} (rest = mid-span)`);
if (deflRes) {
  const cRes = (t) => { let c = 0; for (let i = 0; i < deflRes.length; i++) if (deflRes[i] > t) c++; return c; };
  const cFin = (t) => rows.filter((r) => r.defl > t).length;
  console.log(`counts >6°: resampled=${cRes(6)} final=${cFin(6)}   >10°: resampled=${cRes(10)} final=${cFin(10)}`);
}