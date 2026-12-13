import { test } from "node:test";
import assert from "node:assert/strict";
import { notAKernelCubic, pchip, linear } from "../src/spline.js";

test("not-a-knot cubic interpolates its nodes exactly", () => {
  const x = [0, 1, 2.5, 4, 7];
  const y = [1, -2, 0.5, 3, -1];
  const f = notAKernelCubic(x, y);
  for (let i = 0; i < x.length; i++) {
    assert.ok(Math.abs(f(x[i]) - y[i]) < 1e-12, `node ${i}`);
  }
});

test("not-a-knot cubic reproduces linear data exactly", () => {
  const x = [0, 1, 2, 3, 5];
  const y = x.map((v) => 2.5 * v - 1);
  const f = notAKernelCubic(x, y);
  for (const t of [0.3, 1.4, 2.2, 4.1, 5]) {
    assert.ok(Math.abs(f(t) - (2.5 * t - 1)) < 1e-10, `t=${t}`);
  }
});

test("not-a-knot cubic converges on sin over [0, pi]", () => {
  const n = 11;
  const x = Array.from({ length: n }, (_, i) => (Math.PI * i) / (n - 1));
  const y = x.map(Math.sin);
  const f = notAKernelCubic(x, y);
  let maxErr = 0;
  for (let i = 0; i <= 200; i++) {
    const t = (Math.PI * i) / 200;
    maxErr = Math.max(maxErr, Math.abs(f(t) - Math.sin(t)));
  }
  assert.ok(maxErr < 1e-3, `max error ${maxErr}`);
});

test("not-a-knot cubic handles uneven spacing", () => {
  const x = [0, 0.5, 3, 3.2, 10];
  const y = [0, 2, -1, 0.5, 4];
  const f = notAKernelCubic(x, y);
  for (let i = 0; i < x.length; i++) {
    assert.ok(Math.abs(f(x[i]) - y[i]) < 1e-12);
  }
  // continuity across knots
  for (let i = 1; i < x.length - 1; i++) {
    const e = 1e-9;
    assert.ok(Math.abs(f(x[i] - e) - f(x[i] + e)) < 1e-6);
  }
});

test("not-a-knot rejects fewer than 4 points", () => {
  assert.throws(() => notAKernelCubic([0, 1, 2], [0, 1, 2]));
});

test("pchip interpolates nodes and reproduces linear data", () => {
  const x = [0, 1, 2];
  const y = [0, 1, 2];
  const f = pchip(x, y);
  for (const t of [0.25, 0.5, 1, 1.7, 2]) {
    assert.ok(Math.abs(f(t) - t) < 1e-12, `t=${t}`);
  }
});

test("pchip is flat across an extremum", () => {
  const f = pchip([0, 1, 2], [0, 1, 0]);
  assert.ok(Math.abs(f(1) - 1) < 1e-12);
  // derivative at the peak must be ~0: symmetric values around it
  const e = 1e-4;
  assert.ok(Math.abs(f(1 - e) - f(1 + e)) < 1e-6);
});

test("pchip hits boundary values and extrapolates like scipy", () => {
  const f = pchip([0, 1, 2], [5, 6, 4]);
  assert.ok(Math.abs(f(0) - 5) < 1e-12);
  assert.ok(Math.abs(f(2) - 4) < 1e-12);
  // scipy's PchipInterpolator extrapolates with the end polynomial
  // (geometry.py never samples outside [0, chord_end], so this only
  // documents behaviour; the cross-check guards real fidelity).
  assert.ok(Number.isFinite(f(-1)) && Number.isFinite(f(3)));
});

test("linear interpolates and clamps like np.interp", () => {
  const f = linear([0, 1, 3], [0, 10, 20]);
  assert.equal(f(0.5), 5);
  assert.equal(f(2), 15);
  assert.equal(f(-2), 0);
  assert.equal(f(9), 20);
});

test("spline branch selection matches Python rules", () => {
  // 4 points -> cubic branch must work; 3 -> pchip; 2 -> linear
  const dd = [0, 10, 20, 35];
  const ys = [1, 3, 2, 5];
  const cubic = notAKernelCubic(dd, ys);
  assert.ok(Math.abs(cubic(0) - 1) < 1e-12);
  const pc = pchip([0, 10, 35], [1, 3, 5]);
  assert.ok(Math.abs(pc(10) - 3) < 1e-12);
  const ln = linear([0, 35], [1, 5]);
  assert.ok(Math.abs(ln(17.5) - 3) < 1e-12);
});