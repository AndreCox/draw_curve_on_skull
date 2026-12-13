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
 * Conform-lift parameters (mm). The lift is the final cling-film guarantee:
 * after smoothing, every sample that ended up BELOW the outer surface (the
 * smoothing chord-sag, an untangle excursion, a hug failure in a thin-shell
 * fold) is marched outward — along its anchor normal first, radially from
 * the centroid as fallback — and moved onto the first outward-facing bone
 * found ahead. Points already on/above the surface, and points floating
 * over a hole or opening (no bone within reach), do not move, so taut
 * bridges and the Python-parity smooth sections are preserved.
 */
const LIFT_RADIAL_MAX_MM = 8.0;
const LIFT_STEP_MM = 0.4;
const LIFT_EPS_MM = 0.45;
/** Facets scanned per sample when measuring penetration depth. */
const LIFT_K = 24;
/** The penetration field is smoothed along the curve with this window, so
 *  scan micro-relief (~±0.2 mm) never reaches the output and the movement
 *  field stays smooth (no facet-scale corrugation, no length stretch, no
 *  kinks at lift-region boundaries — a narrower window steps the movement
 *  field and kinked the reference curve 13x). Pen no longer bleeds across
 *  hole boundaries into floating bridges: the centroid guard leaves the
 *  rim-adjacent samples void, so a bridge region smooths over zeros. */
const LIFT_SMOOTH_WINDOW = 9;
/** Lift passes: the first lifts burial regions, the second re-measures on
 *  the lifted curve and cleans fold residuals; a pass with no triggers ends
 *  the loop early (typical: 2 passes on the reference skull). */
const LIFT_PASSES = 2;
/** A candidate surface point further than this LATERALLY from the sample
 *  is a hole rim or a fold flank, not the surface the sample belongs to —
 *  rejected, so taut bridges over openings are never sucked onto a rim. */
const LIFT_LATERAL_MAX_MM = 1.0;
/** Tighter lateral bound on the candidate facet's CENTROID (the projection
 *  guard above allows the clamped edge of a larger facet): the centroid
 *  must sit overhead-ish, or the facet merely reaches toward the sample
 *  from a distant rim and would drag a taut bridge onto it. */
const LIFT_CENTROID_MAX_MM = 0.7;
/** Depth cap on K-scan candidates: a guarded facet measuring deeper than
 *  this is not "my surface, slightly sunk" — it is rim geometry beside a
 *  void the curve is bridging. Measured on the reference skull: the
 *  burr-hole opening fed a +1.27 mm phantom pen to a sample standing in
 *  the void (phi=0) — the rim facet passed the side test (the centroid-
 *  radial there leans along the rim normal), the 0.7 mm centroid guard
 *  (lateral 0.33) and the 1.0 mm projection guard — and the biased lift
 *  answered it with a 1 mm bump that kinked the curve 46°. Deeper
 *  measurements fall through to the radial march, which either finds the
 *  true surface overhead (genuine deep burial / escapee — march landings
 *  are NOT capped) or nothing (taut bridge preserved). */
const LIFT_PEN_CAP_MM = 0.8;
/** Finishing window: the lift's movement field is continuous but carries
 *  facet-scale residual noise (±0.05 mm/sample) that reads as zigzag at
 *  0.375 mm sample spacing (measured on the reference skull: p90 deflection
 *  2.1° at the smoothed stage -> 9.9° after the lift). The lifted curve
 *  gets one more centred moving average here — straight bridge chords are
 *  invariant under averaging and the click corners were already rounded
 *  by the stage-4 average, so the character of the path is unchanged. */
const FINISH_WINDOW = 15;
/** Biased-lift threshold after the finishing average: samples shallower
 *  than this are invisible (the 1.2 mm tube still protrudes >0.8 mm) and
 *  stay put; deeper ones move by exactly the excess along the radial, in
 *  the same dilate+mean movement field — sparse, small and smooth, so the
 *  re-guarantee does not reintroduce the zigzag. Voids (bridges, wide
 *  openings) measure no penetration and are never touched. */
const FINISH_SAFE_PEN_MM = 0.3;

