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

import { buildKdTree, kdNearest, kdNearestK } from "./kdtree.js";
import { notAKernelCubic, pchip, linear } from "./spline.js";

export const MIN_CLICK_SPACING_MM = 0.1;
export const DEFAULT_N_SAMPLES = 400;
export const DEFAULT_SMOOTH_WINDOW = 21;
/** Max chord length (mm) when densifying the click polyline for the hug fit. */
export const SUBDIV_MM = 2.5;

/**
 * Side-aware hug search width: when a dense chord point's nearest facet is
 * on the wrong wall (the chord sagged deeper than half the shell
 * thickness), the HUG_KNN_K nearest facet centroids are collected, the
 * ones facing away from the anchor click's normal are dropped, and the
 * point is projected onto the surviving facet whose closest point to it is
 * nearest. The clicked wall's facets sit within the K nearest centroids
 * for any realistic click spacing.
 */
const HUG_KNN_K = 20;
/** A facet counts as "same side as the anchor" when normal·anchor > this. */
const SIDE_DOT_MIN = 0.15;
/**
 * Fast-path distance (mm). A dense point whose nearest facet is on the
 * clicked wall AND within this range just hugs it. Deeper or farther
 * points need the directional search below.
 */
const HUG_SHALLOW_MAX_MM = 3.0;
/**
 * Outwardness cosine (0..1). A K-nearest candidate only counts as "the
 * clicked wall above" when its closest point to the dense point lies
 * roughly ALONG the anchor normal. A hole's rim is sideways (cos ~0) —
 * hugging onto it would drag the curve into the opening; the wall above
 * a sunken chord point is straight out (cos ~1).
 */
const HUG_OUTWARD_MIN = 0.5;
/**
 * Ray-march parameters (mm). When K-nearest cannot reach the clicked
 * wall — wide click spacing over a curved vault sags the chord 8-15 mm
 * below the surface, far beyond K-nearest range — the hug steps along
 * the anchor normal until it lands within HUG_MARCH_EPS of a same-side
 * facet. If nothing same-side lies along the normal within
 * HUG_MARCH_MAX, the point floats over a true void: it stays on the
 * chord and the curve bridges the gap taut, like cling film stretched
 * over a chip.
 */
const HUG_MARCH_STEP_MM = 0.8;
const HUG_MARCH_EPS_MM = 0.5;
const HUG_MARCH_MAX_MM = 20;
/**
 * Radial-fallback march range (mm). The anchor-normal march fails when a
 * click landed on an undercut facet whose normal points INTO the skull —
 * every dense point anchored to that click then marches the wrong way.
 * The fallback marches radially outward from the skull centroid instead,
 * which always points at the enclosing wall for a point inside the cranial
 * cavity. Chords that sag deep into the cavity can sit 20-25 mm below the
 * vault, so the radial range is longer than the anchor range.
 */
const HUG_RADIAL_MAX_MM = 30;

/**
 * Ray-march from p along the unit anchor normal a, stopping at the first
 * same-side facet whose surface lies within HUG_MARCH_EPS of a march
 * position. Wrong-side facets (the inner table of a thin shell, passed
 * through on the way up) are skipped — the march continues until it
 * reaches the clicked wall. Returns null when nothing same-side lies
 * along the normal within HUG_MARCH_MAX: the point floats over a void.
 */
function marchAlongNormal(p, a, mesh) {
  const maxSteps = Math.ceil(HUG_MARCH_MAX_MM / HUG_MARCH_STEP_MM);
  for (let s = 1; s <= maxSteps; s++) {
    const t = s * HUG_MARCH_STEP_MM;
    const q = [p[0] + a[0] * t, p[1] + a[1] * t, p[2] + a[2] * t];
    const f = kdNearest(mesh.tree, q);
    const qf = projectOntoFacet(q, mesh, f);
    if (dist3(qf, q) > HUG_MARCH_EPS_MM) continue; // no bone at this step
    const nf = facetNormalAt(mesh, f);
    if (nf[0] * a[0] + nf[1] * a[1] + nf[2] * a[2] > SIDE_DOT_MIN) return qf;
    // Wrong wall (inner table): keep marching toward the clicked wall.
  }
  return null;
}

