// ── Unit tests for js/app.js ─────────────────────────────────────────────────
// Run with: node --test tests/unit/app.test.js
//
// app.js is the app's bootstrap: it touches the DOM, window facades and the service worker at module top level, so its
// flows are e2e's (tests/e2e/test_auto_update.py, test_update_toast.py). What IS unit-testable is the pure check the
// silent update uses (ADR-067 §2): `updateBlocked`, sliced from the `// ── BEGIN AUTO_UPDATE ──` block and run in a vm
// with minimal fakes.
//
// Coverage:
//   - updateBlocked: 하던 일이 하나씩 있을 때(오디오 재생, 열린 창, 컨트롤러 밖의 창, 고른 절, 북마크 선택 모드, 찾지 않은 검색어) 막고,
//     아무것도 없거나, 멈춘 오디오이거나, 보이지 않는 것이면 막지 않는다
//   - sameBuild, readBefore(FIRST_TAKEOVER): 첫 방문에 화면을 다시 불러오지 않아도 되는지, 서비스 워커가 맡기 전에 받은 파일이 무엇인지

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app.js"), "utf8");

function extractBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = SOURCE.indexOf(begin);
  const endIdx = SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found in js/app.js`);
  return SOURCE.slice(startIdx, endIdx + end.length);
}

const ctx = vm.createContext({});
vm.runInContext(`${extractBlock("AUTO_UPDATE")}\nglobalThis.__exports = { updateBlocked, UPDATE_BLOCKING_SELECTOR, UPDATE_SEARCH_FIELD_SELECTOR };`, ctx);
const { updateBlocked, UPDATE_BLOCKING_SELECTOR, UPDATE_SEARCH_FIELD_SELECTOR } = ctx.__exports;

/**
 * An element: `shown` says whether it is rendered; `value` is a field's text. Half of them have `checkVisibility`
 * (the browsers that lack it answer through `getClientRects`).
 * @param {{ shown?: boolean, value?: string, legacy?: boolean }} [o]
 */
function fakeEl({ shown = true, value, legacy = false } = {}) {
  const node = { value, getClientRects: () => (shown ? [{}] : []) };
  if (!legacy) node.checkVisibility = () => shown;
  return node;
}

/**
 * A document whose querySelectorAll returns, for a selector list, the elements given for each listed part
 * (matched by its exact text).
 * @param {Record<string, object[]>} [present]
 */
function fakeDoc(present = {}) {
  return {
    querySelectorAll(selector) {
      return selector.split(",").map((p) => p.trim()).flatMap((p) => present[p] ?? []);
    },
  };
}

const BLOCKING_PARTS = [
  ".verse-selected", ".title-action-menu:not([hidden])", ".title-action-popover:not([hidden])", ".settings-drive-info-row:not([hidden])",
  "#note-tooltip:not([hidden])", "body.bm-select-active", "body.file-picker-open",
];

test("updateBlocked: 하던 일이 없으면 막지 않는다", () => {
  assert.equal(updateBlocked(fakeDoc(), null, false, ""), false);
  assert.equal(updateBlocked(fakeDoc(), { paused: true, currentTime: 0, ended: false }, false, ""), false);
});

test("updateBlocked: 오디오는 재생 중일 때만 막는다", () => {
  assert.equal(updateBlocked(fakeDoc(), { paused: false, currentTime: 0, ended: false }, false, ""), true);
  assert.equal(updateBlocked(fakeDoc(), { paused: false, currentTime: 42, ended: false }, false, ""), true);
  // 중간에 멈춘 자리는 기기에 저장되어 다시 불러온 뒤에도 그 자리다(bible-audio-pos). 저장한 자리를 되살린 장도 같다
  assert.equal(updateBlocked(fakeDoc(), { paused: true, currentTime: 42, ended: false }, false, ""), false);
  assert.equal(updateBlocked(fakeDoc(), { paused: true, currentTime: 300, ended: true }, false, ""), false);
});

test("updateBlocked: 창이 열려 있으면 막는다(오버레이 컨트롤러의 창)", () => {
  assert.equal(updateBlocked(fakeDoc(), null, true, ""), true);
});

test("updateBlocked: 컨트롤러 밖의 창(⋯ 메뉴, 안내 팝오버, ⓘ 설명, 노트 풍선)과 고른 절, 북마크 선택 모드, 파일 고르는 창도 보일 때 막는다", () => {
  assert.deepEqual(UPDATE_BLOCKING_SELECTOR.split(",").map((p) => p.trim()), BLOCKING_PARTS);
  for (const part of BLOCKING_PARTS) {
    for (const legacy of [false, true]) {
      assert.equal(updateBlocked(fakeDoc({ [part]: [fakeEl({ legacy })] }), null, false, ""), true, part);
    }
  }
});

test("updateBlocked: 보이지 않는 것은 막지 않는다(닫힌 설정 팝오버 안에 펼친 채 남은 ⓘ 설명)", () => {
  for (const part of BLOCKING_PARTS) {
    for (const legacy of [false, true]) {
      assert.equal(updateBlocked(fakeDoc({ [part]: [fakeEl({ shown: false, legacy })] }), null, false, ""), false, part);
      // 보이는 것이 하나라도 있으면 막는다
      assert.equal(updateBlocked(fakeDoc({ [part]: [fakeEl({ shown: false, legacy }), fakeEl({ legacy })] }), null, false, ""), true, part);
    }
  }
});

test("updateBlocked: 검색칸에 찾지 않은 글이 있으면 막는다", () => {
  assert.deepEqual(UPDATE_SEARCH_FIELD_SELECTOR.split(",").map((p) => p.trim()), ["#search-input", "#search-inpage-input"]);
  for (const part of ["#search-input", "#search-inpage-input"]) {
    const doc = (value, shown = true) => fakeDoc({ [part]: [fakeEl({ value, shown })] });
    assert.equal(updateBlocked(doc(""), null, false, ""), false, part);
    assert.equal(updateBlocked(doc("  "), null, false, ""), false, part);
    // 성서 화면에서 쓰기 시작했다
    assert.equal(updateBlocked(doc("사랑"), null, false, ""), true, part);
    // 검색 화면이 찾은 글 그대로다. 앞뒤 공백은 보지 않는다
    assert.equal(updateBlocked(doc("사랑"), null, false, "사랑"), false, part);
    assert.equal(updateBlocked(doc("사랑 "), null, false, " 사랑"), false, part);
    // 찾은 뒤 고쳤거나 지웠다
    assert.equal(updateBlocked(doc("사랑 in:요한"), null, false, "사랑"), true, part);
    assert.equal(updateBlocked(doc(""), null, false, "사랑"), true, part);
    // 지금 레이아웃이 숨긴 칸(작은 화면의 머리 검색칸)은 보지 않는다
    assert.equal(updateBlocked(doc("사랑", false), null, false, ""), false, part);
  }
});

// ── 새 버전을 찾는 때(ADR-075 §5) ──
// `createUpdateChecker`, sliced from the `// ── BEGIN UPDATE_CHECK ──` block. The timers are fakes the tests fire by hand.

