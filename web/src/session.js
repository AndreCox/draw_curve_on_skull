/**
 * CurveSession — the editing state machine for drawing curves on the skull.
 *
 * Web port of curve_on_skull/model.py with the same modes (IDLE / DRAW /
 * MOVE / DELETE) and the same fit semantics (the 0.1 mm consecutive-dedup
 * happens inside geometry.fitCurve, exactly like the Python core, so raw
 * clicks are kept verbatim for clicked_points.csv).
 *
 * Usability upgrades over the Python tool:
 *   - full operation undo (add / move / delete / clear), not just last point
 *   - automatic refit when an already-visible curve is edited
 *   - a message queue the UI renders in the status bar
 *   - a version counter + unsubscribe-able onChange for React bridges
 *
 * Pure logic — no three.js, no DOM — so it is unit-testable in node.
 */

import { fitCurve } from "./geometry.js";

export const Mode = Object.freeze({
  IDLE: "idle",
  DRAW: "draw",
  MOVE: "move",
  DELETE: "delete",
});

export class CurveSession {
  /** @param {object|null} mesh working mesh from geometry.meshFromStlGeometry() */
  constructor(mesh = null) {
    this.mesh = mesh;
    this.points = []; // [[x,y,z], ...] raw clicks in mm (duplicates kept, like Python)
    this.mode = Mode.IDLE;
    this.curveVisible = false;
    this.fit = null; // { points, sMm, lengthMm } | null
    this.preview = null; // provisional fit while drawing (live preview tube)
    this.undoStack = [];
    this.redoStack = [];
    this._drag = null; // in-flight drag-move: { index, old } | null
    this.message = null; // transient status text; UI consumes via takeMessage()
    this.version = 0; // bumped on every _emit (React useSyncExternalStore snapshot)
    this._listeners = [];
  }

  /** Subscribe; returns an unsubscribe function. */
  onChange(fn) {
    this._listeners.push(fn);
    return () => {
      this._listeners = this._listeners.filter((f) => f !== fn);
    };
  }

  _emit() {
    this.version++;
    this._updatePreview();
    for (const fn of [...this._listeners]) fn(this);
  }

  setMesh(mesh) {
    this.mesh = mesh;
    this._refitIfVisible();
    this._emit();
  }

  setMode(mode) {
    if (!Object.values(Mode).includes(mode)) throw new Error(`unknown mode: ${mode}`);
    this.mode = mode;
    this._emit();
  }

  // ---------- editing ----------

  /** @param {number[]} p [x,y,z] in mm. @param {string} note optional extra status text. */
  addPoint(p, note = "") {
    this._pushUndo({ type: "add", index: this.points.length });
    this.points.push([p[0], p[1], p[2]]);
    this._afterEdit(`Point ${this.points.length} added.${note ? ` ${note}` : ""}`);
  }

  movePoint(index, p) {
    if (index < 0 || index >= this.points.length) return;
    const old = this.points[index];
    this._pushUndo({ type: "move", index, old });
    this.points[index] = [p[0], p[1], p[2]];
    this._afterEdit(`Point ${index + 1} moved.`);
  }

  /**
   * Live drag update: no undo entry and no message per move (the first
   * call of a drag stashes the pre-drag position). commitDrag() pushes a
   * single undo entry; cancelDrag() restores the pre-drag position.
   */
  movePointLive(index, p) {
    if (index < 0 || index >= this.points.length) return;
    if (!this._drag) this._drag = { index, old: this.points[index] };
    this.points[index] = [p[0], p[1], p[2]];
    this._refitIfVisible();
    this._emit();
  }

  commitDrag() {
    if (!this._drag) return;
    const { index, old } = this._drag;
    this._drag = null;
    const cur = this.points[index];
    const moved =
      !cur || old[0] !== cur[0] || old[1] !== cur[1] || old[2] !== cur[2];
    if (moved) {
      this._pushUndo({ type: "move", index, old });
      this.message = `Point ${index + 1} moved.`;
    }
    this._emit();
  }

  cancelDrag() {
    if (!this._drag) return;
    const { index, old } = this._drag;
    this._drag = null;
    this.points[index] = old;
    this._refitIfVisible();
    this._emit();
  }

  deletePoint(index) {
    if (index < 0 || index >= this.points.length) return;
    const point = this.points[index];
    this._pushUndo({ type: "delete", index, point });
    this.points.splice(index, 1);
    this._afterEdit(`Point ${index + 1} deleted.`);
  }

  clearPoints() {
    if (this.points.length === 0) {
      this.message = "Nothing to clear.";
      this._emit();
      return;
    }
    this._pushUndo({ type: "clear", points: this.points.map((p) => [...p]) });
    this.points = [];
    this._afterEdit("All points cleared.");
  }