/**
 * Vertex centroid of the mesh, computed once and cached on the mesh object.
 * For a skull this sits inside the cranial cavity — the natural "inside"
 * reference for deciding which way is outward.
 */
function meshCentroid(mesh) {
  if (mesh.centroid) return mesh.centroid;
  const pos = mesh.positions;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < pos.length; i += 3) {
    cx += pos[i];
    cy += pos[i + 1];
    cz += pos[i + 2];
  }
  const m = pos.length / 3;
  mesh.centroid = [cx / m, cy / m, cz / m];
  return mesh.centroid;
}

/**
 * Radial-fallback march: step outward from the skull centroid through p
 * until a facet whose winding normal faces the march direction lies within
 * HUG_MARCH_EPS. Marching away from the cavity, the first same-direction
 * facet IS the enclosing wall (the inner table faces back toward the
 * centroid and is skipped). Returns null when no wall lies within
 * HUG_RADIAL_MAX — a true void, so the point bridges on the chord.
 */
function marchRadial(p, mesh) {
  const centroid = meshCentroid(mesh);
  const dx = p[0] - centroid[0];
  const dy = p[1] - centroid[1];
  const dz = p[2] - centroid[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return null; // degenerate: point at the centroid
  const ux = dx / len, uy = dy / len, uz = dz / len;
  const maxSteps = Math.ceil(HUG_RADIAL_MAX_MM / HUG_MARCH_STEP_MM);
  for (let s = 1; s <= maxSteps; s++) {
    const t = s * HUG_MARCH_STEP_MM;
    const q = [p[0] + ux * t, p[1] + uy * t, p[2] + uz * t];
    const f = kdNearest(mesh.tree, q);
    const qf = projectOntoFacet(q, mesh, f);
    if (dist3(qf, q) > HUG_MARCH_EPS_MM) continue; // no bone at this step
    const nf = facetNormalAt(mesh, f);
    if (nf[0] * ux + nf[1] * uy + nf[2] * uz > SIDE_DOT_MIN) return qf;
    // Facet faces back toward the centroid (inner table): keep marching.
  }
  return null;
}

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
  return projectOntoFacet(point, mesh, kdNearest(t, point));
}

/**
 * Plane-project `point` onto facet `f` of the mesh and clamp to the
 * triangle — the facet math of projectPointToMesh(), with the facet given
 * instead of found. Used by the side-aware hug pass (geometry.js) and the
 * hole-entry backward march (nearmiss.js).
 */
