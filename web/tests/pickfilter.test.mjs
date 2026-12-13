import test from "node:test";
import assert from "node:assert/strict";
import { chooseSurfaceHit } from "../src/pickfilter.js";

const rayDir = { x: 0, y: 0, z: -1 }; // camera looking down -Z

test("front-facing first hit is accepted", () => {
  const front = { point: { x: 1, y: 2, z: 3 }, normal: { x: 0, y: 0, z: 1 } }; // dot = -1
  const back = { point: { x: 1, y: 2, z: -5 }, normal: { x: 0, y: 0, z: -1 } };
  const r = chooseSurfaceHit([front, back], rayDir);
  assert.equal(r.frontFace, true);
  assert.equal(r.point, front.point);
});

test("back-facing first hit (hole entry) is flagged for shrink-wrap", () => {
  const back = { point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: -1 } }; // dot = +1
  const r = chooseSurfaceHit([back], rayDir);
  assert.equal(r.frontFace, false);
});

test("grazing hit (dot == 0) is treated as not front-facing", () => {
  const r = chooseSurfaceHit(
    [{ point: { x: 0, y: 0, z: 0 }, normal: { x: 1, y: 0, z: 0 } }],
    rayDir
  );
  assert.equal(r.frontFace, false);
});

test("empty / missing hits → null", () => {
  assert.equal(chooseSurfaceHit([], rayDir), null);
  assert.equal(chooseSurfaceHit(null, rayDir), null);
  assert.equal(chooseSurfaceHit(undefined, rayDir), null);
});

test("missing normal → accept (no winding info available)", () => {
  const r = chooseSurfaceHit([{ point: { x: 4, y: 5, z: 6 }, normal: null }], rayDir);
  assert.equal(r.frontFace, true);
});