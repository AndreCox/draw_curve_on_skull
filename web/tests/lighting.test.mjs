/**
 * Lighting-mode tests: preset structure, rig application, asset integrity.
 * (HDRI texture loading needs WebGL/DOM — that path is covered by browser
 * QA, not here.)
 *
 * Usage: node --test tests/lighting.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  LIGHTING_MODES,
  getLightingMode,
  applyLightRig,
} from "../src/lighting.js";

const HDRI_DIR = new URL("../public/hdri/", import.meta.url).pathname;

test("presets: four modes, unique ids, studio first and procedural", () => {
  assert.equal(LIGHTING_MODES.length, 4);
  const ids = LIGHTING_MODES.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length, "ids must be unique");
  assert.equal(LIGHTING_MODES[0].id, "studio");
  assert.equal(LIGHTING_MODES[0].hdri, null, "studio must stay procedural");
});

test("presets: every mode has finite non-negative rig values", () => {
  for (const m of LIGHTING_MODES) {
    for (const k of ["envIntensity", "hemi", "key", "fill", "rim"]) {
      assert.ok(
        Number.isFinite(m[k]) && m[k] >= 0,
        `${m.id}.${k} must be finite and >= 0`
      );
    }
    assert.ok(m.label && m.hint, `${m.id} needs label + hint`);
  }
});

test("presets: HDRI assets exist and are Radiance files", () => {
  for (const m of LIGHTING_MODES) {
    if (!m.hdri) continue;
    const p = HDRI_DIR + m.hdri;
    assert.ok(fs.existsSync(p), `missing asset ${m.hdri}`);
    const head = fs.readFileSync(p).subarray(0, 10).toString("latin1");
    assert.ok(
      head.startsWith("#?RADIANCE"),
      `${m.hdri} is not a Radiance HDR file`
    );
  }
});

test("getLightingMode: unknown ids fall back to studio", () => {
  assert.equal(getLightingMode("nope").id, "studio");
  assert.equal(getLightingMode(undefined).id, "studio");
  assert.equal(getLightingMode("dusk").id, "dusk");
});

test("applyLightRig: sets scene env intensity + all light intensities", () => {
  // r163+ pitfall: env strength lives on the SCENE (environmentIntensity),
  // materials' envMapIntensity is overwritten by the renderer every frame.
  const scene = { environmentIntensity: 1 };
  const lights = {
    hemi: { intensity: -1 },
    key: { intensity: -1 },
    fill: { intensity: -1 },
    rim: { intensity: -1 },
  };
  for (const m of LIGHTING_MODES) {
    applyLightRig(scene, lights, m);
    assert.equal(scene.environmentIntensity, m.envIntensity, m.id);
    assert.equal(lights.hemi.intensity, m.hemi, m.id);
    assert.equal(lights.key.intensity, m.key, m.id);
    assert.equal(lights.fill.intensity, m.fill, m.id);
    assert.equal(lights.rim.intensity, m.rim, m.id);
  }
});