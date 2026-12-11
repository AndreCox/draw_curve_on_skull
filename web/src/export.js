/**
 * Result export: mirrors curve_on_skull/export.py from the browser.
 *  - CSV in %.15g format with the same headers
 *  - curve.mat via matwrite.js (same keys and shapes as savemat)
 *  - camera.json with position / focal_point / view_up
 *  - PNG canvas captures
 *  - one store-mode ZIP per save: curve_<YYYYmmdd_HHMMSS>.zip
 */

import { matWrite5 } from "./matwrite.js";

/** Format a number like C printf("%.15g"). */
export function g15(v) {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return "0";
  const abs = Math.abs(v);
  if (abs >= 1e-5 && abs < 1e15) {
    let s = v.toPrecision(15);
    if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
    return s;
  }
  let s = v.toExponential(14);
  s = s.replace(/e([+-])(\d)$/, "e$10$2");
  s = s.replace(/(\.\d*?)0+e/, "$1e").replace(/\.e/, "e");
  return s;
}

export function curveCsv(fit) {
  const rows = ["s_mm,X_mm,Y_mm,Z_mm"];
  for (let i = 0; i < fit.points.length; i++) {
    const p = fit.points[i];
    rows.push([g15(fit.sMm[i]), g15(p[0]), g15(p[1]), g15(p[2])].join(","));
  }
  return rows.join("\n") + "\n";
}

export function pointsCsv(points) {
  return points.map((p) => p.map(g15).join(",")).join("\n") + "\n";
}

export function cameraJson(camera, controls) {
  const r3 = (v) => [Number(v.x), Number(v.y), Number(v.z)];
  return (
    JSON.stringify(
      {
        position: r3(camera.position),
        focal_point: r3(controls.target),
        view_up: r3(camera.up),
      },
      null,
      2
    ) + "\n"
  );
}

/** curve_YYYYmmdd_HHMMSS, appending _1, _2, ... for names used this session. */
export function resultsName(used) {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, "0");
  const stamp =
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_` +
    `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  let name = `curve_${stamp}`;
  let counter = 1;
  while (used.has(name)) name = `curve_${stamp}_${counter++}`;
  used.add(name);
  return name;
}

// ---------- CRC32 + store-mode ZIP ----------

let CRC_TABLE = null;
function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[i] = c >>> 0;
  }
  return CRC_TABLE;
}

export function crc32(bytes) {
  const table = crcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const time =
    (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day =
    ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/**
 * files: [{ name: string, data: Uint8Array }] -> ZIP Uint8Array (stored,
 * no compression; the payloads are small and MATLAB/MATLAB-compatible
 * tooling reads store-mode zips natively).
 */
export function zipStore(files) {
  const enc = new TextEncoder();
  const { time, day } = dosDateTime(new Date());
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new Uint8Array(30 + nameBytes.length + f.data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0, true); // flags
    lv.setUint16(8, 0, true); // method: store
    lv.setUint16(10, time, true);
    lv.setUint16(12, day, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, f.data.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    local.set(f.data, 30 + nameBytes.length);
    locals.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, day, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centrals.push(central);

    offset += local.length;
  }

  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const l of locals) { out.set(l, o); o += l.length; }
  for (const c of centrals) { out.set(c, o); o += c.length; }
  out.set(eocd, o);
  return out;
}

// ---------- PNG capture + download ----------

/** Render-on-demand capture of the WebGL canvas as PNG bytes. */
export function capturePng(renderer, scene, camera) {
  renderer.render(scene, camera); // fresh frame, then read synchronously
  const url = renderer.domElement.toDataURL("image/png");
  const b64 = url.split(",")[1];
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function downloadBytes(name, bytes, mime = "application/octet-stream") {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Build the full save bundle: CSVs, MAT, camera.json and both PNGs,
 * zipped into one download. Returns { bytes, zipName }.
 */
export function buildResultZip({
  points,
  fit,
  camera,
  controls,
  stlName,
  pngSkull,
  pngCurveOnly,
  usedNames,
}) {
  const zipName = resultsName(usedNames);
  const enc = new TextEncoder();
  const sMm = fit.sMm;
  const curveFlat = new Float64Array(fit.points.length * 3);
  fit.points.forEach((p, i) => {
    curveFlat[i * 3] = p[0];
    curveFlat[i * 3 + 1] = p[1];
    curveFlat[i * 3 + 2] = p[2];
  });
  const clickFlat = new Float64Array(points.length * 3);
  points.forEach((p, i) => {
    clickFlat[i * 3] = p[0];
    clickFlat[i * 3 + 1] = p[1];
    clickFlat[i * 3 + 2] = p[2];
  });

  const mat = matWrite5([
    { kind: "double", name: "clicked_points", data: clickFlat, dims: [points.length, 3] },
    { kind: "double", name: "burr_hole", data: clickFlat.subarray(0, 3), dims: [1, 3] },
    { kind: "double", name: "curve_3d", data: curveFlat, dims: [fit.points.length, 3] },
    { kind: "double", name: "s_mm", data: sMm, dims: [sMm.length, 1] },
    { kind: "double", name: "length_mm", data: new Float64Array([fit.lengthMm]), dims: [1, 1] },
    { kind: "char", name: "stl_file", value: String(stlName) },
  ]);

  const files = [
    { name: `${zipName}/curve_3d.csv`, data: enc.encode(curveCsv(fit)) },
    { name: `${zipName}/clicked_points.csv`, data: enc.encode(pointsCsv(points)) },
    { name: `${zipName}/curve.mat`, data: mat },
    { name: `${zipName}/camera.json`, data: enc.encode(cameraJson(camera, controls)) },
    { name: `${zipName}/fig_curve_on_skull.png`, data: pngSkull },
    { name: `${zipName}/fig_curve_only.png`, data: pngCurveOnly },
  ];
  return { bytes: zipStore(files), zipName };
}