const checkCtx = vm.createContext({});
vm.runInContext(`${extractBlock("UPDATE_CHECK")}\nglobalThis.__exports = { createUpdateChecker, UPDATE_CHECK_INTERVAL_MS };`, checkCtx);
const { createUpdateChecker, UPDATE_CHECK_INTERVAL_MS } = checkCtx.__exports;

/** A checker over fake timers. `state.visible` and `state.online` are read at each look. */
function makeChecker({ visible = true, online = true } = {}) {
  const state = { visible, online, updates: 0 };
  /** @type {Map<number, { fn: () => void, ms: number }>} */
  const timers = new Map();
  let nextId = 1;
  const checker = createUpdateChecker({
    update: () => { state.updates++; },
    visible: () => state.visible,
    online: () => state.online,
    setTimer: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; },
    clearTimer: (id) => { timers.delete(id); },
  });
  /** Fire the one pending timer (there is never more than one). */
  const fire = () => {
    assert.equal(timers.size, 1, "one timer pending");
    const [[id, { fn }]] = timers;
    timers.delete(id);
    fn();
  };
  return { checker, state, timers, fire };
}

test("UPDATE_CHECK: 화면을 보는 동안 10분마다 찾는다", () => {
  assert.equal(UPDATE_CHECK_INTERVAL_MS, 10 * 60 * 1000);
  const { checker, state, timers, fire } = makeChecker();
  checker.start();
  assert.equal(state.updates, 0, "registration itself looks at start: the first timed look is 10 minutes later");
  assert.deepEqual([...timers.values()].map((t) => t.ms), [UPDATE_CHECK_INTERVAL_MS]);
  fire();
  assert.equal(state.updates, 1);
  fire();
  assert.equal(state.updates, 2);
});

