/**
 * Diagnostic: quantify the cling-wrap quality of fitCurve() on the real skull.
 *
 * Measures, for the FITTED polyline and for the RENDERED Catmull-Rom tube
 * centerline (three.js CatmullRomCurve3, tension 0.5 — same as viewer.js):
 *
 *   signed distance to the nearest facet (positive = above the bone):
 *     - "buried":  sd < -TOL against an outer-wall facet  -> curve sinks
 *                  below the surface; the tube clips through the skull.
 *     - "cavity":  nearest facet is an inner-wall facet   -> curve escaped
 *                  through the shell into the cranial cavity.
 *     - "float":   sd > FLOAT_MM                         -> not clinging.
 *   deflection angle between consecutive segments (kinks / hairpins),
 *   segment-length jumps (projection flips).
 *
 * Usage:
 *   node web/tests/metrics_clingwrap.mjs [csvPath]
 * Defaults to ../results/curve_20261007_170830/clicked_points.csv.
 */
import fs from "node:fs";
import * as THREE from "three";
import {
  meshFromFacets,
  fitCurve,
  projectOntoFacet,
  facetNormalAt,
} from "../src/geometry.js";
import { kdNearest, kdNearestK } from "../src/kdtree.js";

const STL = new URL("../public/data/skull.stl", import.meta.url).pathname;
const CSV =
  process.argv[2] ||
  new URL("../../results/curve_20261007_170830/clicked_points.csv", import.meta.url)
    .pathname;

const BURY_TOL_MM = 0.15; // scan micro-relief noise floor
const FLOAT_MM = 1.5; // tube radius is 1.2 — anything above floats visibly
const KINK_DEG = 30; // deflection between consecutive fit segments
const JUMP_RATIO = 3; // segment > 3x median spacing = projection flip

// ---------- load mesh ----------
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
  off += 2; // attribute byte
}
const mesh = meshFromFacets(positions, nTri);

// Outward test (same as geometry.js hug): facet faces away from the cavity.
const centroid = mesh.centroid || (() => {
  // meshFromFacets does not compute centroid; fitCurve does it lazily.
  const pos = mesh.positions;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < pos.length; i += 3) { cx += pos[i]; cy += pos[i + 1]; cz += pos[i + 2]; }
  const m = pos.length / 3;
  return [cx / m, cy / m, cz / m];
})();
mesh.centroid = centroid;
const isOuterWall = new Uint8Array(nTri);
for (let f = 0; f < nTri; f++) {
  const n = facetNormalAt(mesh, f);
  const o = f * 3;
  const d =
    n[0] * (mesh.centroids[o] - centroid[0]) +
    n[1] * (mesh.centroids[o + 1] - centroid[1]) +
    n[2] * (mesh.centroids[o + 2] - centroid[2]);
  isOuterWall[f] = d > 0 ? 1 : 0;
}

// ---------- load clicks ----------
const clicks = fs
  .readFileSync(CSV, "utf8")
  .split(/\r?\n/)
  .filter((l) => l.trim())
  .map((l) => l.split(",").map(Number));
console.log(`clicks: ${clicks.length} from ${CSV}`);

// ---------- fit ----------
const fit = fitCurve(clicks, mesh);
console.log(`fit: ${fit.points.length} samples, L=${fit.lengthMm.toFixed(2)} mm`);

const K_CAND = 60; // centroid candidates per query (facet spacing ~0.1-0.5 mm)

/**
 * True-distance classification. Centroid proximity alone coin-flips between
 * walls (big inner facets win laterally), so query K candidates, split them
 * by wall side, and compare REAL projection distances:
 *   hug    — nearest outer-wall surface within HUG_MM (curve on the skin)
 *   buried — sd vs the nearest outer facet < -BURY_TOL (sunk below the skin)
 *   cavity — nearest inner-wall surface closer than any outer one (escaped)
 *   float  — no bone within FLOAT_MM in either direction (bridging a hole
 *            is intended; report it anyway)
 */
function classify(p) {
  const cands = kdNearestK(mesh.tree, p, K_CAND);
  let dOut = Infinity, sdOut = 0;
  let dIn = Infinity;
  for (const f of cands) {
    const q = projectOntoFacet(p, mesh, f);
    const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (isOuterWall[f]) {
      if (d < dOut) {
        const nf = facetNormalAt(mesh, f);
        sdOut =
          nf[0] * (p[0] - q[0]) + nf[1] * (p[1] - q[1]) + nf[2] * (p[2] - q[2]);
        dOut = d;
      }
    } else if (d < dIn) dIn = d;
  }
  let cls = "ok";
  if (dIn < dOut && dIn < 1.0) cls = "cavity";
  else if (sdOut < -BURY_TOL_MM && dOut < 1.0) cls = "buried";
  else if (dOut > FLOAT_MM && dIn > FLOAT_MM) cls = "float";
  return { cls, sd: sdOut, dOut, dIn };
}

