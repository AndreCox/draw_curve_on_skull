/**
 * Pure geometry core: skull mesh, curve fitting, projection, arc length.
 * JavaScript port of curve_on_skull/geometry.py — kept line-for-line
 * faithful so the MATLAB regression behaviour is preserved:
 *   - drop consecutive clicks closer than 0.1 mm
 *   - 400 samples over chord length; not-a-knot cubic (4+ pts),
 *     PCHIP (3), linear (2)
 *   - project each sample onto the nearest-centroid triangle, clamped
 *   - centred moving average (window 21, shrinking at the ends)
 *   - cumulative arc length in millimetres
 *
 * Points are [x, y, z] arrays (mm). Meshes come from meshFromStlGeometry().
 */

import { buildKdTree, kdNearest } from "./kdtree.js";
import { notAKernelCubic, pchip, linear } from "./spline.js";

export const MIN_CLICK_SPACING_MM = 0.1;
export const DEFAULT_N_SAMPLES = 400;
export const DEFAULT_SMOOTH_WINDOW = 21;

/**
 * Build the working mesh from flat facet positions (3 vertices per facet,
 * Float32Array), computing centroids and the centroid kd-tree once.
 */
export function meshFromFacets(positions, nFacets) {
  if (nFacets === 0) throw new Error("STL file contains no triangles");
  const centroids = new Float64Array(nFacets * 3);
  for (let f = 0; f < nFacets; f++) {
    const o = f * 9;
    centroids[f * 3] = (positions[o] + positions[o + 3] + positions[o + 6]) / 3;
    centroids[f * 3 + 1] = (positions[o + 1] + positions[o + 4] + positions[o + 7]) / 3;
    centroids[f * 3 + 2] = (positions[o + 2] + positions[o + 5] + positions[o + 8]) / 3;
  }
  return { positions, nFacets, centroids, tree: buildKdTree(centroids) };
}

/**
 * Build the working mesh from a three.js BufferGeometry produced by
 * STLLoader (non-indexed: three vertices per facet) or an indexed geometry
 * (converted to facets first).
 */
export function meshFromStlGeometry(geometry) {
  const positions = geometry.attributes.position.array; // Float32Array
  let nFacets;
  if (geometry.index) {
    const idx = geometry.index.array;
    nFacets = idx.length / 3;
    const flat = new Float32Array(nFacets * 9);
    for (let f = 0; f < nFacets; f++) {
      for (let k = 0; k < 3; k++) {
        const vi = idx[f * 3 + k] * 3;
        flat[f * 9 + k * 3] = positions[vi];
        flat[f * 9 + k * 3 + 1] = positions[vi + 1];
        flat[f * 9 + k * 3 + 2] = positions[vi + 2];
      }
    }
    return meshFromFacets(flat, nFacets);
  }
  nFacets = positions.length / 9;
  return meshFromFacets(positions, nFacets);
}

/** Cumulative Euclidean arc length along flat [x,y,z,...] points. */
export function arclengthFlat(points) {
  const n = (points.length / 3) | 0;
  const s = new Float64Array(n);
  if (n === 0) return s;
  let acc = 0;
  for (let i = 1; i < n; i++) {
    const o = i * 3, p = (i - 1) * 3;
    const dx = points[o] - points[p];
    const dy = points[o + 1] - points[p + 1];
    const dz = points[o + 2] - points[p + 2];
    acc += Math.sqrt(dx * dx + dy * dy + dz * dz);
    s[i] = acc;
  }
  return s;
}

/** Flatten [[x,y,z], ...] to a Float64Array. */
export function flattenPoints(rows) {
  const flat = new Float64Array(rows.length * 3);
  for (let i = 0; i < rows.length; i++) {
    flat[i * 3] = rows[i][0];
    flat[i * 3 + 1] = rows[i][1];
    flat[i * 3 + 2] = rows[i][2];
  }
  return flat;
}

