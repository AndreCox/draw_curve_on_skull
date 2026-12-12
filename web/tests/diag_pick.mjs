/**
 * Diagnostic: click-through-to-far-side picking on the real skull.
 *
 * OLD logic (committed 3cd1a24): chooseSurfaceHit → front-facing first hit
 * accepted verbatim; backwards (hole) entry projected to the nearest
 * centroid; misses fall back to nearestSurfaceOnRay.
 * NEW logic (clip-through guard): verbatim acceptance additionally requires
 * the hit to lie on the camera-facing hemisphere; everything else snaps to
 * the nearest camera-facing near-side point along the ray
 * (nearestNearSideOnRay) or the click is rejected.
 *
 * Casts the same 41×41 NDC grid as the original baseline run and runs BOTH
 * pipelines per ray, cross-tabulating old outcome → new outcome.
 *
 * Usage: node web/tests/diag_pick.mjs [camX camY camZ tgtX tgtY tgtZ]
 */
import fs from "node:fs";
import * as THREE from "three";
import { acceleratedRaycast, computeBoundsTree } from "three-mesh-bvh";
import { meshFromStlGeometry, projectPointToMesh, facetNormalAt } from "../src/geometry.js";
import { chooseSurfaceHit } from "../src/pickfilter.js";
import {
  nearestSurfaceOnRay,
  nearestNearSideOnRay,
  NEAR_SIDE_SNAP_MM,
} from "../src/nearmiss.js";

const STL = new URL("../public/data/skull.stl", import.meta.url).pathname;
const buf = fs.readFileSync(STL);
const nTri = buf.readUInt32LE(80);
const expect = 84 + nTri * 50;
if (buf.length < expect) {
  console.error(`STL too small: ${buf.length} < ${expect} (maybe ascii?)`);
  process.exit(1);
}
const positions = new Float32Array(nTri * 9);
let off = 84;
for (let t = 0; t < nTri; t++) {
  off += 12; // facet normal (unused; winding normals via facetNormalAt)
  for (let v = 0; v < 3; v++) {
    positions[t * 9 + v * 3] = buf.readFloatLE(off);
    positions[t * 9 + v * 3 + 1] = buf.readFloatLE(off + 4);
    positions[t * 9 + v * 3 + 2] = buf.readFloatLE(off + 8);
    off += 12;
  }
  off += 2;
}
// (analysis mesh is built AFTER the BVH below, in the raycaster's index order)

// Vertex centroid + bounds.
let cx = 0, cy = 0, cz = 0;
const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < positions.length; i += 3) {
  cx += positions[i]; cy += positions[i + 1]; cz += positions[i + 2];
  for (let a = 0; a < 3; a++) {
    if (positions[i + a] < bmin[a]) bmin[a] = positions[i + a];
    if (positions[i + a] > bmax[a]) bmax[a] = positions[i + a];
  }
}
const nv = positions.length / 3;
cx /= nv; cy /= nv; cz /= nv;
const C = [cx, cy, cz];
const bounds = { min: bmin, max: bmax };
console.log(`mesh: ${nTri} facets, centroid [${C.map((v) => v.toFixed(1))}], bounds [${bmin.map((v) => v.toFixed(0))}]..[${bmax.map((v) => v.toFixed(0))}]`);

// three.js mesh for BVH raycast.
const geo = new THREE.BufferGeometry();
geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
const skull = new THREE.Mesh(geo);
skull.raycast = acceleratedRaycast;
geo.boundsTree = computeBoundsTree.call(geo);
// three-mesh-bvh (setIndex defaults to true) attaches a permutation index to the
// geometry, so raycast faceIndex is an INDEX-BUFFER position. The app builds its
// analysis mesh AFTER the BVH (App.jsx: viewer.loadSkull → meshFromStlGeometry),
// which flattens facets in that same index order — mirror it here so that
// facetNormalAt(mesh, faceIndex) reads the hit triangle's normal.
const mesh = meshFromStlGeometry(geo);

