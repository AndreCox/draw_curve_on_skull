/**
 * Diagnostic: which fitCurve stage introduces surface burial / escapes?
 * Runs fitCurve with onStage hooks and classifies every stage's points with
 * the same true-distance logic as metrics_clingwrap.mjs.
 *
 * Usage: node web/tests/stages_clingwrap.mjs [csvPath]
 */
import fs from "node:fs";
import { meshFromFacets, fitCurve, projectOntoFacet, facetNormalAt } from "../src/geometry.js";
import { kdNearestK } from "../src/kdtree.js";

const STL = new URL("../public/data/skull.stl", import.meta.url).pathname;
const CSV =
  process.argv[2] ||
  new URL("../../results/curve_20261007_170830/clicked_points.csv", import.meta.url)
    .pathname;
const BURY_TOL = 0.15;
const K_CAND = 60;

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
const m = positions.length / 3;
const centroid = [cx / m, cy / m, cz / m];
mesh.centroid = centroid;
const isOuterWall = new Uint8Array(nTri);
for (let f = 0; f < nTri; f++) {
  const n = facetNormalAt(mesh, f);
  const o = f * 3;
  isOuterWall[f] =
    n[0] * (mesh.centroids[o] - centroid[0]) +
      n[1] * (mesh.centroids[o + 1] - centroid[1]) +
      n[2] * (mesh.centroids[o + 2] - centroid[2]) > 0 ? 1 : 0;
}

function classify(p) {
  const cands = kdNearestK(mesh.tree, p, K_CAND);
  let dOut = Infinity, sdOut = 0, dIn = Infinity;
  for (const f of cands) {
    const q = projectOntoFacet(p, mesh, f);
    const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (isOuterWall[f]) {
      if (d < dOut) {
        const nf = facetNormalAt(mesh, f);
        sdOut = nf[0] * (p[0] - q[0]) + nf[1] * (p[1] - q[1]) + nf[2] * (p[2] - q[2]);
        dOut = d;
      }
    } else if (d < dIn) dIn = d;
  }
  let cls = "ok";
  if (dIn < dOut && dIn < 1.0) cls = "cavity"; // inside the shell / escaped
  else if (sdOut < -BURY_TOL && dOut < 1.0) cls = "buried";
  else if (dOut > 1.5 && dIn > 1.5) cls = "float";
  return { cls, sd: sdOut, dOut, dIn };
}

const clicks = fs.readFileSync(CSV, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(",").map(Number));

const stages = {};
const fit = fitCurve(clicks, mesh, { onStage: (name, pts) => { stages[name] = pts; } });
stages["final"] = fit.points;

for (const [name, pts] of Object.entries(stages)) {
  const counts = { ok: 0, buried: 0, cavity: 0, float: 0 };
  let minSd = Infinity, maxSd = -Infinity;
  const badIdx = [];
  pts.forEach((p, i) => {
    const r = classify(p);
    counts[r.cls]++;
    if (r.cls !== "ok") badIdx.push(i);
    if (r.cls === "buried" || r.cls === "cavity") {
      minSd = Math.min(minSd, r.sd);
      maxSd = Math.max(maxSd, r.sd);
    }
  });
  console.log(
    `${name.padEnd(10)} n=${String(pts.length).padStart(4)}  ok=${counts.ok} buried=${counts.buried} cavity=${counts.cavity} float=${counts.float}` +
      (counts.buried + counts.cavity ? `  sd[${minSd.toFixed(2)}, ${maxSd.toFixed(2)}] bad i: ${badIdx.slice(0, 25).join(",")}${badIdx.length > 25 ? "..." : ""}` : "")
  );
}