test("UPDATE_CHECK: 앱으로 돌아오면 바로 찾고, 다음은 그때부터 10분 뒤다", () => {
  const { checker, state, timers } = makeChecker();
  checker.start();
  checker.look();
  assert.equal(state.updates, 1);
  assert.equal(timers.size, 1, "the earlier timer is replaced, not added to");
  assert.deepEqual([...timers.values()].map((t) => t.ms), [UPDATE_CHECK_INTERVAL_MS]);
});

test("UPDATE_CHECK: 화면이 가려져 있으면 찾지 않고 타이머도 두지 않는다 — 돌아올 때 바로 찾는다", () => {
  const { checker, state, timers, fire } = makeChecker();
  checker.start();
  state.visible = false;
  fire();
  assert.equal(state.updates, 0);
  assert.equal(timers.size, 0);
  state.visible = true;
  checker.look();
  assert.equal(state.updates, 1);
  assert.equal(timers.size, 1);
});

test("UPDATE_CHECK: 오프라인이면 찾지 않고 10분 뒤에 다시 본다 — 다시 온라인이 되면 바로 찾는다", () => {
  const { checker, state, timers, fire } = makeChecker({ online: false });
  checker.start();
  fire();
  assert.equal(state.updates, 0);
  assert.equal(timers.size, 1);
  state.online = true;
  checker.look();
  assert.equal(state.updates, 1);
});

// ── 데이터 변경을 확인하는 때(ADR-021 §2) ──
// `createDataChecker`, sliced from the `// ── BEGIN DATA_CHECK ──` block.

const dataCtx = vm.createContext({});
vm.runInContext(`${extractBlock("DATA_CHECK")}\nglobalThis.__exports = { createDataChecker, DATA_CHECK_MIN_GAP_MS };`, dataCtx);
const { createDataChecker, DATA_CHECK_MIN_GAP_MS } = dataCtx.__exports;

function makeDataChecker() {
  const state = { now: 1_000_000, playing: false, paused: false, failed: false, online: true, readable: true, changed: false, syncs: 0, resumes: 0,
    /** @type {undefined | (() => boolean)} */ audioBusy: undefined,
    /** @type {null | (() => Promise<boolean>)} */ syncImpl: null };
  const checker = createDataChecker({
    sync: (audioBusy) => { state.syncs++; state.audioBusy = audioBusy; return state.syncImpl ? state.syncImpl() : Promise.resolve(state.changed); },
    resume: () => { state.resumes++; },
    readable: async () => state.readable,
    failed: () => state.failed,
    playing: () => state.playing,
    audioHeld: () => state.playing || state.paused,
    online: () => state.online,
    now: () => state.now,
  });
  return { checker, state };
}

