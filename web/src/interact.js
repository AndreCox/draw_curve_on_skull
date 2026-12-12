/**
 * Pointer interaction: shrink-wrap raycast picking against the skull mesh
 * only (all overlays are ignored, like the Python tool's pickable=False
 * actors), click-vs-drag discrimination, hover ghost / nearest-point
 * highlight and mode dispatch into the CurveSession.
 *
 * Click tolerance mirrors model.py: a press/release pair counts as a click
 * when the pointer moved at most CLICK_TOLERANCE_LOGICAL_PX (CSS px).
 *
 * Picking notes:
 *  - camera.updateMatrixWorld() runs before every pick: the render loop is
 *    rAF-driven and can be throttled (background tab, headless browser),
 *    and a stale camera matrix would send rays in the wrong direction.
 *  - The skull STL is a thin shell with holes and openings. A first hit is
 *    accepted verbatim only when it is front-facing AND on the camera-facing
 *    hemisphere (_isNearSide): through an opening, the far wall's inner
 *    surface is front-facing from the cavity side and would otherwise be
 *    accepted — that was the click-through bug. Backwards (hole) entries
 *    and far-side verbatim hits both snap to the nearest camera-facing
 *    near-side surface point along the ray (nearestNearSideOnRay), or the
 *    click is rejected when no bone is under the ray — the pen never clips
 *    through. Rays that miss entirely still fall back to
 *    nearestSurfaceOnRay() (NEAR_MISS_SNAP_MM).
 */

import * as THREE from "three";
import { Mode } from "./session.js";
import { chooseSurfaceHit } from "./pickfilter.js";
import {
  nearestSurfaceOnRay,
  nearestNearSideOnRay,
  NEAR_SIDE_SNAP_MM,
} from "./nearmiss.js";

export const CLICK_TOLERANCE_LOGICAL_PX = 4.0;
/** Max distance (mm, world) from a click to a point for MOVE/DELETE. */
export const PICK_RADIUS_MM = 8.0;
/** Min ms between drag-move surface picks (high-Hz mice throttle). */
export const DRAG_THROTTLE_MS = 12;