/** Unflatten to [[x,y,z], ...] with full precision. */
export function pointRows(flat) {
  const rows = [];
  for (let i = 0; i < flat.length; i += 3) {
    rows.push([flat[i], flat[i + 1], flat[i + 2]]);
  }
  return rows;
}

function closestOnSegment(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  let t = ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) /
    (abx * abx + aby * aby + abz * abz + 1e-30);
  if (t < 0) t = 0;
  if (t > 1) t = 1;
  return [a[0] + t * abx, a[1] + t * aby, a[2] + t * abz];
}

/**
 * Project a point onto the mesh triangle whose centroid is nearest:
 * project onto the triangle plane, then clamp to the closest edge if the
 * projection falls outside the triangle. Mirrors project_point_to_mesh().
 */
export function projectPointToMesh(point, mesh, tree) {
  const t = tree || mesh.tree;
  const index = kdNearest(t, point);
  const o = index * 9;
  const va = [mesh.positions[o], mesh.positions[o + 1], mesh.positions[o + 2]];
  const vb = [mesh.positions[o + 3], mesh.positions[o + 4], mesh.positions[o + 5]];
  const vc = [mesh.positions[o + 6], mesh.positions[o + 7], mesh.positions[o + 8]];

  // Triangle normal (unnormalised length decides degenerate handling).
  const e1 = [vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]];
  const e2 = [vc[0] - va[0], vc[1] - va[1], vc[2] - va[2]];
  const nx = e1[1] * e2[2] - e1[2] * e2[1];
  const ny = e1[2] * e2[0] - e1[0] * e2[2];
  const nz = e1[0] * e2[1] - e1[1] * e2[0];
  const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz);

  let projected;
  if (nLen > 0) {
    const ux = nx / nLen, uy = ny / nLen, uz = nz / nLen;
    const dist = ux * (va[0] - point[0]) + uy * (va[1] - point[1]) + uz * (va[2] - point[2]);
    projected = [point[0] + dist * ux, point[1] + dist * uy, point[2] + dist * uz];
  } else {
    projected = [point[0], point[1], point[2]];
  }

  // Barycentric coordinates; clamp to nearest edge when outside.
  const abx = vb[0] - va[0], aby = vb[1] - va[1], abz = vb[2] - va[2];
  const acx = vc[0] - va[0], acy = vc[1] - va[1], acz = vc[2] - va[2];
  const apx = projected[0] - va[0], apy = projected[1] - va[1], apz = projected[2] - va[2];
  const d00 = abx * abx + aby * aby + abz * abz;
  const d01 = abx * acx + aby * acy + abz * acz;
  const d02 = abx * apx + aby * apy + abz * apz;
  const d11 = acx * acx + acy * acy + acz * acz;
  const d12 = acx * apx + acy * apy + acz * apz;
  const inv = 1.0 / (d00 * d11 - d01 * d01 + 1e-30);
  const u = (d11 * d02 - d01 * d12) * inv;
  const v = (d00 * d12 - d01 * d02) * inv;

  if (!(u >= 0.0 && v >= 0.0 && u + v <= 1.0)) {
    const edges = [
      closestOnSegment(projected, va, vb),
      closestOnSegment(projected, vb, vc),
      closestOnSegment(projected, vc, va),
    ];
    let best = edges[0];
    let bestD = Infinity;
    for (const e of edges) {
      const dx = e[0] - projected[0], dy = e[1] - projected[1], dz = e[2] - projected[2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestD) { bestD = d; best = e; }
    }
    projected = best;
  }
  return projected;
}

/**
 * Outward (winding-order) normal of the mesh triangle nearest to `point`.
 * Additive display helper — used to lift curve tubes slightly off the
 * surface so they do not z-fight into the mesh. The fit math never calls
 * this; existing exports/semantics are unchanged.
 */
