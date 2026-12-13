import test from "node:test";
import assert from "node:assert";
import { planStlParse } from "../src/stlvalidate.js";

function binaryFile(declared, extraBytes = 0) {
  const b = new Uint8Array(84 + declared * 50 + extraBytes);
  new DataView(b.buffer).setUint32(80, declared, true);
  return b.buffer;
}

function textFile(text) {
  return new TextEncoder().encode(text).buffer;
}

test("exact-size binary plans a straight parse", () => {
  const p = planStlParse(binaryFile(10));
  assert.equal(p.kind, "binary");
  assert.equal(p.faces, 10);
});

test("trailing extra data is tolerated (parsers read only the declared count)", () => {
  const p = planStlParse(binaryFile(10, 120));
  assert.equal(p.kind, "binary");
  assert.equal(p.faces, 10);
});

test("truncated binary plans a salvage with the usable face count", () => {
  const full = binaryFile(100);
  const trunc = full.slice(0, 84 + 37 * 50 + 13); // 37 complete faces + ragged bytes
  const p = planStlParse(trunc);
  assert.equal(p.kind, "salvage");
  assert.equal(p.declared, 100);
  assert.equal(p.usable, 37);
});

test("garbage header count (0xFFFFFFFF) is a corrupt-file error, not an engine RangeError", () => {
  const b = new Uint8Array(400);
  new DataView(b.buffer).setUint32(80, 0xffffffff, true);
  const p = planStlParse(b.buffer);
  assert.ok(p.error && /corrupted|not an STL/i.test(p.error), String(p.error));
});

test("tiny text file is rejected clearly", () => {
  const p = planStlParse(textFile("hello world, not an STL"));
  assert.ok(p.error && /too small/i.test(p.error), String(p.error));
});

test("empty buffer is rejected", () => {
  const p = planStlParse(new ArrayBuffer(0));
  assert.ok(p.error && /empty/i.test(p.error), String(p.error));
});

test("zero-triangle binary header is rejected", () => {
  const p = planStlParse(binaryFile(0));
  assert.ok(p.error && /0 triangles/i.test(p.error), String(p.error));
});

test("ascii STL with a size mismatch routes to the ASCII parser", () => {
  const p = planStlParse(textFile("solid cube\n  facet normal 0 0 1\nendsolid cube\n"));
  assert.equal(p.kind, "ascii");
});

test("tiny ascii file (< 84 bytes) still routes to ASCII", () => {
  const p = planStlParse(textFile("solid x\nendsolid x\n"));
  assert.equal(p.kind, "ascii");
});

test("ascii detection tolerates a BOM-like prefix (STLLoader rule)", () => {
  const buf = new Uint8Array(200);
  buf.fill(32); // spaces
  new TextEncoder().encodeInto("solid cube", buf.subarray(3)); // 'solid' at offset 3
  const p = planStlParse(buf.buffer);
  assert.equal(p.kind, "ascii");
});