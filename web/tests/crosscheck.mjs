/**
 * Cross-check bridge: runs the JS geometry core on the repo's regression
 * fixture and prints the result as JSON for scripts/crosscheck_geometry.py
 * to compare against the Python implementation.
 *
 * Usage: node web/tests/crosscheck.mjs <clicked_points.csv> <skull.stl>
 */
import { readFileSync } from "node:fs";
import { meshFromFacets, fitCurveLegacy } from "../src/geometry.js";

const [csvPath, stlPath] = process.argv.slice(2);
if (!csvPath || !stlPath) {
  console.error("usage: node crosscheck.mjs <clicked_points.csv> <skull.stl>");
  process.exit(2);
}

function parseStl(buf) {
  // Binary if 84 + 50*n exactly matches the file size.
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
  // ASCII fallback.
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

const rows = readFileSync(csvPath, "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => line.split(",").map(Number));

const { positions, nFacets } = parseStl(readFileSync(stlPath));
const mesh = meshFromFacets(positions, nFacets);
const fit = fitCurveLegacy(rows, mesh);

console.log(
  JSON.stringify({
    nFacets,
    nClicks: rows.length,
    lengthMm: fit.lengthMm,
    s: Array.from(fit.sMm),
    curve: fit.points.flat(),
  })
);