test("DATA_CHECK: 앱을 열 때는 늘 비교하고, 바뀐 것이 없거나 비교가 실패해도 오프라인 저장을 이어서 받는다", async () => {
  const { checker, state } = makeDataChecker();
  state.playing = true;
  state.readable = false;
  await checker.start();
  assert.deepEqual([state.syncs, state.resumes], [1, 1]);
  assert.equal(state.audioBusy?.(), true, "play pressed while the manifests are on their way keeps its mp3");
  state.playing = false;
  assert.equal(state.audioBusy?.(), false);
  state.paused = true;
  assert.equal(state.audioBusy?.(), false, "a launch compares the audio put off for a paused chapter");
  state.syncImpl = () => Promise.reject(new Error("no idb"));
  await checker.start();
  assert.deepEqual([state.syncs, state.resumes], [2, 2]);
});

test("DATA_CHECK: 열어 둔 동안에는 최소 간격이 지나야 비교하고, 바뀐 때만 오프라인 저장을 다시 받는다", async () => {
  const { checker, state } = makeDataChecker();
  await checker.start();
  state.now += DATA_CHECK_MIN_GAP_MS - 1;
  await checker.look();
  assert.equal(state.syncs, 1, "too soon");
  state.now += 1;
  await checker.look();
  assert.deepEqual([state.syncs, state.resumes], [2, 1], "compared, nothing changed");
  state.now += DATA_CHECK_MIN_GAP_MS;
  state.changed = true;
  await checker.look();
  assert.deepEqual([state.syncs, state.resumes], [3, 2]);
});

test("DATA_CHECK: 최소 간격은 새 버전을 찾는 간격보다 짧다 — 10분마다의 확인을 건너뛰지 않는다", () => {
  assert.ok(DATA_CHECK_MIN_GAP_MS < UPDATE_CHECK_INTERVAL_MS);
});

test("DATA_CHECK: 소리가 나는 동안에는 미루고, 멈춘 뒤 첫 확인에서 바로 비교한다", async () => {
  const { checker, state } = makeDataChecker();
  await checker.start();
  state.now += DATA_CHECK_MIN_GAP_MS;
  state.playing = true;
  await checker.look();
  assert.equal(state.syncs, 1);
  state.playing = false;
  await checker.look();
  assert.equal(state.syncs, 2);
  state.playing = true;   // pressed while the manifests are on their way
  assert.equal(state.audioBusy?.(), true, "the comparison can ask again before it evicts mp3s");
});

test("DATA_CHECK: 장 중간에 멈춘 오디오가 있으면 비교하되 오디오만 미루게 한다", async () => {
  const { checker, state } = makeDataChecker();
  await checker.start();
  state.now += DATA_CHECK_MIN_GAP_MS;
  state.paused = true;
  await checker.look();
  assert.equal(state.syncs, 2, "the text is compared");
  assert.equal(state.audioBusy?.(), true);
  state.paused = false;
  assert.equal(state.audioBusy?.(), false);
});

test("DATA_CHECK: 오프라인 저장이 실패해 멈췄으면 바뀐 것이 없어도 다음 확인에서 다시 받는다", async () => {
  const { checker, state } = makeDataChecker();
  await checker.start();
  state.failed = true;
  state.now += DATA_CHECK_MIN_GAP_MS;
  await checker.look();
  assert.deepEqual([state.syncs, state.resumes], [2, 2]);
  state.readable = false;   // the server still answers with errors
  state.now += DATA_CHECK_MIN_GAP_MS;
  await checker.look();
  assert.deepEqual([state.syncs, state.resumes], [2, 2]);
  state.readable = true;
  state.failed = false;
  state.now += DATA_CHECK_MIN_GAP_MS;
  await checker.look();
  assert.deepEqual([state.syncs, state.resumes], [3, 2], "saved: nothing to fetch");
});

test("DATA_CHECK: 이 앱이 읽지 못하는 형식의 데이터면 저장된 파일을 지우지 않는다", async () => {
  const { checker, state } = makeDataChecker();
  await checker.start();
  state.now += DATA_CHECK_MIN_GAP_MS;
  state.readable = false;
  await checker.look();
  assert.equal(state.syncs, 1);
});

