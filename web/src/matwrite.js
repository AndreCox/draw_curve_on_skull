/**
 * Minimal MATLAB v5 (uncompressed, little-endian) MAT-file writer.
 *
 * Supports exactly what curve_on_skull/export.py's savemat call needs:
 * dense double matrices and character (string) arrays. Verified by
 * scripts/crosscheck_export.py reading the output back with scipy.io.loadmat.
 *
 * Layout per variable (miMATRIX = 14):
 *   Array Flags (type 6): uint32 flags (class in bits 0-2), uint32 nzmax=0
 *   Dimensions  (type 5): int32 dims[ndims] — NO ndims prefix; the element
 *                         length itself is the byte count (4 * ndims)
 *   Array Name  (type 1, miINT8): raw name bytes, no length prefix
 *   Real part   (type 9 double / type 4 uint16 chars): raw data
 * Every sub-element's data is zero-padded to a multiple of 8 bytes.
 * (Layout verified byte-for-byte against scipy's savemat output.)
 */

class Writer {
  constructor() {
    this.parts = [];
    this.length = 0;
  }
  push(u8) {
    this.parts.push(u8);
    this.length += u8.length;
    return this;
  }
  u8(v) {
    const b = new Uint8Array(1);
    b[0] = v & 0xff;
    return this.push(b);
  }
  u16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, true);
    return this.push(b);
  }
  u32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    return this.push(b);
  }
  bytes(u8) {
    return this.push(u8);
  }
  text(s) {
    return this.push(new TextEncoder().encode(s));
  }
  zeros(n) {
    return this.push(new Uint8Array(n));
  }
  padTo8() {
    const rem = this.length & 7;
    if (rem) this.zeros(8 - rem);
    return this;
  }
  result() {
    const out = new Uint8Array(this.length);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
}

const MI_INT8 = 1, MI_UINT16 = 4, MI_INT32 = 5, MI_UINT32 = 6,
  MI_DOUBLE = 9, MI_MATRIX = 14;
const MX_DOUBLE_CLASS = 6, MX_CHAR_CLASS = 4;

function utf8Padded(s, width) {
  const raw = new TextEncoder().encode(s);
  const out = new Uint8Array(width).fill(0x20); // MATLAB pads header text with spaces
  out.set(raw.subarray(0, width), 0);
  return out;
}

function flagsData(cls) {
  const b = new Uint8Array(8);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, cls, true); // class in bits 0-2, local (no global bit)
  dv.setUint32(4, 0, true); // nzmax (dense)
  return b;
}

function writeDoubleMatrix(w, name, data, dims) {
  // Assemble the matrix contents first to know its length.
  const inner = new Writer();
  writeSubElementRaw(inner, MI_UINT32, flagsData(MX_DOUBLE_CLASS));
  writeSubElementRaw(inner, MI_INT32, dimsData(dims));
  writeSubElementRaw(inner, MI_INT8, nameData(name));
  writeSubElementRaw(inner, MI_DOUBLE, dataBytes(data, dims));

  const body = inner.result();
  w.u32(MI_MATRIX);
  w.u32(body.length);
  w.push(body);
}

function writeCharMatrix(w, name, value) {
  const codeUnits = [];
  for (let i = 0; i < value.length; i++) {
    let cp = value.codePointAt(i);
    if (cp > 0xffff) i++; // surrogate pair counts as two uint16 units
    codeUnits.push(cp);
  }
  const data = new Uint8Array(codeUnits.length * 2);
  const dv = new DataView(data.buffer);
  codeUnits.forEach((u, i) => dv.setUint16(i * 2, u, true));

  const inner = new Writer();
  writeSubElementRaw(inner, MI_UINT32, flagsData(MX_CHAR_CLASS));
  writeSubElementRaw(inner, MI_INT32, dimsData([1, codeUnits.length]));
  writeSubElementRaw(inner, MI_INT8, nameData(name));
  writeSubElementRaw(inner, MI_UINT16, data);

  const body = inner.result();
  w.u32(MI_MATRIX);
  w.u32(body.length);
  w.push(body);
}

// Sub-element writer without the outer padding bookkeeping of writeSubElement
// (padding handled per sub-element below).
function writeSubElementRaw(w, type, data) {
  w.u32(type);
  w.u32(data.length);
  w.push(data);
  const rem = data.length & 7;
  if (rem) w.zeros(8 - rem);
}

function dimsData(dims) {
  // Raw int32 dims — no ndims prefix; the element length (4 * ndims) is
  // the count (verified against scipy's writer output).
  const b = new Uint8Array(4 * dims.length);
  const dv = new DataView(b.buffer);
  dims.forEach((d, i) => dv.setInt32(4 * i, d, true));
  return b;
}

function nameData(name) {
  // Raw name bytes under an miINT8 tag — no length prefix.
  return new TextEncoder().encode(name);
}

function dataBytes(data, dims) {
  // MATLAB stores matrices column-major; callers pass row-major (C-order)
  // data, exactly like numpy arrays handed to savemat. Transpose here.
  const [r, c] = dims;
  const out = new Uint8Array(data.length * 8);
  const dv = new DataView(out.buffer);
  let k = 0;
  for (let j = 0; j < c; j++) {
    for (let i = 0; i < r; i++) {
      dv.setFloat64(k * 8, data[i * c + j], true);
      k++;
    }
  }
  return out;
}

/**
 * variables: [{ kind: "double", name, data: Float64Array|number[], dims: [r, c] }
 *           | { kind: "char", name, value: string }]
 * Returns a Uint8Array with the complete MAT-file bytes.
 */
export function matWrite5(variables) {
  const w = new Writer();
  // 128-byte header, matching scipy's savemat layout byte-for-byte:
  //   0-115 descriptive text, 116-123 reserved zeros,
  //   124-125 version (minor then major: 0x00 0x01 = MATLAB 5),
  //   126-127 endian indicator 'IM' (little-endian).
  w.push(utf8Padded(
    "MATLAB 5.0 MAT-file, Platform: JS, Created on: " + new Date().toISOString(),
    116
  ));
  w.zeros(8);
  w.u8(0x00);
  w.u8(0x01);
  w.u8(0x49); // 'I'
  w.u8(0x4d); // 'M'
  for (const v of variables) {
    if (v.kind === "double") writeDoubleMatrix(w, v.name, v.data, v.dims);
    else if (v.kind === "char") writeCharMatrix(w, v.name, v.value);
    else throw new Error(`unsupported variable kind: ${v.kind}`);
  }
  return w.result();
}