export function projectOntoFacet(point, mesh, f) {
  const o = f * 9;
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
 * Outward (winding-order) unit normal of facet `f`; [0, 0, 1] when the
 * facet is degenerate. Winding matches the STL file normals on validated
 * scans (100% agreement on the reference skull).
 */
export function facetNormalAt(mesh, f) {
  const o = f * 9;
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
 * Python/MATLAB-parity fit (legacy, kept for the crosscheck reference):
 * spline through the clicks, project every sample, smooth. NOTE: this is the
 * pipeline that buried the curve inside thin shells — wide chords sag below
 * the surface and the nearest-centroid projection coin-flips between the
 * outer and inner wall; smoothing then runs last with no re-projection.
 * fitCurve() below is the cling-wrap replacement; see its doc comment.
 */
export function fitCurveLegacy(clickedRows, mesh, options = {}) {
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

/**
 * Cling-wrap fit (web v2 — the default). Returns
 * { points: [[x,y,z],...], sMm: Float64Array, lengthMm: number }.
 *
 * Why not the legacy pipeline: a spline through widely spaced clicks sags
 * below a thin shell by more than half its thickness, and the
 * nearest-centroid projection then coin-flips between the outer and inner
 * wall — the fitted curve ends up buried inside the skull ("goes under and
 * through"). Smoothing ran last there too, sinking the curve a further
 * ~0.1 mm below the surface with no re-projection.
 *
 * v2 instead densifies first: the click polyline is subdivided so every
 * chord is <= SUBDIV_MM (2.5 mm), then each dense point is hugged onto the
 * wall the clicks are on. The hug is side-aware: a chord point that sagged
 * deep enough for its nearest centroid facet to be the INNER wall gets the
 * K-nearest facets collected, the same-side ones (normal facing the anchor
 * click) scored by closest-point distance, and is projected onto the best
 * — so the curve wraps the near surface like cling film, bridging holes and
 * depressions via edge clamps. The hugging polyline is resampled by arc
 * length and smoothed with the Python-parity window-21 average, run last
 * exactly like the reference pipeline (the hug already guarantees wall
 * correctness, so no re-projection is needed — and re-projecting would
 * re-introduce facet-edge clamp jumps that stretch the curve).
 *
 * Pure and camera-independent: identical inputs always give the identical
 * curve (export-safe), and every step reuses the validated projection.
 */
export function fitCurve(clickedRows, mesh, options = {}) {
  const nSamples = options.nSamples ?? DEFAULT_N_SAMPLES;
  const smoothWindow = options.smoothWindow ?? DEFAULT_SMOOTH_WINDOW;
  const subdivMm = options.subdivMm ?? SUBDIV_MM;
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

  // 1. Densify: subdivide every click segment into chords <= subdivMm.
  //    Track which click each dense point belongs to — that click's
  //    surface normal is the side anchor for the hug pass.
  const dense = [pts[0]];
  const anchorOf = [0];
  // Dense indices that coincide with a click. The curve is SUPPOSED to bend
  // at a click (it passes through it), so those corners are intentional and
  // the untangle pass must not relax them — only mid-segment hairpins.
  const clickIdx = new Set([0]);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const n = Math.max(1, Math.ceil(dist3(a, b) / subdivMm));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      dense.push([
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]);
      anchorOf.push(t < 0.5 ? i - 1 : i);
      if (k === n) clickIdx.add(dense.length - 1); // t=1 lands exactly on click i
    }
  }

  // 2. Side-aware hug. Each dense point is hugged onto the wall its clicks
  //    are on. The side reference is the anchor click's outward normal —
  //    but a click can land on an undercut facet whose winding normal
  //    points INTO the skull, so an anchor failing the centroid "outer
  //    wall" test is replaced by the centroid-radial direction. Shallow
  //    points hug their nearest same-side facet; deeper points use
  //    K-nearest facets filtered to outward ones; points beyond K-nearest
  //    reach ray-march along the anchor normal, then radially from the
  //    centroid. Nothing found means a true void — the point bridges on
  //    the chord, taut like cling film over a chip.
  const centroid = meshCentroid(mesh);
  const clickNormals = pts.map((cp) => {
    const f = kdNearest(mesh.tree, cp);
    const nf = facetNormalAt(mesh, f);
    const o = f * 3;
    const outward =
      nf[0] * (mesh.centroids[o] - centroid[0]) +
      nf[1] * (mesh.centroids[o + 1] - centroid[1]) +
      nf[2] * (mesh.centroids[o + 2] - centroid[2]);
    if (outward > 0) return nf; // facet faces away from the cavity: outer wall
    const rx = cp[0] - centroid[0];
    const ry = cp[1] - centroid[1];
    const rz = cp[2] - centroid[2];
    const rl = Math.hypot(rx, ry, rz);
    return rl > 1e-6 ? [rx / rl, ry / rl, rz / rl] : nf;
  });
  const hugged = new Array(dense.length);
  for (let i = 0; i < dense.length; i++) {
    const p = dense[i];
    const a = clickNormals[anchorOf[i]];
    const f0 = kdNearest(mesh.tree, p);
    const q0 = projectOntoFacet(p, mesh, f0);
    const n0 = facetNormalAt(mesh, f0);
    if (
      n0[0] * a[0] + n0[1] * a[1] + n0[2] * a[2] > SIDE_DOT_MIN &&
      dist3(q0, p) <= HUG_SHALLOW_MAX_MM
    ) {
      hugged[i] = q0;
      continue;
    }
    // Outward K-nearest candidates: same side as the anchor and closest
    // point lying outward along it — a sideways closest point means a
    // hole's rim, not bone to hug.
    let bestQ = null;
    let bestD = Infinity;
    const cands = kdNearestK(mesh.tree, p, HUG_KNN_K);
    for (let c = 0; c < cands.length; c++) {
      const f = cands[c];
      const nf = facetNormalAt(mesh, f);
      if (nf[0] * a[0] + nf[1] * a[1] + nf[2] * a[2] <= SIDE_DOT_MIN) continue;
      const q = projectOntoFacet(p, mesh, f);
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      const dz = q[2] - p[2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d >= bestD) continue;
      const len = Math.sqrt(d);
      if ((dx * a[0] + dy * a[1] + dz * a[2]) / len < HUG_OUTWARD_MIN) continue;
      bestD = d;
      bestQ = q;
    }
    if (bestQ === null) {
      // Deep point beyond K-nearest reach: march along the anchor normal,
      // then radially outward from the centroid as a fallback.
      bestQ = marchAlongNormal(p, a, mesh);
      if (bestQ === null) bestQ = marchRadial(p, mesh);
    }
    // No wall in any direction: floating over a hole or opening — stay on
    // the chord and let the curve bridge the void taut.
    hugged[i] = bestQ !== null ? bestQ : p;
  }

  // 2b. Untangle. The hug places each dense point independently, so where a
  //    chord runs deep (crossing the cavity) neighbouring points can land on
  //    different walls — shooting out tens of mm and snapping back as
  //    out-and-back hairpins that render as lumps. Relax ONLY the tangled
  //    points toward their neighbours' midpoint so those excursions collapse,
  //    while smooth sections stay faithful to the wall. "Tangled" = a sharp
  //    reversal OR a segment far longer than the chord spacing (the outbound
  //    leg of an excursion). Endpoints (the clicks) are fixed. Runs before
  //    resampling so the arc-length resample sees an already-untangled polyline.
  const untangleIters = options.untangleIters ?? 12;
  const untangleLambda = options.untangleLambda ?? 0.5;
  const UNTANGLE_CURV_RAD = 0.7; // ~40°: sharper than any real cranial curvature
  const UNTANGLE_JUMP_MM = 6.0; // >> SUBDIV_MM chord spacing ⇒ an excursion leg
  for (let it = 0; it < untangleIters; it++) {
    const out = hugged.map((p) => [p[0], p[1], p[2]]);
    let moved = false;
    for (let i = 1; i < hugged.length - 1; i++) {
      if (clickIdx.has(i)) continue; // intentional corner at a click: keep it
      const a = hugged[i - 1];
      const b = hugged[i];
      const c = hugged[i + 1];
      const dPrev = dist3(a, b);
      const dNext = dist3(b, c);
      let deflection = 0;
      if (dPrev > 1e-9 && dNext > 1e-9) {
        // Deflection at b: angle between the incoming (b-a) and outgoing
        // (c-b) directions. 0 = straight ahead, ~PI = out-and-back hairpin.
        const dot =
          ((b[0] - a[0]) * (c[0] - b[0]) +
            (b[1] - a[1]) * (c[1] - b[1]) +
            (b[2] - a[2]) * (c[2] - b[2])) /
          (dPrev * dNext);
        deflection = Math.acos(Math.max(-1, Math.min(1, dot)));
      }
      const tangled =
        deflection > UNTANGLE_CURV_RAD ||
        dPrev > UNTANGLE_JUMP_MM ||
        dNext > UNTANGLE_JUMP_MM;
      if (!tangled) continue; // smooth, normal-length here: leave it alone
      out[i] = [
        b[0] + untangleLambda * ((a[0] + c[0]) / 2 - b[0]),
        b[1] + untangleLambda * ((a[1] + c[1]) / 2 - b[1]),
        b[2] + untangleLambda * ((a[2] + c[2]) / 2 - b[2]),
      ];
      moved = true;
    }
    for (let i = 0; i < hugged.length; i++) hugged[i] = out[i];
    if (!moved) break; // fully relaxed
  }

  // 3. Resample to nSamples by arc length. Linear interpolation between
  //    points <= 2.5 mm apart is accurate to well under 0.05 mm.
  const resampled = resampleByArcLength(flattenPoints(hugged), nSamples);

  // 4. Python-parity centred moving average (window shrinking at the ends),
  //    run LAST exactly like the reference pipeline. No re-projection after
  //    smoothing: the hug already put every point on the clicked wall, and
  //    the window's chord sag is tiny (<= ~0.1 mm on cranial curvature —
  //    the same order as the reference's own smoothing, which also runs
  //    last). Re-projecting here would re-introduce facet-edge clamp jumps
  //    (points averaged across a triangle boundary get clamped up to ~0.2 mm
  //    sideways), which stretch the curve — measured +11% length on the
  //    thin-shell regression test.
  const smoothed = movingAverageFlat(resampled, smoothWindow);
  const points = pointRows(smoothed);

  const sMm = arclengthFlat(flattenPoints(points));
  return {
    points,
    sMm,
    lengthMm: sMm[nSamples - 1],
  };
}

/** Centred moving average over flat [x,y,z,...]; window shrinks at the ends. */
function movingAverageFlat(flat, window) {
  const n = (flat.length / 3) | 0;
  const half = (window / 2) | 0;
  const out = new Float64Array(flat.length);
  for (let i = 0; i < n; i++) {
    let hh = half;
    if (hh > i) hh = i;
    if (hh > n - 1 - i) hh = n - 1 - i;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    const count = 2 * hh + 1;
    for (let j = i - hh; j <= i + hh; j++) {
      sx += flat[j * 3];
      sy += flat[j * 3 + 1];
      sz += flat[j * 3 + 2];
    }
    out[i * 3] = sx / count;
    out[i * 3 + 1] = sy / count;
    out[i * 3 + 2] = sz / count;
  }
  return out;
}

/** Linear arc-length resample of a flat polyline to exactly n points. */
function resampleByArcLength(flat, n) {
  const m = (flat.length / 3) | 0;
  const s = arclengthFlat(flat);
  const total = s[m - 1];
  const out = new Float64Array(n * 3);
  if (total <= 1e-12) {
    for (let i = 0; i < n; i++) {
      out[i * 3] = flat[0];
      out[i * 3 + 1] = flat[1];
      out[i * 3 + 2] = flat[2];
    }
    return out;
  }
  let j = 0;
  for (let i = 0; i < n; i++) {
    const target = (total * i) / (n - 1);
    while (j < m - 2 && s[j + 1] < target) j++;
    const segLen = s[j + 1] - s[j];
    const t = segLen > 1e-12 ? (target - s[j]) / segLen : 0;
    out[i * 3] = flat[j * 3] + (flat[j * 3 + 3] - flat[j * 3]) * t;
    out[i * 3 + 1] = flat[j * 3 + 1] + (flat[j * 3 + 4] - flat[j * 3 + 1]) * t;
    out[i * 3 + 2] = flat[j * 3 + 2] + (flat[j * 3 + 5] - flat[j * 3 + 2]) * t;
  }
  return out;
}

function dist3(a, b) {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}