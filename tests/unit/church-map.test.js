// Unit tests for js/app/church-map.js, the app's side of the church map (ADR-111 §4, §5). The frame, the gate and the
// notices are drawn in a browser: tests/e2e/test_church_map.py.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import {
  TYPES, MAX_CHURCHES, readFromFrame, isFrameReady, mapPoints, MAP_DOCUMENT, FRAME_SANDBOX,
  SHARE_USER_LOCATION_WITH_MAP, TEXT, MAP_CONFIG,
} from "../../js/app/church-map.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function frameProtocol() {
  const ctx = { URL };
  vm.createContext(ctx);
  vm.runInContext("globalThis.globalThis = globalThis;\n" + fs.readFileSync(path.join(ROOT, "js/map/church-map-protocol.js"), "utf8"), ctx);
  return /** @type {any} */ (ctx).churchMapProtocol;
}
const FRAME = frameProtocol();

test("앱과 지도 문서의 메시지 표가 같다", () => {
  assert.deepEqual({ ...TYPES }, { ...FRAME.TYPES });
  assert.equal(MAX_CHURCHES, FRAME.MAX_CHURCHES);
});

test("지도 문서에서 온 메시지: 형식이 맞을 때만, 아는 값만 남긴다", () => {
  assert.deepEqual(readFromFrame({ type: TYPES.LOADED, x: 1 }), { type: TYPES.LOADED });
  assert.deepEqual(readFromFrame({ type: TYPES.BACKGROUND, ready: false, x: 1 }), { type: TYPES.BACKGROUND, ready: false });
  assert.deepEqual(readFromFrame({ type: TYPES.BACKGROUND, ready: true }), { type: TYPES.BACKGROUND, ready: true });
  for (const ready of [undefined, "false", 0, null]) assert.equal(readFromFrame({ type: TYPES.BACKGROUND, ready }), null);
  assert.deepEqual(readFromFrame({ type: TYPES.PICK, id: "jqdnsv" }), { type: TYPES.PICK, id: "jqdnsv" });
  assert.equal(readFromFrame({ type: TYPES.PICK, id: "javascript:x" }), null);
  assert.deepEqual(readFromFrame({ type: TYPES.MOVED, center: { lat: 37.5, lng: 127, x: 1 }, zoom: 12 }),
    { type: TYPES.MOVED, center: { lat: 37.5, lng: 127 }, zoom: 12 });
  assert.equal(readFromFrame({ type: TYPES.MOVED, center: { lat: 37.5, lng: 127 }, zoom: 12.5 }), null);
  assert.equal(readFromFrame({ type: TYPES.MOVED, center: { lat: 137.5, lng: 127 }, zoom: 12 }), null);
  for (const reason of ["auth", "load"]) {
    assert.deepEqual(readFromFrame({ type: TYPES.ERROR, reason }), { type: TYPES.ERROR, reason });
  }
  assert.equal(readFromFrame({ type: TYPES.ERROR, reason: "toString" }), null);
  assert.equal(readFromFrame({ type: TYPES.ERROR, reason: "host" }), null);
  for (const data of [null, "x", [], { type: TYPES.INIT }, { type: TYPES.READY }, { type: TYPES.USER_LOCATION, position: null }]) {
    assert.equal(readFromFrame(data), null, JSON.stringify(data));
  }
});

test("READY는 그 프레임의 창에서, 출처가 없거나(sandbox) 앱과 같은 출처일 때만 받는다", () => {
  const frameWindow = {};
  const app = { frameWindow, selfOrigin: "https://bible.anglican.kr" };
  const ok = { source: frameWindow, origin: "null", data: { type: TYPES.READY } };
  assert.equal(isFrameReady(ok, app), true);
  assert.equal(isFrameReady({ ...ok, origin: "https://bible.anglican.kr" }, app), true);
  assert.equal(isFrameReady({ ...ok, origin: "https://evil.example" }, app), false);
  assert.equal(isFrameReady({ ...ok, source: {} }, app), false);
  assert.equal(isFrameReady({ ...ok, data: { type: TYPES.LOADED } }, app), false);
  assert.equal(isFrameReady({ ...ok, source: null }, { frameWindow: null, selfOrigin: app.selfOrigin }), false);
});

test("지도에 넘기는 교회: 식별자, 이름, 좌표만. 좌표가 없는 교회와 틀린 줄은 뺀다", () => {
  const got = mapPoints([
    { church_id: "jqdnsv", name: "용인교회", lat: 37.24, lng: 127.18, tel: "031-000-0000", address: "용인" },
    { id: "aaaaaa", name: "가람교회", lat: 37.5, lng: 127 },
    { church_id: "bbbbbb", name: "주소 없는 교회" },
    { church_id: "jqdnsv", name: "중복", lat: 1, lng: 1 },
    { church_id: "Bad", name: "x", lat: 1, lng: 1 },
    { church_id: "cccccc", name: "", lat: 1, lng: 1 },
    { church_id: "dddddd", name: "x", lat: "37", lng: 1 },
  ]);
  assert.deepEqual(got, [
    { id: "jqdnsv", name: "용인교회", lat: 37.24, lng: 127.18 },
    { id: "aaaaaa", name: "가람교회", lat: 37.5, lng: 127 },
  ]);
  // What the app sends, the map accepts.
  assert.ok(FRAME.readToFrame({ type: TYPES.INIT, churches: got, selected: "aaaaaa", clientId: "testkey123" }));
  const many = Array.from({ length: MAX_CHURCHES + 5 }, (_, i) => ({ id: `c${i}`, name: "x", lat: 1, lng: 1 }));
  assert.equal(mapPoints(many).length, MAX_CHURCHES);
});

test("지도 문서의 주소에는 쿼리와 조각이 없고, 프레임은 같은 출처로 취급되지 않는다", () => {
  assert.equal(MAP_DOCUMENT, "/js/map/map.html");
  assert.ok(fs.existsSync(path.join(ROOT, MAP_DOCUMENT)));
  assert.ok(FRAME_SANDBOX.split(" ").includes("allow-scripts"));
  assert.ok(!FRAME_SANDBOX.includes("allow-same-origin"), "네이버의 스크립트가 앱의 저장소를 읽지 못하게");
  assert.ok(!FRAME_SANDBOX.includes("allow-top-navigation"));
});

test("동의한 뒤에는 내 위치를 지도 문서에 넘겨 표시한다(와이어프레임의 동의 글, 사용자 지시 2026-12-26)", () => {
  assert.equal(SHARE_USER_LOCATION_WITH_MAP, true);
});

test("화면의 글은 표준 따옴표를 쓰고 키보드 낱말이 없으며, 장소는 「성당」이다(사용자 결정 2026-12-26)", () => {
  assert.equal(TEXT.backgroundBlocked, "지도 배경을 불러오지 못했습니다. 브라우저의 추적 방지 설정이 네이버 지도를 막고 있을 수 있습니다.");
  for (const text of Object.values(TEXT)) {
    assert.ok(!/[「」『』]/.test(text), text);
    assert.ok(!/Enter|클릭/.test(text), text);
    assert.ok(!/교회/.test(text), text);
  }
});

test("Client ID는 데이터의 파일에서 읽는다(공개 저장소에 두지 않는다)", () => {
  assert.equal(MAP_CONFIG, "/data/lectionary/map-config.json");
});
