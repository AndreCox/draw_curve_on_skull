/**
 * Compact 3-D kd-tree for nearest-neighbour queries on mesh centroids.
 *
 * Stands in for `scipy.spatial.cKDTree` (used by geometry.py only for
 * `.query()` nearest-centroid lookup). Centroids are a flat Float64Array
 * laid out [x0,y0,z0, x1,y1,z1, ...]. Build is O(n log n) with quickselect
 * medians; queries prune with the splitting-plane distance.
 */

const BUCKET = 8; // leaves hold at most this many points

export function buildKdTree(centroids) {
  const n = (centroids.length / 3) | 0;
  if (n === 0) throw new Error("kd-tree needs at least one point");

  let cap = 2 * n + 16;
  let axis = new Int8Array(cap);
  let left = new Int32Array(cap);
  let right = new Int32Array(cap);
  let start = new Int32Array(cap);
  let end = new Int32Array(cap);
  // Split-plane coordinate per node, captured at build time: child
  // partitions permute idx[mid:hi), so idx[mid] is NOT stable for queries.
  let splitVal = new Float64Array(cap);
  let count = 0;

  const idx = new Int32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;

  function grow() {
    cap *= 2;
    const na = new Int8Array(cap); na.set(axis); axis = na;
    const nl = new Int32Array(cap); nl.set(left); left = nl;
    const nr = new Int32Array(cap); nr.set(right); right = nr;
    const ns = new Int32Array(cap); ns.set(start); start = ns;
    const ne = new Int32Array(cap); ne.set(end); end = ne;
    const nv = new Float64Array(cap); nv.set(splitVal); splitVal = nv;
  }

  function newNode() {
    if (count === cap) grow();
    return count++;
  }

  // Dutch-flag quickselect: arrange idx[lo:hi) so idx[k] holds the k-th
  // smallest value along axis `ax` (random pivot; in-place swaps).
  function nthElement(lo, hi, k, ax) {
    while (hi - lo > 1) {
      const pivot = centroids[idx[lo + ((Math.random() * (hi - lo)) | 0)] * 3 + ax];
      let lt = lo, p = lo, gt = hi - 1;
      while (p <= gt) {
        const v = centroids[idx[p] * 3 + ax];
        if (v < pivot) {
          const t = idx[p]; idx[p] = idx[lt]; idx[lt] = t;
          lt++; p++;
        } else if (v > pivot) {
          const t = idx[p]; idx[p] = idx[gt]; idx[gt] = t;
          gt--;
        } else {
          p++;
        }
      }
      if (k < lt) hi = lt;
      else if (k > gt) lo = gt + 1;
      else return;
    }
  }

  // Widest-spread axis over idx[lo:hi).
  function widestAxis(lo, hi) {
    let min0 = Infinity, max0 = -Infinity, min1 = Infinity, max1 = -Infinity,
      min2 = Infinity, max2 = -Infinity;
    for (let i = lo; i < hi; i++) {
      const o = idx[i] * 3;
      const x = centroids[o], y = centroids[o + 1], z = centroids[o + 2];
      if (x < min0) min0 = x; if (x > max0) max0 = x;
      if (y < min1) min1 = y; if (y > max1) max1 = y;
      if (z < min2) min2 = z; if (z > max2) max2 = z;
    }
    const s0 = max0 - min0, s1 = max1 - min1, s2 = max2 - min2;
    return s0 >= s1 && s0 >= s2 ? 0 : s1 >= s2 ? 1 : 2;
  }

  function build(lo, hi) {
    const id = newNode();
    if (hi - lo <= BUCKET) {
      axis[id] = -1; left[id] = -1; right[id] = -1;
      start[id] = lo; end[id] = hi;
      return id;
    }
    const ax = widestAxis(lo, hi);
    const mid = (lo + hi) >> 1;
    nthElement(lo, hi, mid, ax);
    axis[id] = ax; start[id] = lo; end[id] = hi;
    splitVal[id] = centroids[idx[mid] * 3 + ax];
    left[id] = build(lo, mid);
    right[id] = build(mid, hi);
    return id;
  }

  const root = build(0, n);
  return { centroids, idx, root, axis, left, right, start, end, splitVal };
}