export function surfaceNormalAt(point, mesh) {
  const index = kdNearest(mesh.tree, point);
  const o = index * 9;
  const va = [mesh.positions[o], mesh.positions[o + 1], mesh.positions[o + 2]];
  const vb = [mesh.positions[o + 3], mesh.positions[o + 4], mesh.positions[o + 5]];
  const vc = [mesh.positions[o + 6], mesh.positions[o + 7], mesh.positions[o + 8]];
  const e1 = [vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]];
  const e2 = [vc[0] - va[0], vc[1] - va[1], vc[2] - va[2]];
  const n = [
    e1[1] * e2[2] - e1[2] * e2[1],
    e1[2] * e2[0] - e1[0] * e2[2],
    e1[0] * e2[1] - e1[1] * e2[0],
  ];
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len === 0) return [0, 0, 1];
  return [n[0] / len, n[1] / len, n[2] / len];
}

/**
 * Fit a smooth curve through clicked points and project it onto the mesh.
 * Returns { points: [[x,y,z],...], sMm: Float64Array, lengthMm: number }.
 */
export function fitCurve(clickedRows, mesh, options = {}) {
  const nSamples = options.nSamples ?? DEFAULT_N_SAMPLES;
  const smoothWindow = options.smoothWindow ?? DEFAULT_SMOOTH_WINDOW;
  if (nSamples < 2) throw new Error("nSamples must be at least 2");
  if (smoothWindow < 1) throw new Error("smoothWindow must be at least 1");

  // Drop consecutive near-duplicate clicks (< 0.1 mm), like MATLAB/Python.
  let pts = [];
  for (let i = 0; i < clickedRows.length; i++) {
    if (i === 0 || dist3(clickedRows[i], clickedRows[i - 1]) > MIN_CLICK_SPACING_MM) {
      pts.push(clickedRows[i]);
    }
  }
  if (pts.length < 2) throw new Error("at least 2 unique points are required");

  const flat = flattenPoints(pts);
  const dd = arclengthFlat(flat);
  const total = dd[dd.length - 1];
  const td = new Float64Array(nSamples);
  for (let i = 0; i < nSamples; i++) td[i] = (total * i) / (nSamples - 1);

  // Column-wise interpolation, same branch selection as Python.
  const cols = [0, 1, 2].map((axis) => {
    const ys = new Float64Array(pts.length);
    for (let i = 0; i < pts.length; i++) ys[i] = pts[i][axis];
    if (pts.length >= 4) return notAKernelCubic(dd, ys);
    if (pts.length === 3) return pchip(dd, ys);
    return linear(dd, ys);
  });

  const raw = new Float64Array(nSamples * 3);
  for (let i = 0; i < nSamples; i++) {
    raw[i * 3] = cols[0](td[i]);
    raw[i * 3 + 1] = cols[1](td[i]);
    raw[i * 3 + 2] = cols[2](td[i]);
  }

  // Project every sample onto the mesh (tree reused across queries).
  const projected = new Float64Array(nSamples * 3);
  for (let i = 0; i < nSamples; i++) {
    const p = projectPointToMesh([raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]], mesh);
    projected[i * 3] = p[0];
    projected[i * 3 + 1] = p[1];
    projected[i * 3 + 2] = p[2];
  }

  // Centred moving average, window shrinking at the ends.
  const half = (smoothWindow / 2) | 0;
  const smoothed = new Float64Array(nSamples * 3);
  for (let i = 0; i < nSamples; i++) {
    let hh = half;
    if (hh > i) hh = i;
    if (hh > nSamples - 1 - i) hh = nSamples - 1 - i;
    let sx = 0, sy = 0, sz = 0;
    const count = 2 * hh + 1;
    for (let j = i - hh; j <= i + hh; j++) {
      sx += projected[j * 3];
      sy += projected[j * 3 + 1];
      sz += projected[j * 3 + 2];
    }
    smoothed[i * 3] = sx / count;
    smoothed[i * 3 + 1] = sy / count;
    smoothed[i * 3 + 2] = sz / count;
  }

  const sMm = arclengthFlat(smoothed);
  return {
    points: pointRows(smoothed),
    sMm,
    lengthMm: sMm[nSamples - 1],
  };
}

function dist3(a, b) {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}