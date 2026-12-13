/**
 * Diagnose the length regression: per-stage arc length + per-sample lift
 * displacement. Usage: node web/tests/diag_length.mjs
 */
import fs from "node:fs";
import { meshFromFacets, fitCurve, arclengthFlat, flattenPoints } from "../src/geometry.js";

const STL = new URL("../public/data/skull.stl", import.meta.url).pathname;
const CSV = new URL("../../results/curve_20261007_170830/clicked_points.csv", import.meta.url).pathname;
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
const fit = fitCurve(clicks, mesh, { onStage: (name, pts) => { stages[name] = pts; } });
stages.final = fit.points;

for (const [name, pts] of Object.entries(stages)) {
  const L = arclengthFlat(flattenPoints(pts));
  console.log(`${name.padEnd(10)} n=${String(pts.length).padStart(4)} L=${L[L.length - 1].toFixed(2)} mm`);
}

// lift displacement: resampled (pre-lift smoothed not exposed; use resampled vs final as proxy)
const pre = stages.resampled;
const fin = stages.final;
let maxD = 0, maxI = -1, sum = 0, nMoved = 0;
const moves = [];
for (let i = 0; i < fin.length; i++) {
  const d = Math.hypot(fin[i][0] - pre[i][0], fin[i][1] - pre[i][1], fin[i][2] - pre[i][2]);
  sum += d;
  if (d > 0.01) nMoved++;
  if (d > maxD) { maxD = d; maxI = i; }
  if (d > 0.5) moves.push([i, d, pre[i], fin[i]]);
}
console.log(`\nlift displacement (resampled->final): mean=${(sum / fin.length).toFixed(3)} mm, moved(>0.01)=${nMoved}, max=${maxD.toFixed(3)} at i=${maxI}`);
console.log(`big moves (>0.5mm): ${moves.length}`);
for (const [i, d, a, b] of moves.slice(0, 12)) {
  console.log(`  i=${i} d=${d.toFixed(2)} (${a.map((v) => v.toFixed(1))}) -> (${b.map((v) => v.toFixed(1))})`);
}