  /**
   * Index of the point nearest to p (3D distance, mm), or -1. With
   * maxDistMm, points farther away are ignored — MOVE/DELETE clicks far
   * from any point must not grab or destroy the globally nearest one.
   */
  nearestPointIndex(p, maxDistMm = Infinity) {
    let best = -1;
    let bestD = maxDistMm * maxDistMm;
    for (let i = 0; i < this.points.length; i++) {
      const q = this.points[i];
      const d =
        (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  undo() {
    const op = this.undoStack.pop();
    if (!op) {
      this.message = "Nothing to undo.";
      this._emit();
      return false;
    }
    if (op.type === "add") {
      const point = this.points.splice(op.index, 1)[0];
      this.redoStack.push({ type: "add", index: op.index, point });
    } else if (op.type === "move") {
      const cur = this.points[op.index];
      this.points[op.index] = op.old;
      this.redoStack.push({ type: "move", index: op.index, old: op.old, new: cur });
    } else if (op.type === "delete") {
      this.points.splice(op.index, 0, op.point);
      this.redoStack.push({ type: "delete", index: op.index, point: op.point });
    } else if (op.type === "clear") {
      this.points = op.points;
      this.redoStack.push({ type: "clear", points: [] });
    }
    this._afterEdit("Undone.");
    return true;
  }

  /**
   * Re-apply the most recently undone operation. Each redo re-pushes the
   * inverse op onto the undo stack, so a redo can itself be undone.
   */
  redo() {
    const op = this.redoStack.pop();
    if (!op) {
      this.message = "Nothing to redo.";
      this._emit();
      return false;
    }
    if (op.type === "add") {
      this.points.splice(op.index, 0, op.point);
      this.undoStack.push({ type: "add", index: op.index });
    } else if (op.type === "move") {
      const cur = this.points[op.index];
      this.points[op.index] = op.new;
      this.undoStack.push({ type: "move", index: op.index, old: cur });
    } else if (op.type === "delete") {
      this.points.splice(op.index, 1);
      this.undoStack.push({ type: "delete", index: op.index, point: op.point });
    } else if (op.type === "clear") {
      const prev = this.points.map((p) => [...p]);
      this.points = [];
      this.undoStack.push({ type: "clear", points: prev });
    }
    this._afterEdit("Redone.");
    return true;
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  // ---------- curve ----------

  /** Fit and show the curve. Returns true on success. */
  showCurve() {
    if (!this.mesh) {
      this.message = "Load a skull STL first.";
      this._emit();
      return false;
    }
    try {
      this.fit = fitCurve(this.points, this.mesh);
      this.curveVisible = true;
      this.message = `Curve fitted: L = ${this.fit.lengthMm.toFixed(2)} mm.`;
    } catch (err) {
      this.fit = null;
      this.curveVisible = false;
      this.message = friendlyFitError(err);
    }
    this._emit();
    return this.curveVisible;
  }

  hideCurve() {
    this.curveVisible = false;
    this._emit();
  }

  toggleCurve() {
    if (this.curveVisible) this.hideCurve();
    else this.showCurve();
  }

  /**
   * Fit for saving even when the curve is not on screen (the Python tool
   * refits on save). Returns the fit or null with a status message.
   */
  fitForSave() {
    if (!this.mesh) {
      this.message = "Load a skull STL first.";
      this._emit();
      return null;
    }
    try {
      return fitCurve(this.points, this.mesh);
    } catch {
      this.message = "Need at least 2 distinct points to save.";
      this._emit();
      return null;
    }
  }

  // ---------- internals ----------

  _pushUndo(op) {
    this.undoStack.push(op);
    this.redoStack.length = 0; // a new edit invalidates the redo branch
  }

  _afterEdit(msg) {
    this.message = msg;
    this._refitIfVisible();
    this._emit();
  }

  _refitIfVisible() {
    if (!this.curveVisible || !this.mesh) return;
    try {
      this.fit = fitCurve(this.points, this.mesh);
    } catch {
      this.fit = null;
      this.curveVisible = false;
      const warn = "Curve hidden — need at least 2 distinct points.";
      this.message = this.message ? `${this.message} ${warn}` : warn;
    }
  }

  /**
   * Live preview: while drawing (and while the finished curve is hidden),
   * keep a provisional fit of the current points so the viewer can draw a
   * thin preview tube that follows every click. Null when not drawable.
   */
  _updatePreview() {
    if (this.mode !== Mode.DRAW || this.curveVisible || !this.mesh) {
      this.preview = null;
      return;
    }
    try {
      this.preview = fitCurve(this.points, this.mesh);
    } catch {
      this.preview = null;
    }
  }

  takeMessage() {
    const m = this.message;
    this.message = null;
    return m;
  }
}

export function friendlyFitError(err) {
  const msg = String(err && err.message ? err.message : err);
  if (msg.includes("at least 2 unique points")) {
    return "Need at least 2 distinct points.";
  }
  return msg;
}