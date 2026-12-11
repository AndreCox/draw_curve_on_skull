/**
 * Save flow: build the same result bundle the Python tool writes (CSVs,
 * MATLAB .mat, camera.json, PNG captures) and download it as one ZIP.
 * PNGs are composited synchronously from the WebGL canvas (which has
 * preserveDrawingBuffer enabled), so the whole save stays synchronous.
 */

import { buildResultZip, downloadBytes } from "../export.js";

export function saveBundle({ session, viewer, stlName, usedNames }) {
  if (!session.mesh) {
    throw new Error(session.takeMessage() || "Load a skull STL first.");
  }
  const fit = session.fit ?? session.fitForSave();
  if (!fit) {
    throw new Error(
      session.takeMessage() || "Need at least 2 distinct points to save."
    );
  }

  // Titled captures, matching the Python figure titles.
  const title = `L = ${fit.lengthMm.toFixed(1)} mm`;
  const wasVisible = session.curveVisible;
  viewer.setCurve(fit, true, session.mesh);
  const pngSkull = titledPng(viewer, "skull", `Curve on skull (${title})`);
  const pngCurveOnly = titledPng(viewer, "curveOnly", `Extracted curve (${title})`);
  if (!wasVisible) viewer.setCurve(fit, false, session.mesh);

  const { bytes, zipName } = buildResultZip({
    points: session.points,
    fit,
    camera: viewer.camera,
    controls: viewer.controls,
    stlName: stlName || "skull.stl",
    pngSkull,
    pngCurveOnly,
    usedNames,
  });
  downloadBytes(`${zipName}.zip`, bytes, "application/zip");
  return zipName;
}

/** Render one frame (optionally skull-hidden), add the title bar, return PNG bytes. */
function titledPng(viewer, mode, title) {
  // captureCanvas renders a fresh frame; the canvas keeps it because the
  // renderer was created with preserveDrawingBuffer.
  viewer.captureCanvas(mode);
  const src = viewer.renderer.domElement;
  const out = document.createElement("canvas");
  out.width = src.width;
  out.height = src.height + 44;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, 0, 0);
  ctx.fillStyle = "#111111";
  ctx.font = "600 20px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText(title, 14, src.height + 22);
  return dataUrlToBytes(out.toDataURL("image/png"));
}

function dataUrlToBytes(url) {
  const bin = atob(url.split(",")[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}