function analyze(points, label) {
  const n = points.length;
  const sd = new Float64Array(n); // signed distance vs nearest OUTER facet
  const dOut = new Float64Array(n);
  const cls = new Array(n).fill("ok"); // ok | buried | cavity | float
  for (let i = 0; i < n; i++) {
    const r = classify(points[i]);
    cls[i] = r.cls;
    sd[i] = r.sd;
    dOut[i] = r.dOut;
  }
  // deflection + spacing
  const seg = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    seg[i] = Math.hypot(
      points[i + 1][0] - points[i][0],
      points[i + 1][1] - points[i][1],
      points[i + 1][2] - points[i][2]
    );
  }
  const defl = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    const d1 = seg[i - 1], d2 = seg[i];
    if (d1 < 1e-9 || d2 < 1e-9) { defl[i] = Math.PI; continue; }
    const dot =
      ((points[i][0] - points[i - 1][0]) * (points[i + 1][0] - points[i][0]) +
        (points[i][1] - points[i - 1][1]) * (points[i + 1][1] - points[i][1]) +
        (points[i][2] - points[i - 1][2]) * (points[i + 1][2] - points[i][2])) /
      (d1 * d2);
    defl[i] = (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
  }
  const medSeg = [...seg].sort((a, b) => a - b)[(n / 2) | 0];
  const counts = { ok: 0, buried: 0, cavity: 0, float: 0 };
  for (const c of cls) counts[c]++;
  const sortedSd = [...sd].sort((a, b) => a - b);
  const pct = (q) => sortedSd[Math.min(n - 1, Math.max(0, Math.round(q * (n - 1))))];
  let maxDefl = 0, maxDeflAt = -1, nKink = 0, nJump = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0 && i < n - 1 && defl[i] > KINK_DEG) nKink++;
    if (defl[i] > maxDefl) { maxDefl = defl[i]; maxDeflAt = i; }
  }
  for (let i = 0; i < n - 1; i++) if (seg[i] > JUMP_RATIO * medSeg) nJump++;

  console.log(`\n=== ${label} (n=${n}) ===`);
  console.log(
    `signed dist mm: min=${sortedSd[0].toFixed(3)} p1=${pct(0.01).toFixed(3)} med=${pct(0.5).toFixed(3)} p99=${pct(0.99).toFixed(3)} max=${sortedSd[n - 1].toFixed(3)}`
  );
  console.log(
    `classes: ok=${counts.ok} buried(<-${BURY_TOL_MM})=${counts.buried} cavity(nearest=inner wall)=${counts.cavity} float(>${FLOAT_MM})=${counts.float}`
  );
  console.log(
    `segments: median=${medSeg.toFixed(3)} mm, jumps(>${JUMP_RATIO}x)=${nJump}`
  );
  console.log(
    `deflection deg: max=${maxDefl.toFixed(1)} at i=${maxDeflAt}, kinks(>${KINK_DEG}°)=${nKink}`
  );

  // worst offenders with positions
  const worst = points
    .map((p, i) => ({ i, p, sd: sd[i], dOut: dOut[i], cls: cls[i], defl: defl[i], seg: seg[i] }))
    .sort((a, b) => {
      const rank = { buried: 0, cavity: 1, float: 2, ok: 3 };
      if (rank[a.cls] !== rank[b.cls]) return rank[a.cls] - rank[b.cls];
      if (a.cls === "buried") return a.sd - b.sd;
      if (a.cls === "cavity") return b.sd - a.sd;
      return a.sd - b.sd;
    })
    .slice(0, 12);
  console.log("worst samples:");
  for (const w of worst) {
    console.log(
      `  i=${w.i} cls=${w.cls} sd=${w.sd.toFixed(3)} dOut=${w.dOut.toFixed(3)} defl=${w.defl.toFixed(1)}° pos=(${w.p.map((v) => v.toFixed(1)).join(", ")})`
    );
  }
  // cavity dump: where and how far
  const cav = points
    .map((p, i) => ({ i, p, sd: sd[i], dOut: dOut[i], cls: cls[i] }))
    .filter((w) => w.cls === "cavity");
  if (cav.length) {
    const dIns = cav.map((w) => w.dOut);
    console.log(`cavity samples: ${cav.length}, dOut range ${Math.min(...dOut.filter((_, i) => cls[i] === "cavity")).toFixed(2)}..${Math.max(...dOut.filter((_, i) => cls[i] === "cavity")).toFixed(2)}`);
    for (const w of cav.slice(0, 15)) {
      console.log(`  cav i=${w.i} sd=${w.sd.toFixed(3)} dOut=${w.dOut.toFixed(3)} pos=(${w.p.map((v) => v.toFixed(1)).join(", ")})`);
    }
  }
  // contiguous bad runs
  const runs = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const bad = i < n && cls[i] !== "ok";
    if (bad && start < 0) start = i;
    if (!bad && start >= 0) { runs.push([start, i - 1]); start = -1; }
  }
  if (runs.length) {
    console.log("bad runs (index ranges): " + runs.map(([a, b]) => `${a}-${b}(${b - a + 1})`).join(", "));
  }
  return { cls, sd, defl, seg };
}

const fitRes = analyze(fit.points, "FIT polyline (400 samples)");

// Rendered tube centerline: CatmullRomCurve3 like viewer.js _buildTubeMesh.
const vecs = fit.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
const curve = new THREE.CatmullRomCurve3(vecs, false, "catmullrom", 0.5);
const tubePts = curve.getPoints(1600).map((v) => [v.x, v.y, v.z]);
analyze(tubePts, "TUBE centerline (Catmull-Rom, 1601 pts, r=1.2mm)");