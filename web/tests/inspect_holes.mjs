/**
 * Diagnostic: find the holes in a binary STL.
 *
 * A closed manifold mesh has every edge shared by exactly two triangles.
 * Edges used by only one triangle are boundary edges — the rims of holes
 * (or mesh defects). This script counts edge usage, clusters boundary
 * edges into holes, and prints each hole's centroid + radius so the
 * browser E2E can raycast precisely through them (shrink-wrap test).
 *
 * Usage: node web/tests/inspect_holes.mjs <file.stl>
 */

import { readFileSync } from "node:fs";

const path = process.argv[2];
if (!path) {
  console.error("usage: node inspect_holes.mjs <file.stl>");
  process.exit(1);
}

const buf = readFileSync(path);
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
const nTri = dv.getUint32(80, true);
const expected = 84 + nTri * 50;
if (buf.byteLength < expected) {
  console.error(`truncated STL: header says ${nTri} triangles`);
  process.exit(1);
}

// Quantise vertex positions to 0.001 mm so duplicated vertices match.
const Q = 1000;
const vkey = (x, y, z) =>
  `${Math.round(x * Q)},${Math.round(y * Q)},${Math.round(z * Q)}`;

const edgeCount = new Map(); // "keyA|keyB" (sorted) -> count
const triVerts = []; // per triangle: [keyA, keyB, keyC]

for (let t = 0; t < nTri; t++) {
  const o = 84 + t * 50 + 12; // skip the facet normal
  const keys = [];
  for (let v = 0; v < 3; v++) {
    const x = dv.getFloat32(o + v * 12, true);
    const y = dv.getFloat32(o + v * 12 + 4, true);
    const z = dv.getFloat32(o + v * 12 + 8, true);
    keys.push(vkey(x, y, z));
  }
  triVerts.push(keys);
  for (let e = 0; e < 3; e++) {
    const a = keys[e];
    const b = keys[(e + 1) % 3];
    const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
    edgeCount.set(ek, (edgeCount.get(ek) || 0) + 1);
  }
}

// Collect boundary / non-manifold edges.
const boundary = []; // {a, b, mid:[x,y,z]}
let nNonManifold = 0;
const posOf = new Map(); // key -> [x,y,z] (first occurrence)
for (let t = 0; t < nTri; t++) {
  const o = 84 + t * 50 + 12;
  const ks = triVerts[t];
  for (let v = 0; v < 3; v++) {
    if (!posOf.has(ks[v])) {
      posOf.set(
        ks[v],
        [dv.getFloat32(o + v * 12, true), dv.getFloat32(o + v * 12 + 4, true), dv.getFloat32(o + v * 12 + 8, true)]
      );
    }
  }
  for (let e = 0; e < 3; e++) {
    const a = ks[e];
    const b = ks[(e + 1) % 3];
    const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
    const c = edgeCount.get(ek);
    if (c === 1) {
      const pa = posOf.get(a);
      const pb = posOf.get(b);
      boundary.push({
        a,
        b,
        mid: [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2],
      });
    } else if (c > 2) {
      nNonManifold++;
    }
  }
}

// Cluster boundary edges into holes: union-find over shared vertex keys.
const parent = new Map();
const find = (x) => {
  let r = x;
  while (parent.get(r) !== r) r = parent.get(r);
  while (parent.get(x) !== r) {
    const n = parent.get(x);
    parent.set(x, r);
    x = n;
  }
  return r;
};
const union = (x, y) => {
  const rx = find(x);
  const ry = find(y);
  if (rx !== ry) parent.set(rx, ry);
};
for (const e of boundary) {
  if (!parent.has(e.a)) parent.set(e.a, e.a);
  if (!parent.has(e.b)) parent.set(e.b, e.b);
  union(e.a, e.b);
}
const clusters = new Map(); // root -> {edges, sum, radiusSq}
for (const e of boundary) {
  const root = find(e.a);
  let c = clusters.get(root);
  if (!c) {
    c = { n: 0, sx: 0, sy: 0, sz: 0, pts: [] };
    clusters.set(root, c);
  }
  c.n++;
  c.sx += e.mid[0];
  c.sy += e.mid[1];
  c.sz += e.mid[2];
  c.pts.push(e.mid);
}

const holes = [];
for (const c of clusters.values()) {
  const cx = c.sx / c.n;
  const cy = c.sy / c.n;
  const cz = c.sz / c.n;
  let r = 0;
  for (const p of c.pts) {
    const d = (p[0] - cx) ** 2 + (p[1] - cy) ** 2 + (p[2] - cz) ** 2;
    if (d > r) r = d;
  }
  holes.push({
    edges: c.n,
    center: [+cx.toFixed(3), +cy.toFixed(3), +cz.toFixed(3)],
    radiusMm: +Math.sqrt(r).toFixed(3),
  });
}
holes.sort((h1, h2) => h2.edges - h1.edges);

console.log(
  JSON.stringify(
    {
      file: path,
      triangles: nTri,
      uniqueEdges: edgeCount.size,
      boundaryEdges: boundary.length,
      nonManifoldEdges: nNonManifold,
      holes: holes.length,
      top: holes.slice(0, 12),
    },
    null,
    2
  )
);