const camPos = process.argv[2] ? [+process.argv[2], +process.argv[3], +process.argv[4]] : [90, 95, 175];
const tgt = process.argv[5] ? [+process.argv[5], +process.argv[6], +process.argv[7]] : [0, 42, 32];
const camera = new THREE.PerspectiveCamera(35, 1, 1, 2000);
camera.position.set(...camPos);
camera.lookAt(...tgt);
camera.updateMatrixWorld();
console.log(`camera ${camPos} -> target ${tgt}`);

// "toward camera" direction from centroid (near hemisphere = dot > 0).
const toCam = [camPos[0] - cx, camPos[1] - cy, camPos[2] - cz];
const tl = Math.hypot(...toCam);
const nearDir = toCam.map((v) => v / tl);
function hemisphere(P) {
  return (P[0] - cx) * nearDir[0] + (P[1] - cy) * nearDir[1] + (P[2] - cz) * nearDir[2];
}

const raycaster = new THREE.Raycaster();
raycaster.camera = camera;

function setRay(ndcX, ndcY) {
  raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
  const o = raycaster.ray.origin, d = raycaster.ray.direction;
  return {
    ray: { origin: [o.x, o.y, o.z], direction: [d.x, d.y, d.z] },
    dir: d,
    hits: raycaster.intersectObject(skull, false),
  };
}

function mappedNormals(hits) {
  return hits.map((h) => {
    const n = facetNormalAt(mesh, h.faceIndex);
    return { point: h.point, normal: { x: n[0], y: n[1], z: n[2] } };
  });
}

/** OLD pipeline (3cd1a24): verbatim front-face, centroid hole-snap. */
function oldPick(ndcX, ndcY) {
  const { ray, dir, hits } = setRay(ndcX, ndcY);
  if (hits.length === 0) {
    const near = nearestSurfaceOnRay(ray, mesh, bounds);
    return near ? { point: near.point, kind: "near-miss" } : { point: null, kind: "miss" };
  }
  const chosen = chooseSurfaceHit(mappedNormals(hits), dir);
  if (!chosen) return { point: null, kind: "miss" };
  const entry = [chosen.point.x, chosen.point.y, chosen.point.z];
  if (chosen.frontFace) return { point: entry, kind: "verbatim" };
  return { point: projectPointToMesh(entry, mesh), kind: "hole" };
}

/** NEW pipeline: hemisphere-gated verbatim + nearestNearSideOnRay snap. */
function newPick(ndcX, ndcY) {
  const { ray, dir, hits } = setRay(ndcX, ndcY);
  if (hits.length === 0) {
    const near = nearestSurfaceOnRay(ray, mesh, bounds);
    return near ? { point: near.point, kind: "near-miss" } : { point: null, kind: "miss" };
  }
  const chosen = chooseSurfaceHit(mappedNormals(hits), dir);
  if (!chosen) return { point: null, kind: "miss" };
  const entry = [chosen.point.x, chosen.point.y, chosen.point.z];
  if (chosen.frontFace && hemisphere(entry) > 0)
    return { point: entry, kind: "verbatim" };
  const snapped = nearestNearSideOnRay(ray, mesh, bounds, camPos, C, NEAR_SIDE_SNAP_MM);
  if (!snapped) return { point: null, kind: "reject" };
  return {
    point: snapped.point,
    kind: chosen.frontFace ? "snap-far" : "snap-hole",
    dist: snapped.dist,
  };
}

// Ray grid over the skull's screen projection (same grid as baseline run).
const N = 41;
const old = { hit: 0, miss: 0, near: 0, far: 0, farVerbatim: 0, farHole: 0, farNearMiss: 0 };
const newKinds = { verbatim: 0, "snap-hole": 0, "snap-far": 0, "near-miss": 0, reject: 0, miss: 0 };
const farToNew = {};
const nearToNew = {};
const snapDists = [];
const samples = [];
let newFarLandings = 0, newFarNearMiss = 0;
const bump = (obj, k) => { obj[k] = (obj[k] || 0) + 1; };