/**
 * Smoothed outward normal at a point: distance-weighted average of facet
 * winding normals within ANCHOR_RADIUS of p, restricted to the OUTWARD
 * hemisphere (facet normal · centroid-radial > 0). Both restrictions are
 * load-bearing on a thin shell:
 *  - single-facet normals jitter on this scan (70k non-manifold edges;
 *    observed: one click's facet normal pointed INTO the skull, another sat
 *    68° off its own neighbourhood) and one bad facet poisons the hug's
 *    side anchor;
 *  - on a thin shell the OPPOSITE wall sits inside any useful radius — on
 *    the 1.2 mm dome test shell its down-facing normals cancelled the
 *    up-facing ones and the anchor collapsed to radial (hug then failed
 *    its side test). The hemisphere filter drops the opposite wall and
 *    flipped junk; distance weighting lets the near surface dominate.
 * When nothing outward survives (or the average is inconsistent — fold
 * flank pairs), fall back to the centroid-radial direction, which always
 * points at the enclosing wall.
 */
const ANCHOR_RADIUS_MM = 2.0;
const ANCHOR_K = 80;
function smoothedOutwardNormal(mesh, p, centroid) {
  const rx = p[0] - centroid[0];
  const ry = p[1] - centroid[1];
  const rz = p[2] - centroid[2];
  const rl = Math.hypot(rx, ry, rz);
  const radial = rl > 1e-6 ? [rx / rl, ry / rl, rz / rl] : null;
  const cands = kdNearestK(mesh.tree, p, ANCHOR_K);
  const r2 = ANCHOR_RADIUS_MM * ANCHOR_RADIUS_MM;
  let ax = 0, ay = 0, az = 0, wsum = 0;
  for (const f of cands) {
    const o = f * 3;
    const dx = mesh.centroids[o] - p[0];
    const dy = mesh.centroids[o + 1] - p[1];
    const dz = mesh.centroids[o + 2] - p[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > r2) continue;
    const nf = facetNormalAt(mesh, f);
    if (radial && nf[0] * radial[0] + nf[1] * radial[1] + nf[2] * radial[2] <= 0) {
      continue; // faces the cavity (or is flipped junk): not our wall
    }
    const w = 1 - Math.sqrt(d2) / ANCHOR_RADIUS_MM; // linear falloff
    ax += nf[0] * w; ay += nf[1] * w; az += nf[2] * w;
    wsum += w;
  }
  const len = Math.hypot(ax, ay, az);
  if (wsum > 0 && len > 0.4 * wsum) {
    return [ax / len, ay / len, az / len];
  }
  return radial || [0, 0, 1];
}

/**
 * Ray-march from p along the unit direction a, stopping at the first
 * same-side facet whose surface lies within eps of a march position.
 * Wrong-side facets (the inner table of a thin shell, passed through on the
 * way up) are skipped — the march continues until it reaches the clicked
 * wall. Returns { q, f } for the landing facet point, or null when nothing
 * same-side lies along a within maxMm.
 */
function marchOutward(p, a, mesh, step, eps, maxMm) {
  const maxSteps = Math.ceil(maxMm / step);
  for (let s = 1; s <= maxSteps; s++) {
    const t = s * step;
    const q = [p[0] + a[0] * t, p[1] + a[1] * t, p[2] + a[2] * t];
    const f = kdNearest(mesh.tree, q);
    const qf = projectOntoFacet(q, mesh, f);
    if (dist3(qf, q) > eps) continue; // no bone at this step
    const nf = facetNormalAt(mesh, f);
    if (nf[0] * a[0] + nf[1] * a[1] + nf[2] * a[2] > SIDE_DOT_MIN) return { q: qf, f };
    // Wrong wall (inner table): keep marching toward the clicked wall.
  }
  return null;
}

/**
 * Ray-march from p along the unit anchor normal a, stopping at the first
 * same-side facet whose surface lies within HUG_MARCH_EPS of a march
 * position. Wrong-side facets (the inner table of a thin shell, passed
 * through on the way up) are skipped — the march continues until it
 * reaches the clicked wall. Returns null when nothing same-side lies
 * along the normal within HUG_MARCH_MAX: the point floats over a void.
 */
function marchAlongNormal(p, a, mesh) {
  const hit = marchOutward(p, a, mesh, HUG_MARCH_STEP_MM, HUG_MARCH_EPS_MM, HUG_MARCH_MAX_MM);
  return hit ? hit.q : null;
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
 * Squared lateral distance from p to facet f's CENTROID (perpendicular to
 * the facet normal) — the "does this facet belong to this location" test.
 * A facet whose centroid sits far laterally only reaches toward p through
 * its clamped projection or a march landing; accepting it drags taut
 * bridges over openings onto the opening's edge.
 */
