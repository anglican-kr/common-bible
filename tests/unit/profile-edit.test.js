// ── js/app/profile-edit.js: 「이동 및 크기 조절」의 자리 계산(ADR-094 §3) ──
// Run with: node --test tests/unit/profile-edit.test.js

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/profile-edit.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = { Object, Math, Number };
vm.createContext(ctx);
vm.runInContext(`${extractBlock("CROP_MODEL", SOURCE)}
  this.fns = { clampCrop, zoomAround, PHOTO_SIZE, CROP_MAX_ZOOM };`, ctx, { filename: "profile-edit.js" });
const F = ctx.fns;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("the saved photo is 256×256", () => {
  assert.equal(F.PHOTO_SIZE, 256);
});

test("clampCrop: at zoom 1 the short side fits the square, centred when no place is given", () => {
  // A landscape photo 400×200 in a 100px square: scale 0.5, 200×100 drawn, centred across.
  assert.deepEqual(plain(F.clampCrop({ w: 400, h: 200, stage: 100, zoom: 1, x: NaN, y: NaN })), { scale: 0.5, zoom: 1, x: -50, y: 0 });
  // A portrait one, centred down.
  assert.deepEqual(plain(F.clampCrop({ w: 200, h: 400, stage: 100, zoom: 1, x: NaN, y: NaN })), { scale: 0.5, zoom: 1, x: 0, y: -50 });
});

test("clampCrop: the photo always covers the square, and the zoom stays within 1-4", () => {
  const img = { w: 400, h: 200, stage: 100 };
  assert.deepEqual(plain(F.clampCrop({ ...img, zoom: 1, x: 30, y: 30 })), { scale: 0.5, zoom: 1, x: 0, y: 0 }, "오른쪽, 아래로 너무 끌면 당긴다");
  assert.deepEqual(plain(F.clampCrop({ ...img, zoom: 1, x: -500, y: -500 })), { scale: 0.5, zoom: 1, x: -100, y: 0 });
  assert.equal(F.clampCrop({ ...img, zoom: 9, x: 0, y: 0 }).zoom, F.CROP_MAX_ZOOM);
  assert.equal(F.clampCrop({ ...img, zoom: 0.2, x: 0, y: 0 }).zoom, 1);
});

test("zoomAround: the point under the fingers stays on the same place of the photo", () => {
  const img = { w: 200, h: 200, stage: 100 };
  const from = F.clampCrop({ ...img, zoom: 1, x: 0, y: 0 });
  const to = F.zoomAround(img, from, 2, 50, 50);
  assert.equal(to.zoom, 2);
  // The centre (50, 50) showed the photo's (100, 100); it still does.
  assert.equal((50 - to.x) / to.scale, (50 - from.x) / from.scale);
  assert.equal((50 - to.y) / to.scale, (50 - from.y) / from.scale);
});
