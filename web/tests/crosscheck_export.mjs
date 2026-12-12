/**
 * Export cross-check bridge: computes the JS fit for the repo fixture and
 * writes out.mat (MAT v5) + out.zip (store-mode ZIP) for
 * scripts/crosscheck_export.py to validate with scipy.io.loadmat and
 * zipfile.
 *
 * Usage: node web/tests/crosscheck_export.mjs <input.json> <outDir>
 * input.json: { points: [[x,y,z]...], stlPath, stlName, camera: {...} }
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { meshFromFacets, fitCurveLegacy } from "../src/geometry.js";
import { buildResultZip, pointsCsv, curveCsv, cameraJson } from "../src/export.js";
import { matWrite5 } from "../src/matwrite.js";

const [inputPath, outDir] = process.argv.slice(2);
if (!inputPath || !outDir) {
  console.error("usage: node crosscheck_export.mjs <input.json> <outDir>");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const input = JSON.parse(readFileSync(inputPath, "utf8"));

// --- parse the STL (binary or ascii) ---
function parseStl(buf) {
  const n = buf.readUInt32LE(80);
  if (buf.length === 84 + n * 50) {
    const positions = new Float32Array(n * 9);
    for (let f = 0; f < n; f++) {
      const off = 84 + f * 50;
      for (let v = 0; v < 3; v++) {
        positions[f * 9 + v * 3] = buf.readFloatLE(off + 12 + v * 12);
        positions[f * 9 + v * 3 + 1] = buf.readFloatLE(off + 16 + v * 12);
        positions[f * 9 + v * 3 + 2] = buf.readFloatLE(off + 20 + v * 12);
      }
    }
    return { positions, nFacets: n };
  }
  const text = buf.toString("utf8");
  const verts = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    verts.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  const positions = Float32Array.from(verts);
  return { positions, nFacets: positions.length / 9 };
}

const { positions, nFacets } = parseStl(readFileSync(input.stlPath));
const mesh = meshFromFacets(positions, nFacets);
const fit = fitCurveLegacy(input.points, mesh);

const fakeCamera = {
  position: { x: 1, y: 2, z: 3 },
  up: { x: 0, y: 0, z: 1 },
};
const fakeControls = { target: { x: 4, y: 5, z: 6 } };

// MAT + ZIP with dummy "PNG" bytes (CRC validity is what matters here).
const pngDummy = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const { bytes, zipName } = buildResultZip({
  points: input.points,
  fit,
  camera: fakeCamera,
  controls: fakeControls,
  stlName: input.stlName,
  pngSkull: pngDummy,
  pngCurveOnly: pngDummy,
  usedNames: new Set(),
});
writeFileSync(join(outDir, "out.zip"), bytes);

// Also write the plain pieces for value-level comparison.
writeFileSync(join(outDir, "curve_3d.csv"), curveCsv(fit));
writeFileSync(join(outDir, "clicked_points.csv"), pointsCsv(input.points));
writeFileSync(
  join(outDir, "camera.json"),
  cameraJson(fakeCamera, fakeControls)
);
writeFileSync(
  join(outDir, "meta.json"),
  JSON.stringify({ zipName, lengthMm: fit.lengthMm, nSamples: fit.points.length })
);

// Standalone MAT file with the same variables buildResultZip embeds.
const curveFlat = new Float64Array(fit.points.length * 3);
fit.points.forEach((p, i) => {
  curveFlat[i * 3] = p[0];
  curveFlat[i * 3 + 1] = p[1];
  curveFlat[i * 3 + 2] = p[2];
});
const clickFlat = new Float64Array(input.points.length * 3);
input.points.forEach((p, i) => {
  clickFlat[i * 3] = p[0];
  clickFlat[i * 3 + 1] = p[1];
  clickFlat[i * 3 + 2] = p[2];
});
const mat = matWrite5([
  { kind: "double", name: "clicked_points", data: clickFlat, dims: [input.points.length, 3] },
  { kind: "double", name: "burr_hole", data: clickFlat.subarray(0, 3), dims: [1, 3] },
  { kind: "double", name: "curve_3d", data: curveFlat, dims: [fit.points.length, 3] },
  { kind: "double", name: "s_mm", data: fit.sMm, dims: [fit.sMm.length, 1] },
  { kind: "double", name: "length_mm", data: new Float64Array([fit.lengthMm]), dims: [1, 1] },
  { kind: "char", name: "stl_file", value: String(input.stlName) },
]);
writeFileSync(join(outDir, "out.mat"), mat);