function centroidLateralSq(mesh, f, p) {
  const o = f * 3;
  const cx = mesh.centroids[o] - p[0];
  const cy = mesh.centroids[o + 1] - p[1];
  const cz = mesh.centroids[o + 2] - p[2];
  const nf = facetNormalAt(mesh, f);
  const cn = nf[0] * cx + nf[1] * cy + nf[2] * cz;
  return cx * cx + cy * cy + cz * cz - cn * cn;
}

/**
 * Conform lift — the final cling-film guarantee. Measured on the reference
 * skull, the v2 pipeline left 36% of samples inside the bone material
 * (winding φ=1): smoothing chord-sag, untangle excursions and hug failures
 * in thin-shell folds all sink samples below the skin. Shallow sinking
 * (≤ ~0.3 mm) is invisible — the 1.2 mm tube still protrudes and the
 * polygon-offset material wins the depth test — so the lift only acts on
 * SYSTEMATIC sinking (the temporal-fold burials, cavity escapes), where
 * the tube genuinely clips through the skull.
 *
 * Direction: radially outward from the skull centroid — a globally smooth
 * field that always points at the enclosing wall. Click-normal anchors
 * were tried first and FAIL in folds: a single facet's normal (even
 * neighbourhood-smoothed) tilts 40-70° off the local surface there, and
 * moving along it pushed samples deeper into the bone (measured: φ 0→1 on
 * nine consecutive samples around click 3). The radial direction also
 * discriminates walls reliably in folds: outer-table facets pass the
 * side test, inner-table facets (normals facing the cavity) fail it.
 *
 * Movement field: the per-sample penetration is dilated (5-tap max) so an
 * isolated spike lifts its whole neighbourhood, then mean-smoothed along
 * the curve (window 9), and every sample moves by max(0, smoothed pen) —
 * continuous, gradual, radial. Three rejected variants all corrugated the
 * movement field at facet scale on the reference skull: moving ONTO each
 * sample's own nearest facet projection (+19% length), a per-sample raw
 * spike trigger (+7.4% length), and a per-sample obliquity divisor or
 * binary lift threshold (41-49 kinks >30°, hairpins to 107°). Fold
 * obliquity is handled by the second pass instead: it re-measures the
 * residual on the lifted curve.
 *
 * Guards: a candidate surface point further than LIFT_LATERAL_MAX laterally
 * is a hole rim or fold flank, not the surface the sample belongs to —
 * rejected, so taut bridges over openings are never sucked onto a rim.
 * Samples on/above the surface do not move; the Python-parity smooth
 * sections survive intact.
 */