/**
 * Index of the centroid nearest to query point q = [qx, qy, qz].
 * Ties resolve to the smaller centroid index (cKDTree-like determinism).
 */
export function kdNearest(tree, q) {
  const { centroids, idx, root, axis, left, right, start, end, splitVal } = tree;
  let bestI = -1;
  let bestD = Infinity;

  function consider(pointIndex) {
    const o = pointIndex * 3;
    const dx = centroids[o] - q[0];
    const dy = centroids[o + 1] - q[1];
    const dz = centroids[o + 2] - q[2];
    const d = dx * dx + dy * dy + dz * dz;
    if (d < bestD || (d === bestD && (bestI < 0 || pointIndex < bestI))) {
      bestD = d;
      bestI = pointIndex;
    }
  }

  function visit(id) {
    const ax = axis[id];
    if (ax < 0) {
      for (let i = start[id]; i < end[id]; i++) consider(idx[i]);
      return;
    }
    const pivotVal = splitVal[id];
    const qv = q[ax];
    const goLeft = qv < pivotVal;
    const near = goLeft ? left[id] : right[id];
    const far = goLeft ? right[id] : left[id];
    visit(near);
    const dp = qv - pivotVal;
    if (dp * dp < bestD) visit(far);
  }

  visit(root);
  return bestI;
}

/**
 * Indices of the k facet centroids nearest to q = [qx, qy, qz], sorted by
 * distance (ties resolve to the smaller centroid index, like kdNearest).
 * k >= n returns every index sorted. Used by the side-aware hug pass:
 * the correct-wall facet may not be the single nearest centroid, but it
 * is always among the k nearest for realistic inputs.
 */
export function kdNearestK(tree, q, k) {
  const { centroids, idx, root, axis, left, right, start, end, splitVal } = tree;
  const n = (centroids.length / 3) | 0;
  const kk = Math.max(1, Math.min(k | 0, n));
  const candI = new Int32Array(kk); // kept sorted by (d2 asc, index asc)
  const candD = new Float64Array(kk);
  let count = 0;

  function consider(pointIndex) {
    const o = pointIndex * 3;
    const dx = centroids[o] - q[0];
    const dy = centroids[o + 1] - q[1];
    const dz = centroids[o + 2] - q[2];
    const d = dx * dx + dy * dy + dz * dz;
    if (count < kk) {
      let j = count++;
      while (
        j > 0 &&
        (candD[j - 1] > d || (candD[j - 1] === d && candI[j - 1] > pointIndex))
      ) {
        candD[j] = candD[j - 1];
        candI[j] = candI[j - 1];
        j--;
      }
      candD[j] = d;
      candI[j] = pointIndex;
      return;
    }
    // Full: evict the worst slot only when the newcomer beats it.
    const worstI = candI[kk - 1];
    if (d > candD[kk - 1] || (d === candD[kk - 1] && worstI < pointIndex)) return;
    let j = kk - 1;
    while (
      j > 0 &&
      (candD[j - 1] > d || (candD[j - 1] === d && candI[j - 1] > pointIndex))
    ) {
      candD[j] = candD[j - 1];
      candI[j] = candI[j - 1];
      j--;
    }
    candD[j] = d;
    candI[j] = pointIndex;
  }

  function visit(id) {
    const ax = axis[id];
    if (ax < 0) {
      for (let i = start[id]; i < end[id]; i++) consider(idx[i]);
      return;
    }
    const pivotVal = splitVal[id];
    const qv = q[ax];
    const goLeft = qv < pivotVal;
    const near = goLeft ? left[id] : right[id];
    const far = goLeft ? right[id] : left[id];
    visit(near);
    const dp = qv - pivotVal;
    // Prune the far subtree when even its closest possible point cannot
    // beat the current k-th best (<= keeps exact ties).
    if (count < kk || dp * dp <= candD[kk - 1]) visit(far);
  }

  visit(root);
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = candI[i];
  return out;
}