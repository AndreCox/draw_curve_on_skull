/**
 * Unit tests for the CurveSession state machine (pure logic, no DOM).
 * Run: node --test web/tests/session.test.mjs
 */

import test from "node:test";
import assert from "node:assert";
import { CurveSession, Mode } from "../src/session.js";
import { meshFromFacets } from "../src/geometry.js";

/** Flat mesh on z=0 covering [-10,10]^2 (two triangles). */
function planeMesh() {
  const positions = new Float32Array([
    -10, -10, 0, 10, -10, 0, 10, 10, 0,
    -10, -10, 0, 10, 10, 0, -10, 10, 0,
  ]);
  return meshFromFacets(positions, 2);
}

test("add points; undo removes them in order", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([3, 0, 0]);
  assert.equal(s.points.length, 2);
  assert.ok(s.canUndo());
  s.undo();
  assert.equal(s.points.length, 1);
  s.undo();
  assert.equal(s.points.length, 0);
  assert.equal(s.canUndo(), false);
  s.undo(); // no-op, sets a message
  assert.equal(s.points.length, 0);
  assert.match(s.takeMessage(), /Nothing to undo/);
});

test("move + undo restores the old position", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  s.movePoint(1, [5, 4, 0]);
  assert.deepEqual(s.points[1], [5, 4, 0]);
  s.undo();
  assert.deepEqual(s.points[1], [5, 0, 0]);
});

test("delete + undo reinserts at the original index", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  s.addPoint([5, 4, 0]);
  s.deletePoint(1);
  assert.equal(s.points.length, 2);
  assert.deepEqual(s.points[1], [5, 4, 0]);
  s.undo();
  assert.equal(s.points.length, 3);
  assert.deepEqual(s.points[1], [5, 0, 0]);
});

test("clear + undo restores all points", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  s.clearPoints();
  assert.equal(s.points.length, 0);
  s.undo();
  assert.equal(s.points.length, 2);
});

test("showCurve without a mesh asks for an STL", () => {
  const s = new CurveSession();
  s.addPoint([0, 0, 0]);
  s.addPoint([1, 0, 0]);
  assert.equal(s.showCurve(), false);
  assert.match(s.takeMessage(), /Load a skull STL/);
});

test("showCurve with <2 unique points mirrors the Python error", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([0, 0, 0]); // consecutive duplicate → 1 unique point
  assert.equal(s.showCurve(), false);
  assert.equal(s.takeMessage(), "Need at least 2 distinct points.");
});

test("raw duplicates are kept for CSV but deduped inside the fit", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  assert.equal(s.showCurve(), true);
  assert.equal(s.points.length, 3); // clicked_points.csv keeps all raw clicks
  assert.ok(s.fit.lengthMm > 4.5 && s.fit.lengthMm < 5.5, `L=${s.fit.lengthMm}`);
});

test("curve auto-refits while visible after an edit", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  s.showCurve();
  const l1 = s.fit.lengthMm;
  s.addPoint([5, 4, 0]);
  assert.equal(s.curveVisible, true);
  assert.notEqual(s.fit.lengthMm, l1);
  assert.ok(s.fit.lengthMm > 8, `L=${s.fit.lengthMm}`);
});

test("edits below 2 unique points hide the curve with a warning", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  s.showCurve();
  s.deletePoint(1);
  assert.equal(s.curveVisible, false);
  assert.match(s.takeMessage(), /Curve hidden/);
});

test("fitForSave works even when the curve is hidden", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  const fit = s.fitForSave();
  assert.ok(fit);
  assert.equal(s.curveVisible, false);
});

test("mode transitions validate input", () => {
  const s = new CurveSession();
  s.setMode(Mode.DRAW);
  assert.equal(s.mode, "draw");
  assert.throws(() => s.setMode("bogus"));
});

test("nearestPointIndex picks the closest point", () => {
  const s = new CurveSession();
  s.addPoint([0, 0, 0]);
  s.addPoint([10, 0, 0]);
  assert.equal(s.nearestPointIndex([9, 1, 0]), 1);
  assert.equal(s.nearestPointIndex([1, 0, 0]), 0);
  assert.equal(new CurveSession().nearestPointIndex([0, 0, 0]), -1);
});

