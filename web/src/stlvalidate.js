/**
 * STL header validation + truncation-salvage planning. Pure logic — no
 * three.js, no DOM — so it is unit-testable in node.
 *
 * Why this exists: STLLoader trusts the triangle count stored at bytes
 * 80..84 of a binary STL. A truncated, corrupted or non-STL file makes
 * that count garbage, and the loader then dies with an opaque engine
 * error ("Invalid typed array length: 38654705655", "Offset is outside
 * the bounds of the DataView") or tries a gigantic allocation. This
 * module inspects the header first and turns those into actionable
 * outcomes: a clean parse, an ASCII route, a salvage (partial) parse
 * with a warning, or a human error message.
 */

const SOLID = [0x73, 0x6f, 0x6c, 0x69, 0x64]; // 's','o','l','i','d'
const FACE_BYTES = 50; // 12 floats + 2 attribute bytes per triangle
const HEADER_BYTES = 84; // 80 header + 4 triangle count
/** No real scan declares more triangles than this; above it the header is garbage. */
const MAX_PLAUSIBLE_FACES = 50_000_000;

function matchSolidAt(view, off) {
  if (off + SOLID.length > view.byteLength) return false;
  for (let i = 0; i < SOLID.length; i++) {
    if (view.getUint8(off + i) !== SOLID[i]) return false;
  }
  return true;
}

/** STLLoader tolerates up to 5 bytes of BOM/whitespace before 'solid'. */
function looksAscii(view) {
  for (let off = 0; off <= 4; off++) {
    if (matchSolidAt(view, off)) return true;
  }
  return false;
}

/**
 * @param {ArrayBuffer} buffer the raw STL file
 * @returns {{kind:"binary",faces:number} | {kind:"ascii"}
 *        | {kind:"salvage",declared:number,usable:number} | {error:string}}
 */
export function planStlParse(buffer) {
  const byteLength = buffer.byteLength;
  if (byteLength === 0) {
    return { error: "The file is empty (0 bytes)." };
  }
  const view = new DataView(buffer);

  // Too small for a binary header: only an ASCII file could be valid.
  if (byteLength < HEADER_BYTES) {
    if (looksAscii(view)) return { kind: "ascii" };
    return {
      error: `File is too small to be an STL (${byteLength} bytes) — it is not an STL file.`,
    };
  }

  const declared = view.getUint32(80, true);
  const usable = Math.floor((byteLength - HEADER_BYTES) / FACE_BYTES);

  if (declared === 0) {
    return { error: "The STL header declares 0 triangles — the file is empty or corrupted." };
  }
  if (declared === usable) return { kind: "binary", faces: declared };
  if (declared < usable) {
    // Exact faces plus trailing extra data: parsers read only `declared`.
    return { kind: "binary", faces: declared };
  }

  // Size does not match the declared count. ASCII?
  if (looksAscii(view)) return { kind: "ascii" };

  if (declared > MAX_PLAUSIBLE_FACES) {
    return {
      error: `The STL header declares ${declared.toLocaleString("en-US")} triangles, which no real scan contains — the file is corrupted or is not an STL.`,
    };
  }

  if (usable >= 1) {
    return { kind: "salvage", declared, usable };
  }

  return {
    error: `Not a valid STL: the header declares ${declared.toLocaleString("en-US")} triangles but the file only holds ${usable} complete ones — it looks truncated or corrupted.`,
  };
}