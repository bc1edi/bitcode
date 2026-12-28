import assert from "node:assert/strict";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { iconPng, readMark } from "../brand/icon.mjs";

const ORANGE = "247,147,26,255", INK = "15,15,15,255", WHITE = "255,255,255,255";

function pixelsOf(png, size) {
  const start = png.indexOf("IDAT"), data = inflateSync(png.subarray(start + 4, start + 4 + png.readUInt32BE(start - 4)));
  return (x, y) => [...data.subarray(y * (size * 4 + 1) + 1 + x * 4, y * (size * 4 + 1) + 5 + x * 4)].join(",");
}

test("the icon draws the mark in whole pixels, centred on the background", () => {
  const at = pixelsOf(iconPng({ mark: readMark("mark.svg"), size: 32, cell: 4, background: "#ffffff" }), 32);
  assert.equal(at(8, 6), ORANGE);
  assert.equal(at(7, 6), WHITE);
  assert.equal(at(8, 5), WHITE);
  assert.equal(at(12, 10), WHITE);
  assert.equal(at(8, 22), INK);
  assert.equal(at(15, 25), INK);
  assert.equal(at(16, 25), WHITE);
  assert.equal(at(8, 26), WHITE);
});

test("without a background the icon is transparent, and a mark that does not fit is refused", () => {
  const mark = readMark("mark-mono-black.svg");
  const at = pixelsOf(iconPng({ mark, size: 16, cell: 2 }), 16);
  assert.equal(at(0, 0), "0,0,0,0");
  assert.equal(at(4, 3), "0,0,0,255");
  assert.throws(() => iconPng({ mark, size: 16, cell: 4 }), /does not fit/);
});