for (let i = 0; i < N; i++) {
  for (let j = 0; j < N; j++) {
    const nx = -0.75 + (1.5 * i) / (N - 1);
    const ny = -0.75 + (1.5 * j) / (N - 1);
    const o = oldPick(nx, ny);
    const n = newPick(nx, ny);

    // OLD classification.
    let oldFar = false;
    if (!o.point) old.miss++;
    else {
      old.hit++;
      oldFar = hemisphere(o.point) < 0;
      if (oldFar) {
        old.far++;
        if (o.kind === "verbatim") old.farVerbatim++;
        else if (o.kind === "hole") old.farHole++;
        else old.farNearMiss++;
      } else old.near++;
    }

    // NEW classification.
    bump(newKinds, n.kind);
    if (n.point) {
      if (hemisphere(n.point) < 0) {
        newFarLandings++;
        if (n.kind === "near-miss") newFarNearMiss++;
      }
      if (n.kind === "snap-hole" || n.kind === "snap-far") snapDists.push(n.dist);
    }

    // Transitions.
    if (!o.point) bump(farToNew, "oldMiss→" + n.kind); // sanity: should be miss→miss
    else if (oldFar) {
      const key = !n.point ? n.kind : hemisphere(n.point) < 0 ? "STILL-FAR" : n.kind;
      bump(farToNew, key);
      if ((key === "STILL-FAR" || key === "reject") && samples.length < 12)
        samples.push({ tag: key, ndc: [+nx.toFixed(2), +ny.toFixed(2)], old: o.point.map((v) => +v.toFixed(1)), oldKind: o.kind, nw: n.point ? n.point.map((v) => +v.toFixed(1)) : null, newKind: n.kind });
    } else {
      bump(nearToNew, n.point ? n.kind : n.kind);
      if (!n.point && samples.length < 12)
        samples.push({ tag: "oldNear→reject", ndc: [+nx.toFixed(2), +ny.toFixed(2)], old: o.point.map((v) => +v.toFixed(1)), oldKind: o.kind, newKind: n.kind });
    }
  }
}

const pct = (a, b) => `${((100 * a) / Math.max(b, 1)).toFixed(1)}%`;
console.log(`\n=== OLD logic (baseline 3cd1a24) ===`);
console.log(` rays hit: ${old.hit}, miss: ${old.miss}`);
console.log(` near picks: ${old.near}`);
console.log(` FAR picks: ${old.far} (${pct(old.far, old.hit)})  [verbatim ${old.farVerbatim}, hole-snap ${old.farHole}, near-miss ${old.farNearMiss}]`);
console.log(`\n=== NEW logic (clip-through guard) ===`);
console.log(` verbatim ${newKinds.verbatim} | snap-hole ${newKinds["snap-hole"]} | snap-far ${newKinds["snap-far"]} | near-miss ${newKinds["near-miss"]} | reject ${newKinds.reject} | miss ${newKinds.miss}`);
console.log(` NEW far-side landings: ${newFarLandings} (via unchanged near-miss path: ${newFarNearMiss})`);
if (snapDists.length) {
  snapDists.sort((a, b) => a - b);
  const mean = snapDists.reduce((s, v) => s + v, 0) / snapDists.length;
  console.log(` snap distances (n=${snapDists.length}): mean ${mean.toFixed(2)} mm, p95 ${snapDists[Math.floor(0.95 * (snapDists.length - 1))].toFixed(2)}, max ${snapDists[snapDists.length - 1].toFixed(2)}`);
}
console.log(`\n=== TRANSITIONS ===`);
console.log(` old-FAR (${old.far}) → ${JSON.stringify(farToNew)}`);
console.log(` old-NEAR (${old.near}) → ${JSON.stringify(nearToNew)}`);
console.log(`\n samples (STILL-FAR / rejects):`);
for (const s of samples) console.log("  ", JSON.stringify(s));