export class Interactor {
  constructor({ viewer, session, onStatus, onHover }) {
    this.viewer = viewer;
    this.session = session;
    this.onStatus = onStatus || (() => {});
    // Live surface-point feed for the viewport HUD ({ point, snap } | null).
    this.onHover = onHover || (() => {});
    this.lastHit = null; // last hover surface point [x,y,z] | null
    this._down = null; // { x, y, button }
    this._dragPoint = null; // point index being drag-moved (MOVE mode) | null
    this._dragMoved = false;
    this._dragPending = null; // last throttled drag sample awaiting apply
    this._dragLast = 0; // performance.now() of the last applied sample
    this._raycaster = new THREE.Raycaster();
    this._pointer = new THREE.Vector2();
    this._hoverPending = null;
    this._hoverScheduled = false;

    const dom = viewer.renderer.domElement;
    dom.addEventListener("pointerdown", (e) => this._onDown(e));
    dom.addEventListener("pointermove", (e) => this._onMove(e));
    dom.addEventListener("pointerup", (e) => this._onUp(e));
    dom.addEventListener("pointerleave", () => this._clearHover());
    dom.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  // ---------- picking ----------

  /** Facet normal of a hit: STL file normal preferred (winding-independent), winding fallback. */
  _facetNormal(hit) {
    const geo = this.viewer.skullMesh && this.viewer.skullMesh.geometry;
    const normalAttr = geo && geo.attributes && geo.attributes.normal;
    if (normalAttr && hit.faceIndex != null) {
      // three-mesh-bvh (setIndex defaults to true) attaches a permutation index to the
      // geometry, so faceIndex is an INDEX-BUFFER position, not a facet number: the hit
      // triangle's first vertex is index.getX(faceIndex * 3). Without the BVH the geometry
      // is non-indexed and facet f simply owns vertices 3f..3f+2.
      const idx = geo.index;
      const v0 = idx ? idx.getX(hit.faceIndex * 3) : hit.faceIndex * 3;
      const o = v0 * 3;
      const a = normalAttr.array;
      if (a[o] !== 0 || a[o + 1] !== 0 || a[o + 2] !== 0) {
        return { x: a[o], y: a[o + 1], z: a[o + 2] };
      }
    }
    return hit.face
      ? { x: hit.face.normal.x, y: hit.face.normal.y, z: hit.face.normal.z }
      : null;
  }

  /**
   * Shrink-wrapped surface point under the pointer.
   * Returns { point: [x,y,z], snap: null | "hole" | "far" | "near" } |
   * null when nothing on the NEAR side lies under the ray (the click is
   * rejected rather than landing on the inner/far wall).
   */
  _pickSurface(event) {
    const mesh = this.viewer.skullMesh;
    if (!mesh) return null;
    // Keep camera matrices fresh even when the render loop is throttled.
    this.viewer.camera.updateMatrixWorld();
    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    this._pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this._raycaster.setFromCamera(this._pointer, this.viewer.camera);
    const hits = this._raycaster.intersectObject(mesh, false);
    if (hits.length === 0) {
      // Near-miss shrink-wrap: the ray passed close to the skull (just off
      // the silhouette, or through a hole too small to hit) — snap to the
      // nearest surface point within NEAR_MISS_SNAP_MM so the pen stays
      // on the skull. The hover ghost shows the snap before the click.
      const frame = this._rayFrame();
      const near =
        frame && this.session.mesh
          ? nearestSurfaceOnRay(frame.ray, this.session.mesh, frame.bounds)
          : null;
      return near ? { point: near.point, snap: "near" } : null;
    }
    const mapped = hits.map((h) => ({ point: h.point, normal: this._facetNormal(h) }));
    const chosen = chooseSurfaceHit(mapped, this._raycaster.ray.direction);
    if (!chosen) return null;
    const entry = [chosen.point.x, chosen.point.y, chosen.point.z];
    // Clip-through guard. A front-facing first hit can STILL be the far
    // wall's inner surface when the ray slipped through an opening (the
    // inner wall faces the cavity, i.e. toward the ray), and a backwards
    // entry (hole rim / inner wall) projects to the nearest centroid —
    // which can be the far wall. Accept verbatim only near-side hits;
    // everything else snaps to the closest camera-facing near-side point
    // along the ray, or the click is rejected when no bone is under it.
    if (chosen.frontFace && this._isNearSide(entry))
      return { point: entry, snap: null };
    if (!this.session.mesh) return { point: entry, snap: null };
    const frame = this._rayFrame();
    const snapped =
      frame && frame.center
        ? nearestNearSideOnRay(
            frame.ray,
            this.session.mesh,
            frame.bounds,
            frame.camPos,
            frame.center,
            NEAR_SIDE_SNAP_MM
          )
        : null;
    if (!snapped) return null; // no near-side bone under the ray — reject
    return { point: snapped.point, snap: chosen.frontFace ? "far" : "hole" };
  }

  /**
   * Skull centre (mean vertex position), cached per mesh — the reference
   * point for the near-side hemisphere test. The skull mesh carries an
   * identity transform, so world space == mesh space.
   */
  get _skullCenter() {
    const m = this.session.mesh;
    if (!m) return null;
    if (this._centerMesh !== m) {
      const pos = m.positions;
      let cx = 0,
        cy = 0,
        cz = 0;
      for (let i = 0; i < pos.length; i += 3) {
        cx += pos[i];
        cy += pos[i + 1];
        cz += pos[i + 2];
      }
      const n = pos.length / 3;
      this._centerCache = n ? [cx / n, cy / n, cz / n] : [0, 0, 0];
      this._centerMesh = m;
    }
    return this._centerCache;
  }

  /** True when p lies in the camera-facing hemisphere of the skull centre. */
  _isNearSide(p) {
    const c = this._skullCenter;
    if (!c) return true; // no working mesh yet — nothing to test against
    const cam = this.viewer.camera.position;
    const cx = c[0], cy = c[1], cz = c[2];
    return (
      (p[0] - cx) * (cam.x - cx) +
        (p[1] - cy) * (cam.y - cy) +
        (p[2] - cz) * (cam.z - cz) >
      0
    );
  }

  /** Ray, AABB bounds and camera position as plain arrays for the snaps. */
  _rayFrame() {
    const b = this.viewer.bounds;
    if (!b) return null;
    const r = this._raycaster.ray;
    const cam = this.viewer.camera.position;
    return {
      ray: {
        origin: [r.origin.x, r.origin.y, r.origin.z],
        direction: [r.direction.x, r.direction.y, r.direction.z],
      },
      bounds: {
        min: [b.min.x, b.min.y, b.min.z],
        max: [b.max.x, b.max.y, b.max.z],
      },
      camPos: [cam.x, cam.y, cam.z],
      center: this._skullCenter,
    };
  }

  // ---------- pointer events ----------

  _onDown(event) {
    this.onHover(null); // the HUD resumes on the next hover/drag sample
    this._down = { x: event.clientX, y: event.clientY, button: event.button };
    // MOVE mode: a left-press within PICK_RADIUS_MM of a point grabs it for
    // drag-moving; OrbitControls stay off until release.
    if (event.button === 0 && this.session.mode === Mode.MOVE) {
      const surf = this._pickSurface(event);
      if (surf) {
        const i = this.session.nearestPointIndex(surf.point, PICK_RADIUS_MM);
        if (i >= 0) {
          this._dragPoint = i;
          this._dragMoved = false;
          this.viewer.controls.enabled = false;
          const dom = this.viewer.renderer.domElement;
          if (event.pointerId != null && dom.setPointerCapture) {
            try {
              dom.setPointerCapture(event.pointerId);
            } catch {
              /* synthetic events have no capturable pointer */
            }
          }
        }
      }
    }
  }

  _onUp(event) {
    if (this._dragPoint != null) {
      if (this._dragPending) {
        // Apply the final (throttled) position before committing.
        const ev = this._dragPending;
        this._dragPending = null;
        this._dragApply(ev);
      }
      this._dragPoint = null;
      this.viewer.controls.enabled = true;
      if (this._dragMoved) {
        this.session.commitDrag();
        this.viewer.setHighlight(null, this.session.points);
        this._down = null;
        return;
      }
      // Grabbed but never moved: fall through and treat the gesture as a click.
    }
    if (!this._down) return;
    const moved = Math.hypot(event.clientX - this._down.x, event.clientY - this._down.y);
    const button = this._down.button;
    this._down = null;
    if (moved > CLICK_TOLERANCE_LOGICAL_PX) return; // orbit/pan drag, not a click

    const mode = this.session.mode;
    if (button === 2) {
      // Right-click finishes drawing (like the Python tool); right-drag still pans.
      if (mode === Mode.DRAW) this._finishDrawing();
      return;
    }
    if (button !== 0 || mode === Mode.IDLE) return;

    const surf = this._pickSurface(event);
    if (!surf) {
      if (mode === Mode.DRAW) this.onStatus("Click on the skull to place a point.");
      else if (mode === Mode.MOVE) this.onStatus("Click on the skull near the point you want to move.");
      else if (mode === Mode.DELETE) this.onStatus("Click on the skull near the point you want to delete.");
      return;
    }
    const p = surf.point;
    if (mode === Mode.DRAW) {
      const note =
        surf.snap === "hole"
          ? "Snapped to the near surface (ray passed through a hole)."
          : surf.snap === "far"
            ? "Snapped to the near surface (ray slipped through an opening)."
            : surf.snap === "near"
              ? "Snapped to the nearest surface (click was just off the skull)."
              : "";
      this.session.addPoint(p, note);
    } else if (mode === Mode.MOVE) {
      const i = this.session.nearestPointIndex(p, PICK_RADIUS_MM);
      if (i >= 0) this.session.movePoint(i, p);
      else
        this.onStatus(
          this.session.points.length === 0
            ? "No points yet — draw some first."
            : `No point within ${PICK_RADIUS_MM} mm — click closer to a point, or drag it.`
        );
    } else if (mode === Mode.DELETE) {
      const i = this.session.nearestPointIndex(p, PICK_RADIUS_MM);
      if (i >= 0) this.session.deletePoint(i);
      else
        this.onStatus(
          this.session.points.length === 0
            ? "No points to delete."
            : `No point within ${PICK_RADIUS_MM} mm — click closer to a point.`
        );
    }
  }

  /** Apply one drag-move sample: project to the surface and live-move. */
  _dragApply(event) {
    const surf = this._pickSurface(event);
    if (surf) {
      this.onHover(surf);
      this.session.movePointLive(this._dragPoint, surf.point);
      this._dragMoved = true;
      this.viewer.setHighlight(this._dragPoint, this.session.points);
    }
  }

  _onMove(event) {
    if (this._dragPoint != null) {
      // Drag-move: time-throttle surface picks so high-frequency mice
      // don't backlog raycast+refit work. The trailing position is
      // always applied — here once the window elapses, or on release.
      const now = performance.now();
      if (now - this._dragLast >= DRAG_THROTTLE_MS) {
        this._dragLast = now;
        this._dragPending = null;
        this._dragApply(event);
      } else {
        this._dragPending = { clientX: event.clientX, clientY: event.clientY };
      }
      return;
    }
    if (this._down) return; // dragging: orbit/pan owns the pointer
    this._hoverPending = { clientX: event.clientX, clientY: event.clientY };
    if (this._hoverScheduled) return;
    this._hoverScheduled = true;
    // Throttle hover raycasts to one per animation frame.
    requestAnimationFrame(() => {
      this._hoverScheduled = false;
      if (this._hoverPending) this._hover(this._hoverPending);
      this._hoverPending = null;
    });
  }

  _hover(event) {
    const surf = this._pickSurface(event);
    this.lastHit = surf ? surf.point : null;
    this.onHover(surf);
    const mode = this.session.mode;
    if (mode === Mode.DRAW) {
      this.viewer.setHover(surf ? surf.point : null, surf ? surf.snap : null);
      this.viewer.setHighlight(null, this.session.points);
    } else if (mode === Mode.MOVE || mode === Mode.DELETE) {
      // Halo only on grabbable points (within PICK_RADIUS_MM).
      this.viewer.setHover(null, null);
      if (surf) {
        const i = this.session.nearestPointIndex(surf.point, PICK_RADIUS_MM);
        this.viewer.setHighlight(i >= 0 ? i : null, this.session.points);
      } else {
        this.viewer.setHighlight(null, this.session.points);
      }
    } else {
      this._clearHover();
    }
  }

  _clearHover() {
    this.lastHit = null;
    this.onHover(null);
    this.viewer.setHover(null, null);
    this.viewer.setHighlight(null, this.session.points);
  }

  _finishDrawing() {
    this.session.setMode(Mode.IDLE);
    if (this.session.points.length >= 2) {
      // Usability upgrade: fitting immediately after the last click.
      this.session.showCurve();
    } else {
      this.onStatus("Drawing finished — a curve needs at least 2 distinct points.");
    }
  }
}