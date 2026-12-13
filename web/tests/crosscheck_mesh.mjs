/**
 * Randomized cross-check bridge: reads a mesh (vertices + faces JSON) and
 * clicked points CSV, runs the JS fitCurve, prints JSON. Companion to
 * scripts/crosscheck_random.py.
 *
 * Usage: node web/tests/crosscheck_mesh.mjs <points.csv> <mesh.json>
 */
import { readFileSync } from "node:fs";
import { meshFromFacets, fitCurveLegacy } from "../src/geometry.js";

const [csvPath, meshPath] = process.argv.slice(2);
if (!csvPath || !meshPath) {
  console.error("usage: node crosscheck_mesh.mjs <points.csv> <mesh.json>");
  process.exit(2);
}

const meshData = JSON.parse(readFileSync(meshPath, "utf8"));
const vertices = meshData.vertices; // flat [x,y,z,...] unique vertices
const faces = meshData.faces; // flat [i0,j0,k0,...]

// Expand to flat facet positions (3 vertices per facet), like STLLoader output.
// NOTE: Float64Array here (not Float32) — the Python side computes in f64
// and f32 rounding would perturb near-tie centroid choices. The real app
// legitimately uses f32 because STL itself stores f32 on both sides.
const nFacets = faces.length / 3;
const positions = new Float64Array(nFacets * 9);
for (let f = 0; f < nFacets; f++) {
  for (let k = 0; k < 3; k++) {
    const vi = faces[f * 3 + k] * 3;
    positions[f * 9 + k * 3] = vertices[vi];
    positions[f * 9 + k * 3 + 1] = vertices[vi + 1];
    positions[f * 9 + k * 3 + 2] = vertices[vi + 2];
  }
}

const rows = readFileSync(csvPath, "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => line.split(",").map(Number));

const mesh = meshFromFacets(positions, nFacets);
const fit = fitCurveLegacy(rows, mesh);

console.log(
  JSON.stringify({
    nFacets,
    nClicks: rows.length,
    lengthMm: fit.lengthMm,
    curve: fit.points.flat(),
  })
);