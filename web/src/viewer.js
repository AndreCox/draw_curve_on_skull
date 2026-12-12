/**
 * Three.js scene: skull mesh, point markers, fitted-curve tube, labels,
 * hover ghost, nearest-point highlight, grid/axes, camera framing and
 * on-demand PNG captures. Z-up like the Python tool (camera.up = +Z).
 *
 * Colours mirror curve_on_skull/view.py:
 *   skull #EBD9BF · points yellow · burr hole magenta (label #990099)
 *   curve blue · endpoints red · grid #d0d0d0
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { acceleratedRaycast, computeBoundsTree } from "three-mesh-bvh";
import { surfaceNormalAt } from "./geometry.js";

const SKULL_COLOR = 0xebd9bf;
const POINT_COLOR = 0xffff00;
const BURR_COLOR = 0xff00ff;
const BURR_LABEL_COLOR = "#990099";
const CURVE_COLOR = 0x2b6cff;
const END_COLOR = 0xe53935;
const GRID_COLOR = 0xd0d0d0;
const BACKGROUND = 0xf6f6f4;

const POINT_RADIUS_MM = 1.7;
const BURR_RADIUS_MM = 2.2;
const CURVE_RADIUS_MM = 0.85;

export class Viewer {
  constructor(container) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true, // needed for synchronous toDataURL captures
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BACKGROUND);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 10000);
    this.camera.up.set(0, 0, 1); // Z-up, matching the Python tool

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.zoomToCursor = true;
    this.controls.minDistance = 15; // guard against zoom singularities
    this.controls.maxDistance = 1500; // never get lost in space

    // Lights (physically-based units, r155+ defaults).
    const hemi = new THREE.HemisphereLight(0xffffff, 0xb0a898, 1.6);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(250, -320, 420);
    const fill = new THREE.DirectionalLight(0xffffff, 0.9);
    fill.position.set(-260, 180, 120);
    this.scene.add(hemi, key, fill);

    // Groups: skull, overlays, grid.
    this.skullGroup = new THREE.Group();
    this.pointsGroup = new THREE.Group();
    this.curveGroup = new THREE.Group();
    this.previewGroup = new THREE.Group();
    this.labelGroup = new THREE.Group();
    this.hoverGroup = new THREE.Group();
    this.gridGroup = new THREE.Group();
    this.scene.add(
      this.gridGroup,
      this.skullGroup,
      this.pointsGroup,
      this.curveGroup,
      this.previewGroup,
      this.labelGroup,
      this.hoverGroup
    );

    this.skullMesh = null;
    this.skullName = null;
    this.bounds = null; // THREE.Box3 of the skull

    // Shared marker resources.
    this._sphereGeo = new THREE.SphereGeometry(1, 20, 14);
    this._pointMat = new THREE.MeshStandardMaterial({ color: POINT_COLOR, roughness: 0.5 });
    this._burrMat = new THREE.MeshStandardMaterial({ color: BURR_COLOR, roughness: 0.5 });
    this._endMat = new THREE.MeshStandardMaterial({ color: END_COLOR, roughness: 0.5 });

    // Hover ghost + nearest-point highlight halo.
    this._ghost = new THREE.Mesh(
      this._sphereGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.55,
        depthTest: false,
      })
    );
    this._ghost.scale.setScalar(1.5);
    this._ghost.visible = false;
    this._ghost.renderOrder = 998;
    this.hoverGroup.add(this._ghost);

    this._halo = new THREE.Mesh(
      this._sphereGeo,
      new THREE.MeshBasicMaterial({
        color: 0x2b6cff,
        transparent: true,
        opacity: 0.6,
        depthTest: false,
      })
    );
    this._halo.scale.setScalar(4.2);
    this._halo.visible = false;
    this._halo.renderOrder = 997;
    this.hoverGroup.add(this._halo);

    this._resizeObserver = new ResizeObserver(() => this._resize());
    this._resizeObserver.observe(container);
    // Backup: some headless/embedded contexts miss RO notifications on
    // viewport emulation; a window listener keeps the canvas in sync.
    this._onWindowResize = () => this._resize();
    window.addEventListener("resize", this._onWindowResize);
    this._resize();
  }

  /** Start the render loop. */
  start() {
    const loop = () => {
      this._raf = requestAnimationFrame(loop);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  _resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    // Re-read the pixel ratio every resize: browser zoom or dragging the
    // window between displays with different scaling changes it live.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // updateStyle MUST stay on (default): setSize(w, h, false) leaves the
    // canvas layout size equal to its buffer size (w×dpr CSS px), which
    // overflows the container and paints over the sidebar/status bar on
    // any display with scaling > 100%.
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------- skull ----------

  /**
   * Replace the skull mesh. geometry: three.js BufferGeometry from STLLoader.
   * Returns { nFacets, name }.
   */
  loadSkull(geometry, name) {
    if (this.skullMesh) {
      this.skullGroup.remove(this.skullMesh);
      // Drop the BVH typed arrays with the old geometry before disposing.
      this.skullMesh.geometry.boundsTree = null;
      this.skullMesh.geometry.dispose();
      if (this.skullMesh.material) this.skullMesh.material.dispose();
    }
    const material = new THREE.MeshStandardMaterial({
      color: SKULL_COLOR,
      roughness: 0.85,
      metalness: 0.0,
      // Thin-shell STLs (e.g. 2.5 mm sagittal slices) show backfaces;
      // VTK draws them too, so culling them here would leave holes.
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = "skull";
    // BVH-accelerated picking: a brute-force raycast against 300k+
    // triangles costs ~6-18 ms per hover/drag/click sample; the bounds
    // tree cuts that to sub-millisecond. acceleratedRaycast falls back
    // safely to three's raycast for meshes without a tree, and the tree
    // builds once per load (masked by the loading overlay).
    mesh.raycast = acceleratedRaycast;
    const t0 = performance.now();
    geometry.boundsTree = computeBoundsTree.call(geometry);
    this.bvhBuildMs = performance.now() - t0;
    this.skullGroup.add(mesh);
    this.skullMesh = mesh;
    this.skullName = name;

    geometry.computeBoundingSphere();
    this.bounds = new THREE.Box3().setFromBufferAttribute(geometry.attributes.position);
    this._buildGrid();
    this.frameSkull();
    return { nFacets: geometry.attributes.position.count / 3, name };
  }

  _buildGrid() {
    while (this.gridGroup.children.length) {
      const c = this.gridGroup.children.pop();
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    }
    if (!this.bounds) return;
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    this.bounds.getSize(size);
    this.bounds.getCenter(center);
    const extent = Math.max(size.x, size.y) * 1.25;
    const divisions = 10;

    const grid = new THREE.GridHelper(extent, divisions, GRID_COLOR, GRID_COLOR);
    grid.rotation.x = Math.PI / 2; // GridHelper is XZ; put it on XY (Z-up scene)
    grid.position.set(center.x, center.y, this.bounds.min.z);
    grid.material.transparent = true;
    grid.material.opacity = 0.7;
    this.gridGroup.add(grid);

    const axes = new THREE.AxesHelper(Math.min(30, extent / 4));
    axes.position.set(this.bounds.min.x, this.bounds.min.y, this.bounds.min.z);
    this.gridGroup.add(axes);
  }

  setGridVisible(v) {
    this.gridGroup.visible = v;
  }

  // ---------- overlays ----------

  /** Rebuild point markers. points: [[x,y,z], ...]; first point = burr hole. */
  setPoints(points) {
    for (const child of [...this.pointsGroup.children]) {
      this.pointsGroup.remove(child);
    }
    points.forEach((p, i) => {
      const m = new THREE.Mesh(this._sphereGeo, i === 0 ? this._burrMat : this._pointMat);
      m.scale.setScalar(i === 0 ? BURR_RADIUS_MM : POINT_RADIUS_MM);
      m.position.set(p[0], p[1], p[2]);
      this.pointsGroup.add(m);
    });
    this._rebuildLabels(points);
  }

  _rebuildLabels(points) {
    for (const child of [...this.labelGroup.children]) {
      this.labelGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material.map) child.material.map.dispose();
      child.material.dispose();
    }
    if (points.length > 0) {
      const p0 = points[0];
      const burr = labelSprite("Burr hole", BURR_LABEL_COLOR, 9);
      burr.position.set(p0[0], p0[1], p0[2] + 6);
      this.labelGroup.add(burr);
      // Leader line so the floating label reads as anchored to the marker.
      this.labelGroup.add(
        leaderLine(
          [p0[0], p0[1], p0[2] + BURR_RADIUS_MM + 0.3],
          [burr.position.x, burr.position.y, burr.position.z],
          BURR_LABEL_COLOR
        )
      );
    }
  }

  /**
   * Build a surface-lifted tube mesh along the fit points. Shared by the
   * finished curve and the live preview. Returns { mesh, vecs }.
   */
  _buildTubeMesh(fit, mesh, radius, material) {
    // Lift the tube slightly off the surface along the local normal so it
    // does not dash/z-fight into the mesh (display only — the exported
    // curve data stays exactly on the surface). STL winding order is not
    // guaranteed to face outward, so flip any normal pointing away from
    // the camera: the display tube must sit on the visible side.
    // Lift the tube centreline just over a full radius off the surface so
    // the tube body clears the mesh (polygonOffset alone z-fights on the
    // thin shell); 1.1r keeps the visible curve on top of the cling wrap.
    const LIFT = radius * 1.1;
    const cam = this.camera.position;
    const vecs = fit.points.map((p) => {
      const v = new THREE.Vector3(p[0], p[1], p[2]);
      if (mesh) {
        const n = surfaceNormalAt([p[0], p[1], p[2]], mesh);
        const toCam =
          n[0] * (cam.x - p[0]) +
          n[1] * (cam.y - p[1]) +
          n[2] * (cam.z - p[2]);
        const s = toCam < 0 ? -1 : 1;
        v.x += n[0] * s * LIFT;
        v.y += n[1] * s * LIFT;
        v.z += n[2] * s * LIFT;
      }
      return v;
    });
    const curve = new THREE.CatmullRomCurve3(vecs, false, "catmullrom", 0.5);
    // 12 radial segments keep the tube round even at close zoom.
    const tube = new THREE.TubeGeometry(curve, Math.min(vecs.length, 600), radius, 12, false);
    return { mesh: new THREE.Mesh(tube, material), vecs };
  }

  /** Show/hide the fitted curve tube + end markers. fit: { points }. */
  setCurve(fit, visible, mesh) {
    for (const child of [...this.curveGroup.children]) {
      this.curveGroup.remove(child);
      // Skip shared resources (marker sphere/mat) — they outlive rebuilds.
      if (child.geometry && child.geometry !== this._sphereGeo)
        child.geometry.dispose();
      if (child.material && child.material !== this._endMat)
        child.material.dispose();
    }
    this.curveGroup.visible = !!visible && !!fit;
    if (!fit || !fit.points || fit.points.length < 2) return;

    const tubeMat = new THREE.MeshStandardMaterial({
      color: CURVE_COLOR,
      roughness: 0.35,
      metalness: 0.0,
      // Win the depth test against the noisy scanned shell instead of
      // z-fighting into dashes (display only — exported data untouched).
      polygonOffset: true,
      polygonOffsetFactor: -20,
      polygonOffsetUnits: -20,
    });
    const { mesh: tube, vecs } = this._buildTubeMesh(
      fit,
      mesh,
      CURVE_RADIUS_MM,
      tubeMat
    );
    this.curveGroup.add(tube);

    // End marker + "End" label at the last sample.
    const last = vecs[vecs.length - 1];
    const end = new THREE.Mesh(this._sphereGeo, this._endMat);
    end.scale.setScalar(1.6);
    end.position.copy(last);
    this.curveGroup.add(end);

    const endLabel = labelSprite("End", "#b71c1c", 8);
    endLabel.position.set(last.x, last.y, last.z + 6);
    this.curveGroup.add(endLabel);
    this.curveGroup.add(
      leaderLine(
        [last.x, last.y, last.z + 1.9],
        [endLabel.position.x, endLabel.position.y, endLabel.position.z],
        "#b71c1c"
      )
    );
  }

  /** Live preview tube while drawing: thin, translucent, no end markers. */
  setPreview(fit, mesh) {
    for (const child of [...this.previewGroup.children]) {
      this.previewGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
    if (!fit || !fit.points || fit.points.length < 2) return;
    const mat = new THREE.MeshStandardMaterial({
      color: CURVE_COLOR,
      roughness: 0.35,
      metalness: 0.0,
      transparent: true,
      opacity: 0.55,
      polygonOffset: true,
      polygonOffsetFactor: -20,
      polygonOffsetUnits: -20,
    });
    const { mesh: tube } = this._buildTubeMesh(
      fit,
      mesh,
      CURVE_RADIUS_MM * 0.55,
      mat
    );
    this.previewGroup.add(tube);
  }

  /** Hover ghost at surface point [x,y,z]; tint by snap reason: null white, "hole" amber, "near" cyan. */
  setHover(point, snap) {
    if (point) {
      this._ghost.position.set(point[0], point[1], point[2]);
      this._ghost.material.color.setHex(
        snap === "hole" ? 0xffb300 : snap === "near" ? 0x33ccff : 0xffffff
      );
      this._ghost.visible = true;
    } else {
      this._ghost.visible = false;
    }
  }

  /** Halo around point index i (or null to hide). */
  setHighlight(i, points) {
    if (i == null || i < 0 || !points || i >= points.length) {
      this._halo.visible = false;
      return;
    }
    const p = points[i];
    this._halo.position.set(p[0], p[1], p[2]);
    this._halo.visible = true;
  }

  // ---------- camera ----------

  frameSkull(animate = true) {
    if (!this.bounds) return;
    const sphere = this.bounds.getBoundingSphere(new THREE.Sphere());
    const fov = (this.camera.fov * Math.PI) / 180;
    const dist = (sphere.radius / Math.sin(fov / 2)) * 1.12;
    const dir = new THREE.Vector3(0.9, -1.2, 0.75).normalize();
    const toPos = sphere.center.clone().addScaledVector(dir, dist);
    const toTarget = sphere.center.clone();
    this.camera.near = Math.max(0.1, dist / 200);
    this.camera.far = dist * 12;
    this.camera.updateProjectionMatrix();
    if (this._frameAnim) {
      cancelAnimationFrame(this._frameAnim);
      this._frameAnim = null;
    }
    if (!animate) {
      this.camera.position.copy(toPos);
      this.controls.target.copy(toTarget);
      this.controls.update();
      return;
    }
    // Smooth ease-in-out tween (~550 ms); re-clicking cancels and retweens.
    const fromPos = this.camera.position.clone();
    const fromTarget = this.controls.target.clone();
    const t0 = performance.now();
    const DUR = 550;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / DUR);
      const e = k < 0.5 ? 2 * k * k : 1 - ((-2 * k + 2) ** 2) / 2;
      this.camera.position.lerpVectors(fromPos, toPos, e);
      this.controls.target.lerpVectors(fromTarget, toTarget, e);
      this.controls.update();
      this._frameAnim = k < 1 ? requestAnimationFrame(step) : null;
    };
    this._frameAnim = requestAnimationFrame(step);
  }

  // ---------- capture ----------

  /**
   * Render one frame for export. mode 'skull' shows everything; 'curveOnly'
   * hides skull + grid (matches the Python fig_curve_only framing).
   * Returns the canvas element (drawn synchronously by the caller).
   */
  captureCanvas(mode) {
    const skullVisible = this.skullGroup.visible;
    const gridVisible = this.gridGroup.visible;
    const hoverVisible = this.hoverGroup.visible;
    this.hoverGroup.visible = false;
    if (mode === "curveOnly") {
      this.skullGroup.visible = false;
      this.gridGroup.visible = false;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL("image/png");
    this.skullGroup.visible = skullVisible;
    this.gridGroup.visible = gridVisible;
    this.hoverGroup.visible = hoverVisible;
    return url;
  }

  /** Tear down: stop the render loop, free GPU resources, remove the canvas. */
  dispose() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._resizeObserver.disconnect();
    window.removeEventListener("resize", this._onWindowResize);
    this.controls.dispose();
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = o.material
        ? Array.isArray(o.material)
          ? o.material
          : [o.material]
        : [];
      for (const m of mats) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    });
    if (this._frameAnim) cancelAnimationFrame(this._frameAnim);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

// ---------- sprite labels ----------

/** Thin leader line anchoring a floating label sprite to its marker. */
function leaderLine(from, to, color) {
  const geo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(from[0], from[1], from[2]),
    new THREE.Vector3(to[0], to[1], to[2]),
  ]);
  const line = new THREE.Line(
    geo,
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.65,
      depthTest: false,
    })
  );
  line.renderOrder = 998;
  return line;
}

function labelSprite(text, color, worldHeight) {
  const canvas = document.createElement("canvas");
  const font = "600 44px system-ui, -apple-system, 'Segoe UI', sans-serif";
  let ctx = canvas.getContext("2d");
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 20;
  const h = 60;
  canvas.width = w;
  canvas.height = h;
  ctx = canvas.getContext("2d");
  ctx.font = font;
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(255,255,255,0.82)";
  ctx.fillRect(0, 8, w, h - 16);
  ctx.fillStyle = color;
  ctx.fillText(text, 10, h / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(worldHeight * (w / h), worldHeight, 1);
  sprite.renderOrder = 999;
  return sprite;
}