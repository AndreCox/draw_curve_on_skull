/**
 * Off-main-thread STL parsing: keeps the UI (spinner, toolbar, camera)
 * responsive even on large patient scans. Receives an ArrayBuffer,
 * posts back position/normal arrays (transferred, zero-copy).
 */
import { STLLoader } from "three/addons/loaders/STLLoader.js";

self.onmessage = (e) => {
  try {
    const geometry = new STLLoader().parse(e.data);
    const posAttr = geometry.attributes.position;
    const norAttr = geometry.attributes.normal;
    const positions = posAttr.array;
    const normals = norAttr ? norAttr.array : null;
    const transfer = [positions.buffer];
    if (normals) transfer.push(normals.buffer);
    self.postMessage({ positions, normals, count: posAttr.count }, transfer);
  } catch (err) {
    self.postMessage({ error: err && err.message ? err.message : String(err) });
  }
};