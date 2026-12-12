/**
 * Off-main-thread STL parsing: keeps the UI (spinner, toolbar, camera)
 * responsive even on large patient scans. Receives an ArrayBuffer,
 * posts back position/normal arrays (transferred, zero-copy).
 *
 * The header is validated first (stlvalidate.js) so corrupt/truncated
 * files produce actionable errors — or a salvage parse with a warning —
 * instead of opaque engine RangeErrors from STLLoader.
 */
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { planStlParse } from "./stlvalidate.js";

self.onmessage = (e) => {
  try {
    const buffer = e.data;
    const plan = planStlParse(buffer);
    if (plan.error) throw new Error(plan.error);

    let data = buffer;
    let warning = null;
    if (plan.kind === "salvage") {
      // Cut the buffer to the complete triangles it holds and rewrite the
      // header count so STLLoader parses exactly those.
      const end = 84 + plan.usable * 50;
      data = buffer.slice(0, end);
      new DataView(data).setUint32(80, plan.usable, true);
      warning =
        `The file looks truncated or corrupt — loaded ${plan.usable.toLocaleString("en-US")} ` +
        `of the ${plan.declared.toLocaleString("en-US")} triangles declared in the header.`;
    }

    const geometry = new STLLoader().parse(data);
    const posAttr = geometry.attributes.position;
    const norAttr = geometry.attributes.normal;
    // Corrupt files can parse "successfully" with NaN/Inf coordinates —
    // reject them here so NaN never reaches the camera, kd-tree or GPU
    // (a NaN bounding sphere blanks the whole viewport).
    const posArr = posAttr.array;
    for (let i = 0; i < posArr.length; i++) {
      if (!Number.isFinite(posArr[i])) {
        throw new Error(
          "The STL contains invalid vertex coordinates (NaN/Inf) — the file is corrupted."
        );
      }
    }
    const positions = posArr;
    const normals = norAttr ? norAttr.array : null;
    const transfer = [positions.buffer];
    if (normals) transfer.push(normals.buffer);
    self.postMessage({ positions, normals, count: posAttr.count, warning }, transfer);
  } catch (err) {
    self.postMessage({ error: err && err.message ? err.message : String(err) });
  }
};