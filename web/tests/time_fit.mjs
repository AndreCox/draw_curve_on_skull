/** fitCurve timing on the real skull (drag-refit performance sanity). */
import fs from "node:fs";
import { meshFromFacets, fitCurve } from "../src/geometry.js";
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
// warm up
fitCurve(clicks, mesh);
const t0 = process.hrtime.bigint();
const N = 5;
for (let i = 0; i < N; i++) fitCurve(clicks, mesh);
const ms = Number(process.hrtime.bigint() - t0) / 1e6 / N;
console.log(`fitCurve (10 clicks, 2-pass lift): ${ms.toFixed(1)} ms avg over ${N} runs`);
// also with more clicks (drag scenario ~ 30 points)
const many = [];
for (let i = 0; i < 30; i++) many.push(clicks[i % clicks.length].map((v, k) => v + k * 0.01 * i));
fitCurve(many, mesh);
const t1 = process.hrtime.bigint();
for (let i = 0; i < N; i++) fitCurve(many, mesh);
console.log(`fitCurve (30 clicks): ${(Number(process.hrtime.bigint() - t1) / 1e6 / N).toFixed(1)} ms avg`);