export function conformLift(rows, mesh, options = {}) {
  // penBias: measured penetration is reduced by this much before the
  // movement field is built — the finishing pass calls the lift with a
  // bias so only samples deeper than the invisible threshold move.
  const penBias = options.penBias ?? 0;
  const centroid = meshCentroid(mesh);
  const n = rows.length;
  let cur = rows.map((p) => [p[0], p[1], p[2]]);
  // Two passes: the first lifts the burial regions, the second re-measures
  // on the lifted curve and cleans residuals (a single radial pass under-
  // corrects curved folds, where the linear obliquity compensation drifts).
  // A pass that triggers nothing ends the loop early.
  for (let pass = 0; pass < LIFT_PASSES; pass++) {
    const pen = new Float64Array(n); // signed: > 0 = below the local surface
    const latMax2 = LIFT_LATERAL_MAX_MM * LIFT_LATERAL_MAX_MM;
    const centMax2 = LIFT_CENTROID_MAX_MM * LIFT_CENTROID_MAX_MM;
    for (let i = 0; i < n; i++) {
      const p = cur[i];
      const rx = p[0] - centroid[0];
      const ry = p[1] - centroid[1];
      const rz = p[2] - centroid[2];
      const rl = Math.hypot(rx, ry, rz);
      if (rl < 1e-6) continue; // degenerate: at the centroid — leave alone
      const u = [rx / rl, ry / rl, rz / rl];
      // K-nearest scan: the nearest radially-outward-facing surface point
      // that lies overhead (within the lateral guard).
      const cands = kdNearestK(mesh.tree, p, LIFT_K);
      let bestD2 = Infinity;
      let bestSd = 0;
      for (const f of cands) {
        const nf = facetNormalAt(mesh, f);
        if (nf[0] * u[0] + nf[1] * u[1] + nf[2] * u[2] <= SIDE_DOT_MIN) continue;
        // Centroid guard (tighter than the projection guard below): the
        // facet must BELONG to this location.
        if (centroidLateralSq(mesh, f, p) > centMax2) continue;
        const q = projectOntoFacet(p, mesh, f);
        const dx = p[0] - q[0];
        const dy = p[1] - q[1];
        const dz = p[2] - q[2];
        const sd = nf[0] * dx + nf[1] * dy + nf[2] * dz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 - sd * sd > latMax2) continue; // rim / fold flank, not our wall
        if (sd < -LIFT_PEN_CAP_MM) continue; // deep rim beside a void — march decides
        if (d2 < bestD2) {
          bestD2 = d2;
          bestSd = sd;
        }
      }
      if (bestD2 < Infinity) {
        pen[i] = -bestSd - penBias;
        continue;
      }
      // No candidate within K-nearest reach: a deep escapee into the cavity
      // (or over a wide opening). March radially outward; accept the landing
      // only when it lies overhead (same lateral guard).
      const hit = marchOutward(p, u, mesh, LIFT_STEP_MM, LIFT_EPS_MM, LIFT_RADIAL_MAX_MM);
      if (hit) {
        const nf = facetNormalAt(mesh, hit.f);
        const q = hit.q;
        const dx = p[0] - q[0];
        const dy = p[1] - q[1];
        const dz = p[2] - q[2];
        const sd = nf[0] * dx + nf[1] * dy + nf[2] * dz;
        // Same "belongs to this location" centroid guard as the K-scan: a
        // march landing on a distant rim facet must not lift a taut bridge.
        if (
          sd < 0 &&
          dx * dx + dy * dy + dz * dz - sd * sd <= latMax2 &&
          centroidLateralSq(mesh, hit.f, p) <= centMax2
        ) {
          pen[i] = -sd - penBias;
        }
      }
    }
    // Movement field: dilate the penetration (5-tap max) so an isolated deep
    // spike lifts its whole neighbourhood, then mean-smooth (window 9) —
    // the movement amount varies gradually along the curve, so no facet-scale
    // corrugation and no length stretch. (Per-sample raw triggers were tried
    // and corrugate: +7.4% length on the reference skull.)
    const penD = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let m = pen[i];
      const lo = i > 2 ? i - 2 : 0;
      const hi = i + 2 < n - 1 ? i + 2 : n - 1;
      for (let j = lo; j <= hi; j++) if (pen[j] > m) m = pen[j];
      penD[i] = m;
    }
    const half = (LIFT_SMOOTH_WINDOW / 2) | 0;
    const penS = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let hh = half;
      if (hh > i) hh = i;
      if (hh > n - 1 - i) hh = n - 1 - i;
      let accP = 0;
      for (let j = i - hh; j <= i + hh; j++) accP += penD[j];
      penS[i] = accP / (2 * hh + 1);
    }
    const next = new Array(n);
    let movers = 0;
    for (let i = 0; i < n; i++) {
      const p = cur[i];
      // Continuous movement: max(0, penS) — a sample on/above the surface
      // does not move, a sunk sample moves exactly its smoothed
      // penetration. NO trigger threshold: a binary gate makes the
      // movement field discontinuous at every burial-region boundary
      // (measured: 41 kinks >30°, hairpin at 107°, on the reference
      // skull) — max(0,·) is continuous, so neighbouring samples differ
      // only by the smooth field's gradient. No obliquity compensation
      // either (it oscillated vault↔flank between neighbours and
      // corrugated the field); the second pass re-measures fold
      // residuals on the lifted curve instead.
      const t = penS[i] > 0 ? penS[i] : 0;
      if (t > 0.02) {
        movers++;
        const rx = p[0] - centroid[0];
        const ry = p[1] - centroid[1];
        const rz = p[2] - centroid[2];
        const rl = Math.hypot(rx, ry, rz);
        const u = [rx / rl, ry / rl, rz / rl];
        next[i] = [p[0] + u[0] * t, p[1] + u[1] * t, p[2] + u[2] * t];
      } else {
        next[i] = [p[0], p[1], p[2]];
      }
    }
    cur = next;
    if (movers === 0) break; // nothing left to lift
  }
  return cur;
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
 * Cling-wrap fit (web v3 — the default). Returns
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
 * length and smoothed with the Python-parity window-21 average.
 *
 * v3 adds the CONFORM LIFT (step 5): measured on the reference skull, the
 * v2 pipeline still left 36% of samples inside the bone material (winding
 * φ=1) — smoothing chord-sag, untangle excursions and hug failures in
 * thin-shell folds all sink samples below the skin, and a 1.2 mm tube
 * centred there visibly clips through the skull. The lift walks every
 * sample outward after smoothing and raises the sunk ones onto the first
 * outward-facing bone, with a lateral guard so taut bridges over holes are
 * never sucked onto a rim. Anchors are neighbourhood-smoothed facet
 * normals: single-facet normals jitter on this scan (70k non-manifold
 * edges) and one flipped facet poisons the hug's side test.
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
  if (options.onStage) options.onStage("dense", dense.map((p) => [...p]));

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
  // Smoothed ( neighbourhood-averaged ) outward normals: single-facet normals
  // jitter on this scan and one bad facet poisons the side anchor.
  const clickNormals = pts.map((cp) => smoothedOutwardNormal(mesh, cp, centroid));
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
  if (options.onStage) options.onStage("hugged", hugged.map((p) => [...p]));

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
  if (options.onStage) options.onStage("untangled", hugged.map((p) => [...p]));

  // 3. Resample to nSamples by arc length. Linear interpolation between
  //    points <= 2.5 mm apart is accurate to well under 0.05 mm.
  const resampled = resampleByArcLength(flattenPoints(hugged), nSamples);
  if (options.onStage) options.onStage("resampled", pointRows(resampled));

  // 4. Python-parity centred moving average (window shrinking at the ends).
  //    The window's chord sag is tiny (<= ~0.1 mm on cranial curvature — the
  //    same order as the reference's own smoothing), and re-projecting here
  //    the naive way would re-introduce facet-edge clamp jumps (points
  //    averaged across a triangle boundary get clamped up to ~0.2 mm
  //    sideways), which stretch the curve — measured +11% length on the
  //    thin-shell regression test.
  const smoothed = movingAverageFlat(resampled, smoothWindow);
  if (options.onStage) options.onStage("smoothed", pointRows(smoothed));

  // 5. Conform lift (v3 cling-film guarantee): the smoothing above can still
  //    leave samples a few tenths below the skin, and untangle excursions /
  //    hug failures in thin-shell folds can sink them further (measured on
  //    the reference skull: 36% of samples inside the bone material by
  //    generalized winding number before this pass). Every sample is walked
  //    OUTWARD — anchor normal first, centroid-radial as fallback — and
  //    lifted onto the first outward-facing bone found ahead when it lies
  //    below the surface. On/above-surface samples and taut bridges over
  //    holes do not move; the lift is radial-only, never a lateral
  //    re-projection, so no clamp jumps and no length stretching.
  const lifted = conformLift(pointRows(smoothed), mesh);
  if (options.onStage) options.onStage("lifted", lifted.map((p) => [...p]));

  // 6. Finish. The lift's movement field is continuous but carries
  //    facet-scale residual noise (~±0.05 mm/sample) that reads as zigzag
  //    at the 0.375 mm sample spacing (measured: p90 deflection 2.1° at
  //    the smoothed stage -> 9.9° after the lift). One more centred
  //    moving average kills it — straight bridge chords are invariant
  //    under averaging — then two light Laplacian passes round the
  //    single-sample spikes the average leaves behind (mixing a lifted
  //    bone-side sample with a chord-side one across the burr-hole edge
  //    kinked 46° under the average alone), and the BIASED lift that
  //    follows re-guarantees the surface: only samples sunk deeper than
  //    FINISH_SAFE_PEN_MM (invisible: the tube still protrudes >0.8 mm)
  //    move, by exactly the excess, in the same smooth movement field.
  let finished = pointRows(movingAverageFlat(flattenPoints(lifted), FINISH_WINDOW));
  for (let iter = 0; iter < 2; iter++) {
    const out = finished.map((p) => [p[0], p[1], p[2]]);
    for (let i = 1; i < finished.length - 1; i++) {
      for (let k = 0; k < 3; k++) {
        out[i][k] =
          finished[i][k] +
          0.5 * ((finished[i - 1][k] + finished[i + 1][k]) / 2 - finished[i][k]);
      }
    }
    finished = out;
  }
  const points = conformLift(finished, mesh, { penBias: FINISH_SAFE_PEN_MM });
  if (options.onStage) options.onStage("finished", points.map((p) => [...p]));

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