test("DATA_CHECK: 잇달아 불러도 한 번만 비교한다", async () => {
  const { checker, state } = makeDataChecker();
  await checker.start();
  state.now += DATA_CHECK_MIN_GAP_MS;
  await Promise.all([checker.look(), checker.look()]);
  assert.equal(state.syncs, 2);
});

test("DATA_CHECK: 끝나지 않는 비교가 있어도 최소 간격 뒤에는 다시 비교한다", async () => {
  const { checker, state } = makeDataChecker();
  state.syncImpl = () => new Promise(() => {});
  void checker.start();
  state.syncImpl = null;
  state.now += DATA_CHECK_MIN_GAP_MS;
  await checker.look();
  assert.deepEqual([state.syncs, state.resumes], [2, 1], "the launch never resumed the offline save, so this one does");
  state.now += DATA_CHECK_MIN_GAP_MS;
  await checker.look();
  assert.deepEqual([state.syncs, state.resumes], [3, 1], "once");
});

test("DATA_CHECK: 인터넷 없이 앱을 열었으면 연결된 뒤 첫 확인에서 바로 비교한다", async () => {
  const { checker, state } = makeDataChecker();
  state.online = false;
  await checker.start();
  assert.equal(state.audioBusy?.(), true, "an mp3 put off earlier is not deleted with nothing to replace it");
  state.online = true;
  state.now += 1000;
  await checker.look();
  assert.equal(state.syncs, 2);
  await checker.look();
  assert.equal(state.syncs, 2, "this one counts");
});

test("DATA_CHECK: 기기의 시계를 뒤로 돌려도 확인이 멈추지 않는다", async () => {
  const { checker, state } = makeDataChecker();
  await checker.start();
  state.now -= 24 * 60 * 60 * 1000;
  await checker.look();
  assert.equal(state.syncs, 2);
});

// ── 첫 방문에 서비스 워커가 화면을 맡을 때 (ADR-067 §4) ───────────────────────
const firstCtx = vm.createContext({});
vm.runInContext(`${extractBlock("FIRST_TAKEOVER")}\nglobalThis.__exports = { sameBuild, readBefore };`, firstCtx);
const { sameBuild, readBefore } = firstCtx.__exports;

test("sameBuild: 버전, 앱 커밋, 빌드 번호가 모두 같을 때만 같은 빌드다", () => {
  const page = { version: "3.0.4", data_formats: [1], app_commit: "2d26415", build: 3 };
  const worker = { version: "3.0.4", app: "2d26415", build: 3 };
  assert.equal(sameBuild(page, worker), true);
  assert.equal(sameBuild(page, { ...worker, version: "3.0.5" }), false);
  assert.equal(sameBuild(page, { ...worker, app: "403996c" }), false);
  assert.equal(sameBuild(page, { ...worker, build: 4 }), false);
});

test("sameBuild: 빌드 식별자가 없는 저장소의 파일은 버전으로 비교한다", () => {
  assert.equal(sameBuild({ version: "3.0.4" }, { version: "3.0.4", app: "", build: 0 }), true);
  assert.equal(sameBuild({ version: "3.0.4" }, { version: "3.0.4", app: "", build: 1 }), false);
});

test("sameBuild: 어느 한쪽을 알 수 없으면 같다고 보지 않는다", () => {
  const unknown = { version: "", app: "", build: 0 };
  assert.equal(sameBuild(null, { version: "3.0.4", app: "", build: 0 }), false);
  assert.equal(sameBuild(undefined, unknown), false);
  assert.equal(sameBuild({}, unknown), false);
  assert.equal(sameBuild({ version: "3.0.4" }, unknown), false);
});

test("readBefore: 서비스 워커가 맡기 전에 시작한 요청의 주소만 고른다", () => {
  const entries = [{ name: "https://a/data/bible/john-3.json", startTime: 100 }, { name: "https://a/data/bible/john-4.json", startTime: 900 }];
  assert.deepEqual([...readBefore(entries, 500)], ["https://a/data/bible/john-3.json"]);
});
