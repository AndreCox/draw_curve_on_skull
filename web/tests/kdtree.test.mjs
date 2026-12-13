import { test } from "node:test";
import assert from "node:assert/strict";
import { buildKdTree, kdNearest, kdNearestK } from "../src/kdtree.js";

// Deterministic LCG so failures reproduce.
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test("kd-nearest matches brute force on random points", () => {
  const rand = lcg(42);
  const n = 2000;
  const pts = new Float64Array(n * 3);
  for (let i = 0; i < n * 3; i++) pts[i] = rand() * 100 - 50;
  const tree = buildKdTree(pts);

  const qrand = lcg(7);
  for (let q = 0; q < 200; q++) {
    const query = [qrand() * 120 - 60, qrand() * 120 - 60, qrand() * 120 - 60];
    const idx = kdNearest(tree, query);
    // brute force
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = pts[i * 3] - query[0];
      const dy = pts[i * 3 + 1] - query[1];
      const dz = pts[i * 3 + 2] - query[2];
      bestD = Math.min(bestD, dx * dx + dy * dy + dz * dz);
    }
    const o = idx * 3;
    const dx = pts[o] - query[0];
    const dy = pts[o + 1] - query[1];
    const dz = pts[o + 2] - query[2];
    const d = dx * dx + dy * dy + dz * dz;
    assert.ok(
      Math.abs(d - bestD) < 1e-9 * Math.max(1, bestD),
      `query ${q}: kd d=${d} brute=${bestD}`
    );
  }
});

test("kd-nearest finds exact points when they exist", () => {
  const pts = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 5]);
  const tree = buildKdTree(pts);
  assert.equal(kdNearest(tree, [5, 5, 5]), 3);
  assert.equal(kdNearest(tree, [1.1, 0, 0]), 1);
  assert.equal(kdNearest(tree, [-10, 0, 0]), 0);
});

test("kd-tree handles a single point", () => {
  const tree = buildKdTree(new Float64Array([3, 4, 5]));
  assert.equal(kdNearest(tree, [100, 100, 100]), 0);
});

test("kd-tree handles clustered duplicates", () => {
  const pts = new Float64Array(3000);
  for (let i = 0; i < 1000; i++) {
    pts[i * 3] = 1; pts[i * 3 + 1] = 1; pts[i * 3 + 2] = 1;
  }
  pts[3000 - 3] = 9; pts[3000 - 2] = 9; pts[3000 - 1] = 9;
  const tree = buildKdTree(pts);
  assert.ok(kdNearest(tree, [1.2, 1, 1]) < 1000);
  assert.equal(kdNearest(tree, [9, 9, 9]), 999);
});

test("kdNearestK matches brute force (sorted, tie-broken by index)", () => {
  const rand = lcg(123);
  const n = 1500;
  const pts = new Float64Array(n * 3);
  for (let i = 0; i < n * 3; i++) pts[i] = rand() * 60 - 30;
  const tree = buildKdTree(pts);

  const qrand = lcg(9);
  for (let q = 0; q < 60; q++) {
    const query = [qrand() * 80 - 40, qrand() * 80 - 40, qrand() * 80 - 40];
    for (const k of [1, 5, 20]) {
      const got = kdNearestK(tree, query, k);
      const all = [];
      for (let i = 0; i < n; i++) {
        const dx = pts[i * 3] - query[0];
        const dy = pts[i * 3 + 1] - query[1];
        const dz = pts[i * 3 + 2] - query[2];
        all.push([dx * dx + dy * dy + dz * dz, i]);
      }
      all.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const want = all.slice(0, k).map((e) => e[1]);
      assert.deepEqual(got, want, `query ${q} k=${k}`);
    }
  }
});

test("kdNearestK breaks distance ties by facet index", () => {
  const pts = new Float64Array(3000);
  for (let i = 0; i < 1000; i++) {
    pts[i * 3] = 1; pts[i * 3 + 1] = 1; pts[i * 3 + 2] = 1;
  }
  pts[2997] = 9; pts[2998] = 9; pts[2999] = 9;
  const tree = buildKdTree(pts);
  // 1000 exact ties at the query -> ascending facet indices.
  assert.deepEqual(kdNearestK(tree, [1, 1, 1], 5), [0, 1, 2, 3, 4]);
  // k larger than n returns every point, still sorted.
  assert.equal(kdNearestK(tree, [1, 1, 1], 5000).length, 1000);
});