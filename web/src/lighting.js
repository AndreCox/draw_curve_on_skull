/**
 * Lighting modes: the procedural studio default plus three HDRI presets.
 *
 * An HDRI drives scene.environment (image-based lighting + reflections);
 * the background stays the seamless app-canvas colour (Surgical Suite —
 * the mode reads through the light on the bone, not through a skybox).
 * The shadow-casting key stays on in every mode so the skull's
 * self-shadowing keeps carving the form under any environment.
 *
 * r163+ pitfall: WebGLRenderer overwrites material.envMapIntensity with
 * scene.environmentIntensity every frame — per-mode env strength MUST be
 * set on the scene, never on the materials.
 */
import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

export const LIGHTING_MODES = [
  {
    id: "studio",
    label: "Studio",
    hint: "Procedural studio environment — the neutral clinical default",
    hdri: null,
    envIntensity: 1.0,
    hemi: 0.18,
    key: 2.4,
    fill: 0.42,
    rim: 1.0,
  },
  {
    id: "clinical",
    label: "Clinical",
    hint: "Bright studio HDRI — soft, even light for detailed work",
    hdri: "clinical.hdr",
    // Tuned brighter/flatter than studio on purpose (vision QA: studio and
    // clinical read too alike otherwise) — the HDRI ambient dominates and
    // the key only rims the form: an even "exam-light" character.
    envIntensity: 1.25,
    hemi: 0.12,
    key: 1.2,
    fill: 0.35,
    rim: 0.4,
  },
  {
    id: "daylight",
    label: "Daylight",
    hint: "Outdoor daylight HDRI — natural sun-and-sky shaping",
    hdri: "daylight.hdr",
    // envIntensity above ~1.1 amplifies the HDRI sun disc's specular
    // speckle on the rough bone (vision-reviewed: "noisier specimen");
    // the key light carries the shaping instead.
    envIntensity: 1.1,
    hemi: 0.1,
    key: 1.6,
    fill: 0.32,
    rim: 0.7,
  },
  {
    id: "dusk",
    label: "Dusk",
    hint: "Dramatic dusk HDRI — warm low sun, strong contrast",
    hdri: "dusk.hdr",
    envIntensity: 0.6,
    hemi: 0.05,
    key: 2.4,
    fill: 0.22,
    rim: 1.2,
  },
];

/** Resolve a mode id; unknown ids fall back to the studio default. */
export function getLightingMode(id) {
  return LIGHTING_MODES.find((m) => m.id === id) || LIGHTING_MODES[0];
}

/**
 * HDRI environment cache: url -> Promise<PMREM texture>. Loaded lazily on
 * first use and kept for the session (switching back is instant). A failed
 * load drops its cache entry so the next attempt retries instead of
 * re-serving the rejection.
 */
const _envCache = new Map();
export function loadHdriEnv(renderer, file) {
  const url = `hdri/${file}`;
  if (!_envCache.has(url)) {
    const p = new Promise((resolve, reject) => {
      new HDRLoader().load(
        url,
        (tex) => {
          const pmrem = new THREE.PMREMGenerator(renderer);
          const env = pmrem.fromEquirectangular(tex).texture;
          tex.dispose();
          pmrem.dispose();
          resolve(env);
        },
        undefined,
        reject
      );
    });
    p.catch(() => _envCache.delete(url));
    _envCache.set(url, p);
  }
  return _envCache.get(url);
}

/**
 * Synchronous half of a mode switch: light-rig intensities + env strength.
 * `scene` needs only `environmentIntensity`; `lights` is the viewer's rig
 * { hemi, key, fill, rim }.
 */
export function applyLightRig(scene, lights, mode) {
  scene.environmentIntensity = mode.envIntensity;
  lights.hemi.intensity = mode.hemi;
  lights.key.intensity = mode.key;
  lights.fill.intensity = mode.fill;
  lights.rim.intensity = mode.rim;
}