test("nearestPointIndex honours a max-distance guard", () => {
  const s = new CurveSession();
  s.addPoint([0, 0, 0]);
  s.addPoint([10, 0, 0]);
  assert.equal(s.nearestPointIndex([9, 1, 0], 5), 1);
  assert.equal(s.nearestPointIndex([5, 0, 0], 4), -1); // ~5 mm from both
  assert.equal(s.nearestPointIndex([5, 0, 0]), 0); // unguarded: nearest wins
});

test("drag-move: one undo entry for the whole drag", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  const depth = s.undoStack.length;
  s.movePointLive(1, [5, 1, 0]);
  s.movePointLive(1, [5, 2, 0]);
  assert.deepEqual(s.points[1], [5, 2, 0]);
  assert.equal(s.undoStack.length, depth); // live moves push no undo entries
  s.commitDrag();
  assert.equal(s.undoStack.length, depth + 1); // exactly one entry per drag
  s.undo();
  assert.deepEqual(s.points[1], [5, 0, 0]); // restored to the pre-drag spot
});

test("cancelDrag restores the pre-drag position", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.movePointLive(0, [3, 0, 0]);
  s.cancelDrag();
  assert.deepEqual(s.points[0], [0, 0, 0]);
  assert.equal(s.undoStack.length, 1); // only the add
});

test("commitDrag without movement pushes nothing", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.movePointLive(0, [0, 0, 0]); // same position
  const depth = s.undoStack.length;
  s.commitDrag();
  assert.equal(s.undoStack.length, depth);
});

test("onChange listeners fire on edits", () => {
  const s = new CurveSession();
  let n = 0;
  s.onChange(() => n++);
  s.addPoint([0, 0, 0]);
  s.undo();
  assert.ok(n >= 2);
});

test("live preview tracks draws; suppressed when curve visible or not drawing", () => {
  const s = new CurveSession(planeMesh());
  s.setMode(Mode.DRAW);
  s.addPoint([0, 0, 0]);
  assert.equal(s.preview, null); // < 2 distinct points → no preview
  s.addPoint([5, 0, 0]);
  assert.ok(
    s.preview && s.preview.lengthMm > 4,
    `preview L=${s.preview && s.preview.lengthMm}`
  );
  s.showCurve();
  assert.equal(s.preview, null); // finished curve replaces the preview
  s.hideCurve();
  assert.ok(s.preview, "preview returns when the curve is hidden");
  s.setMode(Mode.IDLE);
  assert.equal(s.preview, null); // preview only while drawing
});

test("redo re-adds an undone point at its index", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  s.undo(); // removes point 2
  assert.equal(s.points.length, 1);
  assert.ok(s.canRedo());
  assert.equal(s.redo(), true);
  assert.deepEqual(s.points, [
    [0, 0, 0],
    [5, 0, 0],
  ]);
  assert.equal(s.canRedo(), false);
});

test("redo re-applies an undone move", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.movePoint(0, [7, 0, 0]);
  s.undo();
  assert.deepEqual(s.points[0], [0, 0, 0]);
  s.redo();
  assert.deepEqual(s.points[0], [7, 0, 0]);
});

test("redo re-deletes an undone delete", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  s.deletePoint(0);
  s.undo(); // point restored
  assert.equal(s.points.length, 2);
  s.redo();
  assert.equal(s.points.length, 1);
  assert.deepEqual(s.points[0], [5, 0, 0]);
});

test("redo re-clears an undone clear", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  s.clearPoints();
  s.undo();
  assert.equal(s.points.length, 2);
  s.redo();
  assert.equal(s.points.length, 0);
});

test("a new edit invalidates the redo branch", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  s.undo();
  assert.ok(s.canRedo());
  s.addPoint([9, 0, 0]); // diverges from the undone branch
  assert.equal(s.canRedo(), false);
  assert.equal(s.redo(), false);
  assert.equal(s.message, "Nothing to redo.");
});

test("redo of a committed drag restores the moved position", () => {
  const s = new CurveSession(planeMesh());
  s.addPoint([0, 0, 0]);
  s.addPoint([5, 0, 0]);
  const depth = s.undoStack.length;
  s.movePointLive(1, [5, 3, 0]);
  s.commitDrag();
  s.undo();
  assert.deepEqual(s.points[1], [5, 0, 0]);
  assert.equal(s.undoStack.length, depth);
  s.redo();
  assert.deepEqual(s.points[1], [5, 3, 0]);
  assert.equal(s.undoStack.length, depth + 1); // redo re-pushed the move
});