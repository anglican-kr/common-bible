// ── Unit tests for js/app/storage.js ────────────────────────────────────────
// Run with: node --test tests/unit/storage.test.js
//
// Loads the full storage.js IIFE in a vm context with stubbed localStorage,
// navigator, and sync hooks (window.syncStoreV2 / window.driveSync /
// window.syncDebugLog). Tests call methods on the returned `appStorage`
// object — the same public API the rest of the app consumes.
//
// Sections (one per `// ── <area> ──` block in storage.js):
//   - search history
//   - reading position
//   - audio time
//   - startup behavior
//   - font size
//   - color scheme
//   - theme
//   - book order
//   - generateId
//   - bookmarks
//   - install nudge
//   - persisted-storage one-shot

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadAccounts } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_PATH = path.resolve(__dirname, "../../js/app/storage.js");
// Strip the trailing `export {};` ESM marker so vm.runInContext (classic
// script) can evaluate the file. Comments before the marker are harmless.
const APP_SOURCE = fs.readFileSync(APP_PATH, "utf8")
  .replace(/\nexport\s*\{\s*\}\s*;?\s*$/, "");

// ── In-memory localStorage ───────────────────────────────────────────────────

function makeLocalStorage(initial = {}, opts = {}) {
  const { throwOn = null } = opts;
  // throwOn: null | "all" | Set<string> — simulates SecurityError/QuotaExceeded
  const store = { ...initial };
  function maybeThrow(k) {
    if (throwOn === "all" || (throwOn instanceof Set && throwOn.has(k))) {
      const err = new Error("QuotaExceededError");
      err.name = "QuotaExceededError";
      throw err;
    }
  }
  return {
    getItem: (k) => (k in store ? store[k] : null),
    setItem(k, v) { maybeThrow(k); store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
    key: (i) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; },
    _raw: store,
  };
}

// ── Sync-hook spy stubs ──────────────────────────────────────────────────────

function makeSyncStoreV2Spy(opts = {}) {
  const { bookmarks = [] } = opts;
  const calls = {
    saveLastRead: [],
    saveSetting: [],
    saveBookmarks: [],
    loadBookmarks: 0,
  };
  let bookmarksReturn = bookmarks;
  return {
    saveLastRead: (val) => { calls.saveLastRead.push(val); },
    saveSetting: (key, val) => { calls.saveSetting.push({ key, val }); },
    saveBookmarks: (val) => { calls.saveBookmarks.push(val); return "saved"; },
    loadBookmarks: () => { calls.loadBookmarks++; return bookmarksReturn; },
    // A fixed entry — store-v2.test.js checks the real one against what saveBookmarks writes.
    projectedBookmarksEntry: () => ({ key: "bible-bookmarks-v2", chars: 1234, givesUp: [] }),
    _calls: calls,
    _setBookmarks: (b) => { bookmarksReturn = b; },
  };
}

function makeDriveSyncSpy() {
  const calls = { scheduleUpload: 0, positionSaved: 0 };
  return {
    scheduleUpload: () => { calls.scheduleUpload++; },
    positionSaved: () => { calls.positionSaved++; },
    _calls: calls,
  };
}

function makeSyncDebugLogSpy() {
  const entries = [];
  return {
    log: (entry) => { entries.push(entry); },
    _entries: entries,
  };
}

// ── navigator.storage with traceable persist() ───────────────────────────────

function makePersistEnv(mode) {
  const calls = { count: 0 };
  let storage;
  if (mode === "no-storage") {
    storage = undefined;
  } else if (mode === "no-method") {
    storage = {};
  } else if (mode === "rejected") {
    storage = { persist: () => { calls.count++; return Promise.reject(new Error("test reject")); } };
  } else if (mode === "denied") {
    storage = { persist: () => { calls.count++; return Promise.resolve(false); } };
  } else {
    storage = { persist: () => { calls.count++; return Promise.resolve(true); } };
  }
  return { navigator: storage === undefined ? {} : { storage }, _calls: calls };
}

// Cross-realm rehydration: arrays/objects returned from the vm context have
// a different Array/Object prototype than the test realm, which trips
// `assert.deepEqual` (strict). JSON-roundtrip rebuilds them in this realm.
function rehydrate(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

// ── Loader ───────────────────────────────────────────────────────────────────

/**
 * @param {object} [opts]
 * @param {Record<string,string>} [opts.localStorageInit]
 * @param {null | "all" | Set<string>} [opts.localStorageThrowOn]
 * @param {boolean} [opts.withSyncStoreV2]   default true
 * @param {boolean} [opts.withDriveSync]     default true
 * @param {boolean} [opts.withSyncDebugLog]  default true
 * @param {Array<unknown>} [opts.syncBookmarks] preset bookmarks the syncStoreV2 stub returns
 * @param {"granted"|"denied"|"rejected"|"no-method"|"no-storage"} [opts.persist]
 */
function loadStorage(opts = {}) {
  const {
    localStorageInit = {},
    localStorageThrowOn = null,
    withSyncStoreV2 = true,
    withDriveSync = true,
    withSyncDebugLog = true,
    syncBookmarks,
    persist = "granted",
  } = opts;

  const localStorage = makeLocalStorage(localStorageInit, { throwOn: localStorageThrowOn });

  const syncStoreV2 = withSyncStoreV2
    ? makeSyncStoreV2Spy(syncBookmarks ? { bookmarks: syncBookmarks } : {})
    : null;
  const driveSync = withDriveSync ? makeDriveSyncSpy() : null;
  const syncDebugLog = withSyncDebugLog ? makeSyncDebugLogSpy() : null;
  const persistEnv = makePersistEnv(persist);

  const ctx = {
    console, JSON, Date, Math, Object, Array, Set, Map, Promise, Error,
    String, Number, Boolean, parseInt, parseFloat,
    localStorage,
    navigator: persistEnv.navigator,
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  if (syncStoreV2)    ctx.syncStoreV2 = syncStoreV2;
  if (driveSync)      ctx.driveSync = driveSync;
  if (syncDebugLog)   ctx.syncDebugLog = syncDebugLog;

  vm.runInContext(APP_SOURCE, ctx, { filename: "storage.js" });

  return {
    appStorage: ctx.appStorage,
    localStorage,
    syncStoreV2,
    driveSync,
    syncDebugLog,
    persistCalls: persistEnv._calls,
    ctx,
  };
}

// Microtask drain — `_maybeRequestPersist` returns a Promise; one
// `setImmediate` tick is enough to settle one .then() callback.
async function drain(times = 1) {
  for (let i = 0; i < times; i++) await new Promise((r) => setImmediate(r));
}

// ── search history ──────────────────────────────────────────────────────────

test("normalizeSearchQuery: trims and collapses whitespace", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.normalizeSearchQuery("  사랑  "), "사랑");
  assert.equal(h.appStorage.normalizeSearchQuery("사랑   in:요한"), "사랑 in:요한");
  assert.equal(h.appStorage.normalizeSearchQuery("\t사랑\n"), "사랑");
});

test("normalizeSearchQuery: handles null/undefined/non-string", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.normalizeSearchQuery(null), "");
  assert.equal(h.appStorage.normalizeSearchQuery(undefined), "");
  assert.equal(h.appStorage.normalizeSearchQuery(""), "");
});

// ── lectionary track memory (ADR-038 §3 A3 — 사용자 결정 2026-10-13) ──

test("loadLectionaryTrack/saveLectionaryTrack: 마지막으로 고른 트랙 하나를 날짜 · 해와 무관하게 기억한다(다시 고르면 바뀐다)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadLectionaryTrack(), null);
  h.appStorage.saveLectionaryTrack(2);
  assert.equal(h.appStorage.loadLectionaryTrack(), 2);
  assert.equal(h.localStorage.getItem("bible-lectionary-track"), "2");   // 전례년 키 없이 값 하나
  h.appStorage.saveLectionaryTrack(1);   // 다시 고르면 그것이 새 기본값
  assert.equal(h.appStorage.loadLectionaryTrack(), 1);
});

test("loadLectionaryCardsFolded/saveLectionaryCardsFolded: 처음에는 펼치고, 접으면 기억하며, 펼치면 지운다(사용자 결정 2026-11-05)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadLectionaryCardsFolded(), false);
  h.appStorage.saveLectionaryCardsFolded(true);
  assert.equal(h.appStorage.loadLectionaryCardsFolded(), true);
  assert.equal(h.localStorage.getItem("bible-lectionary-cards-folded"), "1");
  h.appStorage.saveLectionaryCardsFolded(false);
  assert.equal(h.appStorage.loadLectionaryCardsFolded(), false);
  assert.equal(h.localStorage.getItem("bible-lectionary-cards-folded"), null);
  // 다른 값은 펼친 것으로 읽는다
  assert.equal(loadStorage({ localStorageInit: { "bible-lectionary-cards-folded": "0" } }).appStorage.loadLectionaryCardsFolded(), false);
});

test("「읽던 위치」 폴더의 펼침을 기억하던 옛 키는 불러올 때 지운다(ADR-069 §5, 사용자 결정 2026-12-15)", () => {
  const h = loadStorage({ localStorageInit: { "bible-reading-folder-expanded": "1", "bible-lectionary-cards-folded": "1" } });
  assert.equal(h.localStorage.getItem("bible-reading-folder-expanded"), null);
  assert.equal(h.localStorage.getItem("bible-lectionary-cards-folded"), "1");   // 다른 키는 그대로다
  assert.equal("loadReadingFolderExpanded" in h.appStorage, false);
});

test("loadKeepAwakeMinutes/saveKeepAwakeMinutes: 처음에는 끔(0)이고, 켜 둔 분을 저장하며, 끔이면 키를 지운다(ADR-065 §1, §7)", () => {
  const h = loadStorage();
  assert.deepEqual([...h.appStorage.KEEP_AWAKE_STOPS], [5, 10, 15, 30, 60, 120]);
  assert.equal(h.appStorage.loadKeepAwakeMinutes(), 0);
  h.appStorage.saveKeepAwakeMinutes(30);
  assert.equal(h.localStorage.getItem("bible-keep-awake-minutes"), "30");
  assert.equal(h.appStorage.loadKeepAwakeMinutes(), 30);
  h.appStorage.saveKeepAwakeMinutes(120);
  assert.equal(h.appStorage.loadKeepAwakeMinutes(), 120);
  h.appStorage.saveKeepAwakeMinutes(0);
  assert.equal(h.localStorage.getItem("bible-keep-awake-minutes"), null);
  assert.equal(h.appStorage.loadKeepAwakeMinutes(), 0);
});

test("loadKeepAwakeMinutes: 눈금이 아닌 저장값은 끔(0)으로 읽는다", () => {
  for (const raw of ["7", "1", "-5", "240", "abc", "", "0"]) {
    const h = loadStorage({ localStorageInit: { "bible-keep-awake-minutes": raw } });
    assert.equal(h.appStorage.loadKeepAwakeMinutes(), 0, raw);
  }
});

test("loadKeepAwakeChosen/saveKeepAwakeChosen: 고른 시간은 끈 동안에도 남고, 처음에는 30분이다(ADR-065 §1, §7)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadKeepAwakeChosen(), 30);
  h.appStorage.saveKeepAwakeChosen(10);
  assert.equal(h.localStorage.getItem("bible-keep-awake-chosen"), "10");
  assert.equal(h.appStorage.loadKeepAwakeChosen(), 10);
  h.appStorage.saveKeepAwakeMinutes(0);   // 꺼도 고른 시간은 그대로다
  assert.equal(h.appStorage.loadKeepAwakeChosen(), 10);
});

test("loadKeepAwakeChosen: 옛 버전이 켜 둔 시간이 있으면 그 시간을 고른 시간으로 읽는다(ADR-065 §7)", () => {
  const old = loadStorage({ localStorageInit: { "bible-keep-awake-minutes": "60" } });
  assert.equal(old.appStorage.loadKeepAwakeChosen(), 60);
  // 켜 둔 시간이 고른 시간보다 앞선다: 옛 버전이 시간을 바꾸고 돌아왔으면 그 시간이 지금 시간이다
  const both = loadStorage({ localStorageInit: { "bible-keep-awake-minutes": "120", "bible-keep-awake-chosen": "5" } });
  assert.equal(both.appStorage.loadKeepAwakeChosen(), 120);
  for (const raw of ["0", "7", "abc", ""]) {
    const h = loadStorage({ localStorageInit: { "bible-keep-awake-chosen": raw } });
    assert.equal(h.appStorage.loadKeepAwakeChosen(), 30, raw);
  }
});

test("saveKeepAwakeMinutes: 기기마다 따로라 동기화를 부르지 않는다(ADR-065 §3)", () => {
  const h = loadStorage();
  h.appStorage.saveKeepAwakeMinutes(30);
  h.appStorage.saveKeepAwakeChosen(30);
  h.appStorage.saveKeepAwakeMinutes(0);
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, []);
  assert.equal(h.driveSync._calls.scheduleUpload, 0);
});

test("loadAutoUpdate/saveAutoUpdate: 처음에는 켬이고, 끄면 \"0\"을 두며, 켜면 키를 지운다(ADR-067 §3)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadAutoUpdate(), true);
  h.appStorage.saveAutoUpdate(false);
  assert.equal(h.localStorage.getItem("bible-auto-update"), "0");
  assert.equal(h.appStorage.loadAutoUpdate(), false);
  h.appStorage.saveAutoUpdate(true);
  assert.equal(h.localStorage.getItem("bible-auto-update"), null);
  assert.equal(h.appStorage.loadAutoUpdate(), true);
});

test("loadAutoUpdate: \"0\"과 동기화가 쓰는 \"false\"만 끔이다(ADR-112 §1)", () => {
  const read = (raw) => loadStorage({ localStorageInit: { "bible-auto-update": raw } }).appStorage.loadAutoUpdate();
  for (const raw of ["1", "x", "", "true"]) assert.equal(read(raw), true, raw);
  for (const raw of ["0", "false"]) assert.equal(read(raw), false, raw);
});

test("saveAutoUpdate: 동기화하고, 지금 값과 같으면 저장하지 않는다(ADR-112 §1)", () => {
  const h = loadStorage();
  h.appStorage.saveAutoUpdate(true);   // 처음부터 켬이다
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, []);
  h.appStorage.saveAutoUpdate(false);
  h.appStorage.saveAutoUpdate(true);
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, [{ key: "autoUpdate", val: false }, { key: "autoUpdate", val: true }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 2);
  // 다른 탭이 받은 끔: 이 탭의 스위치 처리기가 같은 값을 다시 저장해도 새 시각을 붙이지 않는다
  h.localStorage.setItem("bible-auto-update", "false");
  h.appStorage.saveAutoUpdate(false);
  assert.equal(h.syncStoreV2._calls.saveSetting.length, 2);
  assert.equal(h.driveSync._calls.scheduleUpload, 2);
});

test("loadKeyShortcuts/saveKeyShortcuts: 처음에는 켬이고, 끄면 \"0\"을 두며, 켜면 키를 지운다(ADR-091 §8)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadKeyShortcuts(), true);
  h.appStorage.saveKeyShortcuts(false);
  assert.equal(h.localStorage.getItem("bible-key-shortcuts"), "0");
  assert.equal(h.appStorage.loadKeyShortcuts(), false);
  h.appStorage.saveKeyShortcuts(true);
  assert.equal(h.localStorage.getItem("bible-key-shortcuts"), null);
  assert.equal(h.appStorage.loadKeyShortcuts(), true);
});

test("loadKeyShortcuts: \"0\"이 아닌 저장값은 켬으로 읽는다", () => {
  for (const raw of ["1", "x", "", "false"]) {
    assert.equal(loadStorage({ localStorageInit: { "bible-key-shortcuts": raw } }).appStorage.loadKeyShortcuts(), true, raw);
  }
});

test("keyShortcutAllowed: 설정이 켬이고 수식 키 없이 누른 키만 단축키로 받는다(ADR-091 §8)", () => {
  const h = loadStorage();
  const key = (over = {}) => ({ defaultPrevented: false, isComposing: false, keyCode: 32, ctrlKey: false, metaKey: false, altKey: false, ...over });
  assert.equal(h.appStorage.keyShortcutAllowed(key()), true);
  for (const over of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
    assert.equal(h.appStorage.keyShortcutAllowed(key(over)), false, JSON.stringify(over));
  }
  h.appStorage.saveKeyShortcuts(false);
  assert.equal(h.appStorage.keyShortcutAllowed(key()), false);
});

test("KEY_SHORTCUT_LIST: keyShortcutAllowed를 거치는 키가 목록의 gated 키와 같다(#1122)", () => {
  // 단축키를 더하는 사람이 설정 ⓘ의 목록도 고치게 한다. keyShortcutAllowed를 부르는 줄과 그 앞 두 줄에서 비교하는 e.key를 모은다
  const root = path.resolve(__dirname, "../../js");
  const files = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (ent.name !== "vendor") walk(p); } else if (p.endsWith(".js") && !p.endsWith("storage.js")) files.push(p);
    }
  };
  walk(root);
  // 부르는 곳마다 키를 하나 이상 찾아야 한다. 비교가 멀리 있거나 다른 방식(switch, includes)이면 실패해 사람이 보게 한다.
  // 부르는 곳의 수도 정확히 본다: 새로 부르는 곳이 생기면 이 시험과 목록을 함께 고친다
  const found = new Set();
  const sites = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      const call = line.match(/keyShortcutAllowed\((\w+)\)/);
      if (!call) return;
      const near = lines.slice(Math.max(0, i - 3), i + 1).join("\n");
      const keys = [...near.matchAll(new RegExp(`\\b${call[1]}\\.key\\s*[!=]==\\s*"([^"]+)"`, "g"))].map((m) => m[1]);
      sites.push(`${path.relative(root, file)}:${i + 1}`);
      assert.ok(keys.length > 0, `${path.relative(root, file)}:${i + 1}에서 비교하는 키를 찾지 못했다`);
      for (const k of keys) found.add(k);
    });
  }
  const list = loadStorage().appStorage.KEY_SHORTCUT_LIST;
  assert.deepEqual(sites.map((s) => s.split(":")[0]).sort(), ["app.js", "app/search.js"], sites.join(", "));
  assert.deepEqual([...found].sort(), [...list.filter((k) => k.gated).map((k) => k.key)].sort());
  // 스위치와 상관없는 키도 코드에 있다: Delete는 search.js `deleteClearsAll`
  const search = fs.readFileSync(path.join(root, "app/search.js"), "utf8");
  for (const k of list.filter((x) => !x.gated)) assert.match(search, new RegExp(`e\\.key !== "${k.key}"`), k.key);
  for (const k of list) assert.ok(k.label && k.action, JSON.stringify(k));
});

test("saveKeyShortcuts: 기기마다 따로라 동기화를 부르지 않는다(사용자 결정 2026-12-23)", () => {
  const h = loadStorage();
  h.appStorage.saveKeyShortcuts(false);
  h.appStorage.saveKeyShortcuts(true);
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, []);
  assert.equal(h.driveSync._calls.scheduleUpload, 0);
});

// 「디버그 모드」(ADR-077 §1): the host decides the default, and the window's events carry a change to the other modules.
function loadDebugStorage({ host = "bible.anglican.kr", localStorageInit = {}, localStorageThrowOn = null } = {}) {
  const h = loadStorage({ localStorageInit, localStorageThrowOn });
  const listeners = {};
  h.ctx.location = { hostname: host };
  h.ctx.appHelpers = { isDevHost: (name) => ["dev.anglican.kr", "localhost", "127.0.0.1"].includes(name) };
  h.ctx.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
  h.ctx.addEventListener = (type, fn) => { (listeners[type] ??= []).push(fn); };
  h.ctx.dispatchEvent = (e) => { for (const fn of listeners[e.type] ?? []) fn(e); return true; };
  return { ...h, fire: (type, e) => { for (const fn of listeners[type] ?? []) fn(e); } };
}

test("loadDebug: 저장값이 없으면 dev 호스트는 켬, 운영은 끔이고, 저장값이 있으면 그것을 따른다(ADR-077 §1)", () => {
  assert.equal(loadDebugStorage().appStorage.loadDebug(), false);
  for (const host of ["dev.anglican.kr", "localhost", "127.0.0.1"]) {
    assert.equal(loadDebugStorage({ host }).appStorage.loadDebug(), true, host);
  }
  assert.equal(loadDebugStorage({ localStorageInit: { "bible-debug": "1" } }).appStorage.loadDebug(), true);
  assert.equal(loadDebugStorage({ host: "dev.anglican.kr", localStorageInit: { "bible-debug": "0" } }).appStorage.loadDebug(), false);
});

test("loadDebug: 저장소를 읽지 못하면 끔이다", () => {
  const h = loadDebugStorage({ host: "dev.anglican.kr" });
  h.localStorage.getItem = () => { throw new Error("SecurityError"); };
  assert.equal(h.appStorage.loadDebug(), false);
});

test("saveDebug: 켬과 끔을 둘 다 저장하고 이 탭에 알리며, 기기마다 따로라 동기화를 부르지 않는다(ADR-077 §1)", () => {
  const h = loadDebugStorage({ host: "dev.anglican.kr" });
  const seen = [];
  h.appStorage.watchDebug((on) => seen.push(on));
  h.appStorage.saveDebug(false);
  assert.equal(h.localStorage._raw["bible-debug"], "0", "dev의 기본값이 켬이라 끔도 저장한다");
  assert.equal(h.appStorage.loadDebug(), false);
  h.appStorage.saveDebug(true);
  assert.equal(h.localStorage._raw["bible-debug"], "1");
  assert.deepEqual(seen, [false, true]);
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, []);
  assert.equal(h.driveSync._calls.scheduleUpload, 0);
});

test("saveDebug: 저장이 거절되어도 이 탭의 듣는 쪽에는 알린다", () => {
  const h = loadDebugStorage({ localStorageThrowOn: new Set(["bible-debug"]) });
  const seen = [];
  h.appStorage.watchDebug((on) => seen.push(on));
  h.appStorage.saveDebug(true);
  assert.deepEqual(seen, [true]);
});

test("watchDebug: 다른 탭이 「디버그 모드」를 바꾸거나 저장소를 비우면 부르고, 다른 키는 듣지 않는다", () => {
  const h = loadDebugStorage();
  const seen = [];
  h.appStorage.watchDebug((on) => seen.push(on));
  h.localStorage._raw["bible-debug"] = "1";
  h.fire("storage", { key: "bible-debug" });
  h.fire("storage", { key: "bible-auto-update" });
  delete h.localStorage._raw["bible-debug"];
  h.fire("storage", { key: null });
  assert.deepEqual(seen, [true, false]);
});

test("saveSunsetPlace: 소수 첫째 자리로 줄여 저장한다(ADR-074 §4)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadSunsetPlace(), null, "처음에는 꺼져 있다");
  h.appStorage.saveSunsetPlace({ lat: 37.5665, lon: 126.978, zone: "Asia/Seoul" });
  assert.equal(h.localStorage.getItem("bible-sunset-place"), '{"lat":37.6,"lon":127,"zone":"Asia/Seoul"}');
  assert.equal(JSON.stringify(h.appStorage.loadSunsetPlace()), '{"lat":37.6,"lon":127,"zone":"Asia/Seoul"}');
});

test("saveSunsetPlace: 줄인 위치만 동기화하고, 끄면 false를 보낸다(ADR-112 §1, §3)", () => {
  const h = loadStorage();
  h.appStorage.saveSunsetPlace({ lat: 37.5665, lon: 126.978, zone: "Asia/Seoul", accuracy: 12 });
  h.appStorage.saveSunsetPlace(null);
  assert.equal(JSON.stringify(h.syncStoreV2._calls.saveSetting), JSON.stringify([
    { key: "sunsetPlace", val: { lat: 37.6, lon: 127, zone: "Asia/Seoul" } }, { key: "sunsetPlace", val: false },
  ]));
  assert.equal(h.driveSync._calls.scheduleUpload, 2);
});

test("saveSunsetPlace: 기기의 저장소가 거절하면 동기화하지 않는다", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  h.appStorage.saveSunsetPlace({ lat: 37.6, lon: 127, zone: "Asia/Seoul" });
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, []);
});

test("saveSunsetPlace(null)은 키를 지운다", () => {
  const h = loadStorage({ localStorageInit: { "bible-sunset-place": '{"lat":37.6,"lon":127,"zone":"Asia/Seoul"}' } });
  h.appStorage.saveSunsetPlace(null);
  assert.equal(h.localStorage.getItem("bible-sunset-place"), null);
  assert.equal(h.appStorage.loadSunsetPlace(), null);
});

test("loadSunsetPlace: 깨진 값은 null", () => {
  for (const raw of ["x", "{}", "null", "false", '{"lat":95,"lon":0,"zone":"Z"}', '{"lat":0,"lon":181,"zone":"Z"}', '{"lat":37.6,"lon":127,"zone":""}',
    '{"lat":"37","lon":127,"zone":"Z"}', '{"lat":37.6,"lon":127}']) {
    assert.equal(loadStorage({ localStorageInit: { "bible-sunset-place": raw } }).appStorage.loadSunsetPlace(), null, raw);
  }
});

test("loadSunsetPlace/saveSunsetPlace: localStorage가 예외를 내면 꺼진 것으로 읽고, 저장은 예외 없이 넘어간다", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.equal(h.appStorage.loadSunsetPlace(), null);
  h.appStorage.saveSunsetPlace({ lat: 37.6, lon: 127, zone: "Asia/Seoul" });
  h.appStorage.saveSunsetPlace(null);
});

test("loadAutoUpdate/saveAutoUpdate: localStorage가 예외를 내면 켬으로 읽고, 저장은 예외 없이 넘어간다", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.doesNotThrow(() => h.appStorage.saveAutoUpdate(false));
  h.localStorage.getItem = () => { throw new Error("SecurityError"); };
  h.localStorage.removeItem = () => { throw new Error("SecurityError"); };
  assert.doesNotThrow(() => h.appStorage.saveAutoUpdate(true));
  assert.equal(h.appStorage.loadAutoUpdate(), true);
});

test("loadKeepAwakeMinutes/saveKeepAwakeMinutes: localStorage가 예외를 내면 끔(0)으로 읽고, 저장은 예외 없이 넘어간다", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.doesNotThrow(() => h.appStorage.saveKeepAwakeMinutes(30));
  h.localStorage.getItem = () => { throw new Error("SecurityError"); };
  assert.equal(h.appStorage.loadKeepAwakeMinutes(), 0);
});

test("loadCalendarLastView/saveCalendarLastView: 마지막 캘린더 보기의 주소를 기억하고, 캘린더 주소가 아니면 없는 것으로 읽는다(ADR-038 §1)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadCalendarLastView(), null);
  h.appStorage.saveCalendarLastView("/calendar/2026-12");
  assert.equal(h.appStorage.loadCalendarLastView(), "/calendar/2026-12");
  assert.equal(h.localStorage.getItem("bible-calendar-last-view"), "/calendar/2026-12");
  h.appStorage.saveCalendarLastView("/calendar");
  assert.equal(h.appStorage.loadCalendarLastView(), "/calendar");
  const read = (/** @type {string} */ raw) => loadStorage({ localStorageInit: { "bible-calendar-last-view": raw } }).appStorage.loadCalendarLastView();
  assert.equal(read("/calendar/list"), "/calendar/list");
  for (const bad of ["", "/lectionary/2026-12-25", "/calendarx", "//example.com/calendar", "calendar/2026-12"]) {
    assert.equal(read(bad), null, bad);
  }
  // 읽기와 쓰기에 실패해도 던지지 않는다(사생활 보호 모드, 저장 공간 부족)
  const failing = loadStorage({ localStorageThrowOn: new Set(["bible-calendar-last-view"]) });
  assert.equal(failing.appStorage.loadCalendarLastView(), null);
  assert.doesNotThrow(() => failing.appStorage.saveCalendarLastView("/calendar/2026-12"));
});

test("없앤 두 설정(ADR-090 §4, §8): 읽고 쓰는 함수가 없고, 기기에 남은 값은 지우지 않는다", () => {
  const h = loadStorage({ localStorageInit: { "bible-start-page": "lectionary", "bible-startup": "resume" } });
  for (const name of ["START_PAGES", "loadStartPage", "saveStartPage", "loadStartupBehavior", "saveStartupBehavior"]) {
    assert.equal(name in h.appStorage, false, name);
  }
  assert.equal(h.localStorage.getItem("bible-start-page"), "lectionary");
  assert.equal(h.localStorage.getItem("bible-startup"), "resume");
});

test("saveFontChoice: 두 글꼴은 기기의 키에만 두고 동기화 문서에 쓰지 않는다(ADR-101 §8)", () => {
  const h = loadStorage();
  h.ctx.fontCatalog = { keys: { ui: "bible-ui-font", body: "bible-body-font" } };
  h.appStorage.saveFontChoice("ui", "suit");
  h.appStorage.saveFontChoice("body", "maruburi");
  assert.equal(h.localStorage.getItem("bible-ui-font"), "suit");
  assert.equal(h.localStorage.getItem("bible-body-font"), "maruburi");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, []);
  assert.equal(h.driveSync._calls.scheduleUpload, 0);
  const failing = loadStorage({ localStorageThrowOn: "all" });
  failing.ctx.fontCatalog = h.ctx.fontCatalog;
  assert.doesNotThrow(() => failing.appStorage.saveFontChoice("ui", "suit"));
});

test("loadOfficeCanticles/saveOfficeCanticles: 처음에는 인쇄된 송가, 모르는 값도 인쇄된 송가이고, 저장하면 동기화에 알린다(ADR-059 §1)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadOfficeCanticles(), "printed");
  h.appStorage.saveOfficeCanticles("weekly");
  assert.equal(h.appStorage.loadOfficeCanticles(), "weekly");
  assert.equal(h.localStorage.getItem("bible-office-canticles"), "weekly");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, [{ key: "officeCanticles", val: "weekly" }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 1);
  for (const raw of ["true", "constructor", ""]) {
    assert.equal(loadStorage({ localStorageInit: { "bible-office-canticles": raw } }).appStorage.loadOfficeCanticles(), "printed", raw);
  }
});

test("loadEucharistBodyOn: 주일과 성탄대축일은 설정과 상관없이 예식문이고, 그 밖의 날은 설정이다(ADR-093 §6)", () => {
  const off = loadStorage({ localStorageInit: { "bible-office-body": "readings" } }).appStorage;
  // 2026-12-27 주일(성탄 1주일), 2027-03-21 주일(성지주일), 2026-12-25 금요일(성탄대축일), 2033-12-25 주일
  for (const date of ["2026-12-27", "2027-03-21", "2026-12-25", "2033-12-25"]) {
    assert.equal(off.isRiteAlwaysDay(date), true, date);
    assert.equal(off.loadEucharistBodyOn(date), "rite", date);
  }
  // 평일, 주중의 대축일(2027-01-06 주의 공현, 수요일), 성 토요일(2027-03-27), 성탄 전날
  for (const date of ["2026-12-23", "2027-01-06", "2027-03-27", "2026-12-24"]) {
    assert.equal(off.isRiteAlwaysDay(date), false, date);
    assert.equal(off.loadEucharistBodyOn(date), "readings", date);
  }
  // 설정이 켜져 있으면 평일도 예식문이다. 날짜가 형식에 맞지 않으면 설정이다
  assert.equal(loadStorage().appStorage.loadEucharistBodyOn("2026-12-23"), "rite");
  assert.equal(off.loadEucharistBodyOn("2026-12-2"), "readings");
  assert.equal(off.isRiteAlwaysDay(""), false);
});

test("loadOfficeBody/saveOfficeBody: 설정 「전례/예식문 보기」는 처음에 켬(예식문 전체)이고, 저장된 「독서만」은 꺼진 채다(ADR-086 §1)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadOfficeBody(), "rite");
  // 운영에서 「성무일과」를 「독서만」으로 직접 고른 사람
  assert.equal(loadStorage({ localStorageInit: { "bible-office-body": "readings" } }).appStorage.loadOfficeBody(), "readings");
  h.appStorage.saveOfficeBody("readings");
  assert.equal(h.appStorage.loadOfficeBody(), "readings");
  assert.equal(h.localStorage.getItem("bible-office-body"), "readings");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, [{ key: "officeBody", val: "readings" }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 1);
  // 모르는 값은 처음 값과 같다
  assert.equal(loadStorage({ localStorageInit: { "bible-office-body": "compline" } }).appStorage.loadOfficeBody(), "rite");
  assert.equal(loadStorage({ localStorageInit: { "bible-office-body": "constructor" } }).appStorage.loadOfficeBody(), "rite");
  assert.deepEqual(Object.keys(h.appStorage.OFFICE_BODIES), ["readings", "rite"]);
  // 감사성찬례의 따로 된 설정은 없앴다(dev에만 나갔다)
  for (const gone of ["loadEucharistBody", "saveEucharistBody", "EUCHARIST_BODIES"]) assert.equal(h.appStorage[gone], undefined, gone);
  assert.equal(loadStorage({ localStorageInit: { "bible-eucharist-body": "readings" } }).appStorage.loadOfficeBody(), "rite");
});

test("loadLectionaryAltShow/saveLectionaryAltShow: 처음에는 숨기고, 동기화가 쓰는 true/false도 읽는다(ADR-041 §4)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadLectionaryAltShow(), false);
  h.appStorage.saveLectionaryAltShow(true);
  assert.equal(h.appStorage.loadLectionaryAltShow(), true);
  assert.equal(h.localStorage.getItem("bible-lectionary-alt-show"), "1");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, [{ key: "lectionaryAltShow", val: true }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 1);
  h.appStorage.saveLectionaryAltShow(false);
  assert.equal(h.appStorage.loadLectionaryAltShow(), false);
  assert.equal(loadStorage({ localStorageInit: { "bible-lectionary-alt-show": "true" } }).appStorage.loadLectionaryAltShow(), true);
  assert.equal(loadStorage({ localStorageInit: { "bible-lectionary-alt-show": "false" } }).appStorage.loadLectionaryAltShow(), false);
});

test("loadBaptismalSaint/saveBaptismalSaint: 처음에는 빈 문자열이고, 고르면 성인 식별자를, 해제하면 빈 문자열을 저장하고 동기화한다(ADR-041 §5, §8)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadBaptismalSaint(), "");
  h.appStorage.saveBaptismalSaint("vmbkfb");
  assert.equal(h.appStorage.loadBaptismalSaint(), "vmbkfb");
  assert.equal(h.localStorage.getItem("bible-baptismal-saint"), "vmbkfb");
  h.appStorage.saveBaptismalSaint("");
  assert.equal(h.appStorage.loadBaptismalSaint(), "");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, [{ key: "baptismalSaint", val: "vmbkfb" }, { key: "baptismalSaint", val: "" }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 2);
});

test("loadParish/saveParish: 처음에는 빈 문자열이고, 고르면 식별자를, 해제하면 빈 문자열을 저장하고 동기화한다(ADR-041 §6, §8)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadParish(), "");
  h.appStorage.saveParish("jqdnsv");
  assert.equal(h.appStorage.loadParish(), "jqdnsv");
  assert.equal(h.localStorage.getItem("bible-parish"), "jqdnsv");
  h.appStorage.saveParish("");
  assert.equal(h.appStorage.loadParish(), "");
  // 해제를 `null`이 아니라 빈 문자열로 보내야 다른 기기의 값도 지워진다
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, [{ key: "parish", val: "jqdnsv" }, { key: "parish", val: "" }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 2);
  assert.equal(loadStorage({ localStorageInit: { "bible-parish": "2345e6" } }).appStorage.loadParish(), "2345e6");
});

test("loadLectionaryTrack: 1 · 2 가 아닌 값 · 이 PR 의 옛 전례년별 표 · 읽기 실패는 null(뷰가 1 을 기본으로 삼는다)", () => {
  const read = (/** @type {string} */ raw) => loadStorage({ localStorageInit: { "bible-lectionary-track": raw } }).appStorage.loadLectionaryTrack();
  assert.equal(read("3"), null);
  assert.equal(read("0"), null);
  assert.equal(read(""), null);
  assert.equal(read("not json"), null);
  assert.equal(read(JSON.stringify({ "2026": 2 })), null);   // 옛 형식 — 숫자가 아니다
  assert.equal(read("1"), 1);
  const failing = loadStorage({ localStorageThrowOn: new Set(["bible-lectionary-track"]) });
  assert.equal(failing.appStorage.loadLectionaryTrack(), null);
});

test("saveLectionaryTrack: 1 · 2 가 아니면 저장하지 않고, 쓰기 실패는 삼킨다", () => {
  const h = loadStorage({ localStorageInit: { "bible-lectionary-track": "2" } });
  h.appStorage.saveLectionaryTrack(/** @type {any} */ (3));
  assert.equal(h.appStorage.loadLectionaryTrack(), 2);   // 그대로
  const failing = loadStorage({ localStorageThrowOn: new Set(["bible-lectionary-track"]) });
  assert.doesNotThrow(() => failing.appStorage.saveLectionaryTrack(2));
  assert.equal(failing.appStorage.loadLectionaryTrack(), null);   // 쓰지 못했으니 기억도 없다
});

test("loadSearchHistory: returns [] when storage is empty", () => {
  const h = loadStorage();
  assert.deepEqual(rehydrate(h.appStorage.loadSearchHistory()), []);
});

test("loadSearchHistory: returns [] for malformed JSON", () => {
  const h = loadStorage({ localStorageInit: { "bible-search-history": "not json" } });
  assert.deepEqual(rehydrate(h.appStorage.loadSearchHistory()), []);
});

test("loadSearchHistory: returns [] for non-array JSON", () => {
  const h = loadStorage({ localStorageInit: { "bible-search-history": JSON.stringify({ foo: 1 }) } });
  assert.deepEqual(rehydrate(h.appStorage.loadSearchHistory()), []);
});

test("loadSearchHistory: filters non-string and empty entries", () => {
  const h = loadStorage({
    localStorageInit: { "bible-search-history": JSON.stringify(["사랑", null, "", 42, "은혜"]) },
  });
  assert.deepEqual(rehydrate(h.appStorage.loadSearchHistory()), ["사랑", "은혜"]);
});

test("loadSearchHistory: caps at SEARCH_HISTORY_MAX (30)", () => {
  const big = Array.from({ length: 50 }, (_, i) => `q${i}`);
  const h = loadStorage({ localStorageInit: { "bible-search-history": JSON.stringify(big) } });
  const list = rehydrate(h.appStorage.loadSearchHistory());
  assert.equal(list.length, 30);
  assert.equal(list[0], "q0");
  assert.equal(list[29], "q29");
});

test("pushSearchHistory: empty query is a no-op", () => {
  const h = loadStorage();
  const list = rehydrate(h.appStorage.pushSearchHistory("   "));
  assert.deepEqual(list, []);
  assert.equal(h.localStorage.getItem("bible-search-history"), null);
});

test("pushSearchHistory: prepends new entry", () => {
  const h = loadStorage();
  h.appStorage.pushSearchHistory("사랑");
  h.appStorage.pushSearchHistory("은혜");
  assert.deepEqual(rehydrate(h.appStorage.loadSearchHistory()), ["은혜", "사랑"]);
});

test("pushSearchHistory: dedupes and moves to top (LRU)", () => {
  const h = loadStorage();
  h.appStorage.pushSearchHistory("사랑");
  h.appStorage.pushSearchHistory("은혜");
  h.appStorage.pushSearchHistory("진리");
  h.appStorage.pushSearchHistory("사랑");
  assert.deepEqual(rehydrate(h.appStorage.loadSearchHistory()), ["사랑", "진리", "은혜"]);
});

test("pushSearchHistory: dedupe matches after whitespace normalization", () => {
  const h = loadStorage();
  h.appStorage.pushSearchHistory("사랑 in:요한");
  h.appStorage.pushSearchHistory("  사랑   in:요한  ");
  assert.deepEqual(rehydrate(h.appStorage.loadSearchHistory()), ["사랑 in:요한"]);
});

test("pushSearchHistory: enforces max of 30 entries", () => {
  const h = loadStorage();
  for (let i = 1; i <= 35; i++) h.appStorage.pushSearchHistory(`q${i}`);
  const list = rehydrate(h.appStorage.loadSearchHistory());
  assert.equal(list.length, 30);
  assert.equal(list[0], "q35");
  assert.equal(list[29], "q6");
  assert.ok(!list.includes("q1"), "oldest entry should be evicted");
  assert.ok(!list.includes("q5"), "fifth-oldest entry should be evicted");
});

test("pushSearchHistory: returns the new list", () => {
  const h = loadStorage();
  const list = rehydrate(h.appStorage.pushSearchHistory("사랑"));
  assert.deepEqual(list, ["사랑"]);
});

test("removeSearchHistory: removes a single matching entry", () => {
  const h = loadStorage();
  h.appStorage.pushSearchHistory("사랑");
  h.appStorage.pushSearchHistory("은혜");
  h.appStorage.pushSearchHistory("진리");
  const list = rehydrate(h.appStorage.removeSearchHistory("은혜"));
  assert.deepEqual(list, ["진리", "사랑"]);
});

test("removeSearchHistory: matches after normalization", () => {
  const h = loadStorage();
  h.appStorage.pushSearchHistory("사랑 in:요한");
  const list = rehydrate(h.appStorage.removeSearchHistory("  사랑   in:요한 "));
  assert.deepEqual(list, []);
});

test("removeSearchHistory: missing entry leaves list unchanged", () => {
  const h = loadStorage();
  h.appStorage.pushSearchHistory("사랑");
  const list = rehydrate(h.appStorage.removeSearchHistory("없는키워드"));
  assert.deepEqual(list, ["사랑"]);
});

test("clearSearchHistory: empties storage", () => {
  const h = loadStorage();
  h.appStorage.pushSearchHistory("사랑");
  h.appStorage.pushSearchHistory("은혜");
  assert.notEqual(h.localStorage._raw["bible-search-history"], undefined);
  const list = rehydrate(h.appStorage.clearSearchHistory());
  assert.deepEqual(list, []);
  assert.equal(h.localStorage._raw["bible-search-history"], undefined);
});

test("search history: persists across reloads via localStorage", () => {
  const h1 = loadStorage();
  h1.appStorage.pushSearchHistory("사랑");
  h1.appStorage.pushSearchHistory("은혜");
  const h2 = loadStorage({ localStorageInit: h1.localStorage._raw });
  assert.deepEqual(rehydrate(h2.appStorage.loadSearchHistory()), ["은혜", "사랑"]);
});

test("search history: persists 30 entries across reloads", () => {
  const h1 = loadStorage();
  for (let i = 1; i <= 30; i++) h1.appStorage.pushSearchHistory(`q${i}`);
  const h2 = loadStorage({ localStorageInit: h1.localStorage._raw });
  const list = rehydrate(h2.appStorage.loadSearchHistory());
  assert.equal(list.length, 30);
  assert.equal(list[0], "q30");
  assert.equal(list[29], "q1");
});

// ── search history: timestamps (ADR-014 개정 2026-06-07) ──

test("pushSearchHistory: records a numeric timestamp per entry", () => {
  const h = loadStorage();
  const before = Date.now();
  h.appStorage.pushSearchHistory("사랑");
  const after = Date.now();
  const entries = rehydrate(h.appStorage.loadSearchHistoryEntries());
  assert.equal(entries.length, 1);
  assert.equal(entries[0].q, "사랑");
  assert.equal(typeof entries[0].ts, "number");
  assert.ok(entries[0].ts >= before && entries[0].ts <= after);
});

test("loadSearchHistoryEntries: migrates legacy string[] with ts:null", () => {
  const h = loadStorage({
    localStorageInit: { "bible-search-history": JSON.stringify(["사랑", "은혜"]) },
  });
  const entries = rehydrate(h.appStorage.loadSearchHistoryEntries());
  assert.deepEqual(entries, [
    { q: "사랑", ts: null },
    { q: "은혜", ts: null },
  ]);
});

test("loadSearchHistoryEntries: preserves stored object entries + drops invalid", () => {
  const raw = [
    { q: "사랑", ts: 1717000000000 },
    { q: "", ts: 123 },        // empty query → dropped
    { ts: 5 },                  // no q → dropped
    "은혜",                     // legacy string → ts null
    42,                          // not string/object → dropped
  ];
  const h = loadStorage({ localStorageInit: { "bible-search-history": JSON.stringify(raw) } });
  const entries = rehydrate(h.appStorage.loadSearchHistoryEntries());
  assert.deepEqual(entries, [
    { q: "사랑", ts: 1717000000000 },
    { q: "은혜", ts: null },
  ]);
});

test("loadSearchHistory: still returns string[] from timestamped storage", () => {
  const h = loadStorage();
  h.appStorage.pushSearchHistory("사랑");
  h.appStorage.pushSearchHistory("은혜");
  assert.deepEqual(rehydrate(h.appStorage.loadSearchHistory()), ["은혜", "사랑"]);
});

test("removeSearchHistory: keeps timestamps on the remaining entries", () => {
  const h = loadStorage();
  h.appStorage.pushSearchHistory("사랑");
  h.appStorage.pushSearchHistory("은혜");
  h.appStorage.removeSearchHistory("사랑");
  const entries = rehydrate(h.appStorage.loadSearchHistoryEntries());
  assert.equal(entries.length, 1);
  assert.equal(entries[0].q, "은혜");
  assert.equal(typeof entries[0].ts, "number");
});

// ── reading position ─────────────────────────────────────────────────────────

test("saveReadingPosition: writes JSON to bible-last-read", () => {
  const h = loadStorage();
  h.appStorage.saveReadingPosition("gen", 1, 3);
  assert.deepEqual(JSON.parse(h.localStorage._raw["bible-last-read"]),
    { bookId: "gen", chapter: 1, verse: 3 });
});

test("saveReadingPosition: verse defaults to null when omitted", () => {
  const h = loadStorage();
  h.appStorage.saveReadingPosition("ps", 23);
  assert.deepEqual(JSON.parse(h.localStorage._raw["bible-last-read"]),
    { bookId: "ps", chapter: 23, verse: null });
});

test("saveReadingPosition: notifies syncStoreV2.saveLastRead and tells driveSync the position was saved, without asking for a sync", () => {
  const h = loadStorage();
  h.appStorage.saveReadingPosition("gen", 2, 5);
  assert.equal(h.syncStoreV2._calls.saveLastRead.length, 1);
  assert.deepEqual(rehydrate(h.syncStoreV2._calls.saveLastRead[0]),
    { bookId: "gen", chapter: 2, verse: 5 });
  // 읽던 위치는 읽기를 멈추고 10초 뒤에 동기화한다. 그 시각은 drive-sync.js가 잰다(ADR-079 §1)
  assert.equal(h.driveSync._calls.scheduleUpload, 0);
  assert.equal(h.driveSync._calls.positionSaved, 1);
});

test("saveReadingPosition: the same position again does not tell driveSync (no sync for nothing new)", () => {
  const h = loadStorage();
  h.appStorage.saveReadingPosition("gen", 2, 5);
  h.appStorage.saveReadingPosition("gen", 2, 5);
  assert.equal(h.driveSync._calls.positionSaved, 1);
  h.appStorage.saveReadingPosition("gen", 2, 6);
  assert.equal(h.driveSync._calls.positionSaved, 2);
});

test("saveReadingPosition: works without syncStoreV2 / driveSync (no throw)", () => {
  const h = loadStorage({ withSyncStoreV2: false, withDriveSync: false });
  h.appStorage.saveReadingPosition("gen", 1);
  assert.deepEqual(JSON.parse(h.localStorage._raw["bible-last-read"]),
    { bookId: "gen", chapter: 1, verse: null });
});

test("saveReadingPosition: swallows localStorage errors", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  // Must not throw; sync side-effects also intercepted before the throw so
  // syncStoreV2.saveLastRead won't run (writes happen first).
  assert.doesNotThrow(() => h.appStorage.saveReadingPosition("gen", 1, 1));
  assert.equal(h.localStorage._raw["bible-last-read"], undefined);
});

test("loadReadingPosition: returns null when storage is empty", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadReadingPosition(), null);
});

test("loadReadingPosition: returns parsed value", () => {
  const h = loadStorage({
    localStorageInit: { "bible-last-read": JSON.stringify({ bookId: "ps", chapter: 23, verse: 1 }) },
  });
  assert.deepEqual(rehydrate(h.appStorage.loadReadingPosition()),
    { bookId: "ps", chapter: 23, verse: 1 });
});

test("loadReadingPosition: returns null on malformed JSON", () => {
  const h = loadStorage({ localStorageInit: { "bible-last-read": "{not json" } });
  assert.equal(h.appStorage.loadReadingPosition(), null);
});

test("clearReadingPosition: removes the key", () => {
  const h = loadStorage({ localStorageInit: { "bible-last-read": "{}" } });
  h.appStorage.clearReadingPosition();
  assert.equal(h.localStorage._raw["bible-last-read"], undefined);
});

// 다른 탭이 다른 계정으로 로그인한 뒤 다시 불러오기 전의 페이지는 계정 데이터를 쓰지 않는다(ADR-082 §2). 읽던 위치는 이
// 파일이 직접 쓰므로 동기화 저장소의 막기가 닿지 않는다.
test("saveReadingPosition: 다른 탭이 다른 계정으로 로그인한 뒤에는 읽던 위치를 덮지 않는다", () => {
  const A = "a".repeat(32), B = "b".repeat(32);
  const tab1 = loadAccounts({ locks: true, initialStorage: {
    "bible-sync-account": JSON.stringify({ hash: A }),
    "bible-sync-meta": JSON.stringify({ schemaVersion: 2, deviceId: "dev-A" }),
    "bible-last-read": JSON.stringify({ bookId: "gen", chapter: 1, verse: null }),
  } });
  const tab2 = loadAccounts({ shareWith: tab1 });   // 다른 탭에서 창세기 50장을 읽는 중
  tab2.ctx.parseFloat = parseFloat;
  vm.runInContext(APP_SOURCE, tab2.ctx, { filename: "storage.js" });
  assert.equal(tab1.accounts.settle(B), "adopted");
  // 둘째 탭의 스크롤이 다시 불러오기 전에 멈춘다.
  tab2.ctx.appStorage.saveReadingPosition("gen", 50, 3);
  assert.deepEqual(JSON.parse(tab2.localStorage.getItem("bible-last-read")), { bookId: "gen", chapter: 1, verse: null });
  // 다시 불러온 페이지는 쓴다.
  const tab3 = loadAccounts({ shareWith: tab1 });
  tab3.ctx.parseFloat = parseFloat;
  vm.runInContext(APP_SOURCE, tab3.ctx, { filename: "storage.js" });
  tab3.ctx.appStorage.saveReadingPosition("ps", 23, 1);
  assert.deepEqual(JSON.parse(tab3.localStorage.getItem("bible-last-read")), { bookId: "ps", chapter: 23, verse: 1 });
});

test("계정 데이터를 쓰지 못하는 페이지: 읽던 위치 지우기와 옛 북마크 고쳐 쓰기도 하지 않는다", () => {
  const position = JSON.stringify({ bookId: "gen", chapter: 1, verse: null });
  const tree = JSON.stringify([{ type: "bookmark", id: "c", bookId: "matt", chapter: 10, verseSpec: "35a", label: "마태 10:35a" }]);
  const h = loadStorage({ localStorageInit: { "bible-last-read": position, "bible-bookmarks": tree } });
  h.ctx.syncAccounts = { writable: () => false };
  h.syncStoreV2.loadLocal = () => ({ bookmarks: { items: {} } });
  h.appStorage.clearReadingPosition();
  h.appStorage.rewriteBookmarks((bm) => { bm.verseSpec = "35"; return true; });
  h.appStorage.saveReadingPosition("ps", 23, 1);
  assert.equal(h.localStorage._raw["bible-last-read"], position);
  assert.equal(h.localStorage._raw["bible-bookmarks"], tree);
  // 쓸 수 있게 되면(다시 불러온 페이지) 그대로 한다.
  h.ctx.syncAccounts = { writable: () => true };
  h.appStorage.clearReadingPosition();
  assert.equal(h.localStorage._raw["bible-last-read"], undefined);
});

// ── audio time ───────────────────────────────────────────────────────────────

test("saveAudioTime: writes {bookId, chapter, time}", () => {
  const h = loadStorage();
  h.appStorage.saveAudioTime("gen", 3, 42.5);
  assert.deepEqual(JSON.parse(h.localStorage._raw["bible-audio-pos"]),
    { bookId: "gen", chapter: 3, time: 42.5 });
});

test("saveAudioTime: swallows localStorage errors", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.doesNotThrow(() => h.appStorage.saveAudioTime("gen", 1, 5));
});

test("saveAudioTime: does NOT notify sync layer (audio is local-only)", () => {
  const h = loadStorage();
  h.appStorage.saveAudioTime("gen", 1, 10);
  assert.equal(h.syncStoreV2._calls.saveSetting.length, 0);
  assert.equal(h.driveSync._calls.scheduleUpload, 0);
});

test("loadAudioTime: returns time when bookId+chapter match and time>0", () => {
  const h = loadStorage({
    localStorageInit: { "bible-audio-pos": JSON.stringify({ bookId: "gen", chapter: 3, time: 42.5 }) },
  });
  assert.equal(h.appStorage.loadAudioTime("gen", 3), 42.5);
});

test("loadAudioTime: returns null when bookId mismatches", () => {
  const h = loadStorage({
    localStorageInit: { "bible-audio-pos": JSON.stringify({ bookId: "gen", chapter: 3, time: 42 }) },
  });
  assert.equal(h.appStorage.loadAudioTime("ex", 3), null);
});

test("loadAudioTime: returns null when chapter mismatches", () => {
  const h = loadStorage({
    localStorageInit: { "bible-audio-pos": JSON.stringify({ bookId: "gen", chapter: 3, time: 42 }) },
  });
  assert.equal(h.appStorage.loadAudioTime("gen", 4), null);
});

test("loadAudioTime: returns null when time<=0", () => {
  const h = loadStorage({
    localStorageInit: { "bible-audio-pos": JSON.stringify({ bookId: "gen", chapter: 3, time: 0 }) },
  });
  assert.equal(h.appStorage.loadAudioTime("gen", 3), null);
});

test("loadAudioTime: returns null on missing storage", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadAudioTime("gen", 1), null);
});

test("loadAudioTime: returns null on malformed JSON", () => {
  const h = loadStorage({ localStorageInit: { "bible-audio-pos": "garbage" } });
  assert.equal(h.appStorage.loadAudioTime("gen", 1), null);
});

test("clearAudioTime: removes the key", () => {
  const h = loadStorage({ localStorageInit: { "bible-audio-pos": "{}" } });
  h.appStorage.clearAudioTime();
  assert.equal(h.localStorage._raw["bible-audio-pos"], undefined);
});

// ── cite/note visibility (ADR-022) ───────────────────────────────────────────

test("loadCiteShow: defaults to true when unset", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadCiteShow(), true);
});

test("loadCiteShow: reads '1' as true and '0' as false (save format)", () => {
  const hOn  = loadStorage({ localStorageInit: { "bible-cite-show": "1" } });
  const hOff = loadStorage({ localStorageInit: { "bible-cite-show": "0" } });
  assert.equal(hOn.appStorage.loadCiteShow(), true);
  assert.equal(hOff.appStorage.loadCiteShow(), false);
});

// Sync's applyToLegacyKeys writes JSON.stringify(boolean), producing
// "true"/"false". Without this tolerance, citeShow appears to reset on the
// next cold start whenever Drive sync has run.
test("loadCiteShow: reads 'true'/'false' written by sync applyToLegacyKeys", () => {
  const hOn  = loadStorage({ localStorageInit: { "bible-cite-show": "true" } });
  const hOff = loadStorage({ localStorageInit: { "bible-cite-show": "false" } });
  assert.equal(hOn.appStorage.loadCiteShow(), true);
  assert.equal(hOff.appStorage.loadCiteShow(), false);
});

test("saveCiteShow: writes '1'/'0' and notifies sync + drive", () => {
  const h = loadStorage();
  h.appStorage.saveCiteShow(false);
  assert.equal(h.localStorage._raw["bible-cite-show"], "0");
  h.appStorage.saveCiteShow(true);
  assert.equal(h.localStorage._raw["bible-cite-show"], "1");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting,
    [{ key: "citeShow", val: false }, { key: "citeShow", val: true }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 2);
});

test("saveCiteShow: swallows localStorage errors", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.doesNotThrow(() => h.appStorage.saveCiteShow(false));
});

// ── audio player visibility ──────────────────────────────────────────────────

test("loadAudioShow: defaults to true when unset", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadAudioShow(), true);
});

test("loadAudioShow: reads '1' as true and '0' as false (save format)", () => {
  const hOn  = loadStorage({ localStorageInit: { "bible-audio-show": "1" } });
  const hOff = loadStorage({ localStorageInit: { "bible-audio-show": "0" } });
  assert.equal(hOn.appStorage.loadAudioShow(), true);
  assert.equal(hOff.appStorage.loadAudioShow(), false);
});

// Mirrors loadCiteShow tolerance for sync's JSON-serialized "true"/"false".
test("loadAudioShow: reads 'true'/'false' written by sync applyToLegacyKeys", () => {
  const hOn  = loadStorage({ localStorageInit: { "bible-audio-show": "true" } });
  const hOff = loadStorage({ localStorageInit: { "bible-audio-show": "false" } });
  assert.equal(hOn.appStorage.loadAudioShow(), true);
  assert.equal(hOff.appStorage.loadAudioShow(), false);
});

test("saveAudioShow: writes '1'/'0' and notifies sync + drive", () => {
  const h = loadStorage();
  h.appStorage.saveAudioShow(false);
  assert.equal(h.localStorage._raw["bible-audio-show"], "0");
  h.appStorage.saveAudioShow(true);
  assert.equal(h.localStorage._raw["bible-audio-show"], "1");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting,
    [{ key: "audioShow", val: false }, { key: "audioShow", val: true }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 2);
});

test("saveAudioShow: swallows localStorage errors", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.doesNotThrow(() => h.appStorage.saveAudioShow(false));
});

test("loadAudioPlayerPrefs: shown, floating, in its first place when unset or unreadable (ADR-100 §2)", () => {
  const start = { hidden: false, docked: false, at: null };
  assert.deepEqual({ ...loadStorage().appStorage.loadAudioPlayerPrefs() }, start);
  const read = (v) => ({ ...loadStorage({ localStorageInit: { "bible-audio-player": v } }).appStorage.loadAudioPlayerPrefs() });
  assert.deepEqual(read("not json"), start);
  assert.deepEqual(read("[1]"), start);
  assert.deepEqual(read(JSON.stringify({ hidden: "yes", docked: 1, at: "left" })), start);
});

test("loadAudioPlayerPrefs: reads what it saved, and keeps a moved centre inside the window (ADR-100 §5)", () => {
  const h = loadStorage();
  h.appStorage.saveAudioPlayerPrefs({ hidden: true, docked: true, at: "top" });
  assert.deepEqual({ ...h.appStorage.loadAudioPlayerPrefs() }, { hidden: true, docked: true, at: "top" });
  h.appStorage.saveAudioPlayerPrefs({ hidden: false, docked: false, at: { x: 1.4, y: -0.2 } });
  const at = h.appStorage.loadAudioPlayerPrefs().at;
  assert.deepEqual({ x: at.x, y: at.y }, { x: 1, y: 0 });
});

test("saveAudioPlayerPrefs: swallows localStorage errors", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.doesNotThrow(() => h.appStorage.saveAudioPlayerPrefs({ hidden: true, docked: false, at: null }));
});

test("loadAudioContinuous: defaults to true when unset (ADR-073 §1)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadAudioContinuous(), true);
});

test("loadAudioContinuous: '0'/'false' read as off, '1'/'true' as on", () => {
  const read = (v) => loadStorage({ localStorageInit: { "bible-audio-continuous": v } }).appStorage.loadAudioContinuous();
  assert.equal(read("0"), false);
  assert.equal(read("false"), false);
  assert.equal(read("1"), true);
  assert.equal(read("true"), true);
});

test("saveAudioContinuous: writes '1'/'0' and notifies sync + drive", () => {
  const h = loadStorage();
  h.appStorage.saveAudioContinuous(false);
  assert.equal(h.localStorage._raw["bible-audio-continuous"], "0");
  h.appStorage.saveAudioContinuous(true);
  assert.equal(h.localStorage._raw["bible-audio-continuous"], "1");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting,
    [{ key: "audioContinuous", val: false }, { key: "audioContinuous", val: true }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 2);
});

// ── font size ────────────────────────────────────────────────────────────────

test("loadFontSize: defaults to DEFAULT_FONT_SIZE (18) when unset", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadFontSize(), 18);
});

test("loadFontSize: returns saved valid size from FONT_SIZES", () => {
  const h = loadStorage({ localStorageInit: { "bible-font-size": "22" } });
  assert.equal(h.appStorage.loadFontSize(), 22);
});

test("loadFontSize: falls back to DEFAULT for out-of-list values", () => {
  const h = loadStorage({ localStorageInit: { "bible-font-size": "999" } });
  assert.equal(h.appStorage.loadFontSize(), 18);
});

test("loadFontSize: falls back to DEFAULT for non-numeric values", () => {
  const h = loadStorage({ localStorageInit: { "bible-font-size": "abc" } });
  assert.equal(h.appStorage.loadFontSize(), 18);
});

test("saveFontSize: writes string and notifies sync + drive", () => {
  const h = loadStorage();
  h.appStorage.saveFontSize(20);
  assert.equal(h.localStorage._raw["bible-font-size"], "20");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting,
    [{ key: "fontSize", val: 20 }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 1);
});

test("saveFontSize: swallows localStorage errors", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.doesNotThrow(() => h.appStorage.saveFontSize(20));
});

test("FONT_SIZES is exposed and DEFAULT_FONT_SIZE is in it", () => {
  const h = loadStorage();
  const sizes = rehydrate(h.appStorage.FONT_SIZES);
  assert.deepEqual(sizes, [16, 18, 20, 22, 24]);
  assert.ok(sizes.includes(h.appStorage.DEFAULT_FONT_SIZE));
});

// ── season background (ADR-088 §3) ───────────────────────────────────────────

test("loadSeasonBg: 처음에는 켬이고, 저장한 값과 동기화가 쓴 값을 읽는다", () => {
  assert.equal(loadStorage().appStorage.loadSeasonBg(), true);
  for (const [saved, on] of [["1", true], ["0", false], ["true", true], ["false", false]]) {
    const h = loadStorage({ localStorageInit: { "bible-season-bg": saved } });
    assert.equal(h.appStorage.loadSeasonBg(), on, saved);
  }
});

test("saveSeasonBg: 저장하고 동기화에 알린다", () => {
  const h = loadStorage();
  h.appStorage.saveSeasonBg(false);
  assert.equal(h.localStorage._raw["bible-season-bg"], "0");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, [{ key: "seasonBg", val: false }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 1);
});

test("없앤 설정 「색상」의 저장된 값은 그대로 남는다(앞 버전으로 되돌릴 때 쓴다, ADR-088 §5)", () => {
  const h = loadStorage({ localStorageInit: { "bible-color-scheme": "green" } });
  h.appStorage.saveSeasonBg(true);
  assert.equal(h.localStorage._raw["bible-color-scheme"], "green");
});

test("saveLaunchPalette: 시작 화면의 색을 저장하고, null이면 지운다. 동기화하지 않는다", () => {
  const h = loadStorage();
  const palette = { starts: [["2026-11-29", "advent"]], top: { advent: ["#d8d6f2", "#32305a"] } };
  h.appStorage.saveLaunchPalette(palette);
  assert.deepEqual(JSON.parse(h.localStorage._raw["bible-launch-palette"]), palette);
  h.appStorage.saveLaunchPalette(null);
  assert.ok(!("bible-launch-palette" in h.localStorage._raw));
  assert.deepEqual(h.syncStoreV2._calls.saveSetting, []);
});

// ── theme ────────────────────────────────────────────────────────────────────

test("loadTheme: defaults to 'system' when unset", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadTheme(), "system");
});

test("loadTheme: returns 'dark' when saved", () => {
  const h = loadStorage({ localStorageInit: { "bible-theme": "dark" } });
  assert.equal(h.appStorage.loadTheme(), "dark");
});

test("loadTheme: returns 'light' when saved", () => {
  const h = loadStorage({ localStorageInit: { "bible-theme": "light" } });
  assert.equal(h.appStorage.loadTheme(), "light");
});

test("loadTheme: falls back to 'system' for unrecognized values", () => {
  const h = loadStorage({ localStorageInit: { "bible-theme": "sepia" } });
  assert.equal(h.appStorage.loadTheme(), "system");
});

test("saveTheme: writes value and notifies sync + drive", () => {
  const h = loadStorage();
  h.appStorage.saveTheme("dark");
  assert.equal(h.localStorage._raw["bible-theme"], "dark");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting,
    [{ key: "theme", val: "dark" }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 1);
});

// ── book order ───────────────────────────────────────────────────────────────

test("loadBookOrder: defaults to 'vulgate' (외경을 구약에 포함) when unset (ADR-092 §6)", () => {
  const h = loadStorage();
  assert.equal(h.appStorage.loadBookOrder(), "vulgate");
});

test("loadBookOrder: returns saved 'canonical' (별도 섹션을 고른 사람은 그대로다)", () => {
  const h = loadStorage({ localStorageInit: { "bible-book-order": "canonical" } });
  assert.equal(h.appStorage.loadBookOrder(), "canonical");
});

test("loadBookOrder: falls back to 'vulgate' for unknown values", () => {
  const h = loadStorage({ localStorageInit: { "bible-book-order": "septuagint" } });
  assert.equal(h.appStorage.loadBookOrder(), "vulgate");
});

test("saveBookOrder: writes value and notifies sync + drive", () => {
  const h = loadStorage();
  h.appStorage.saveBookOrder("vulgate");
  assert.equal(h.localStorage._raw["bible-book-order"], "vulgate");
  assert.deepEqual(h.syncStoreV2._calls.saveSetting,
    [{ key: "bookOrder", val: "vulgate" }]);
  assert.equal(h.driveSync._calls.scheduleUpload, 1);
});

// ── generateId ───────────────────────────────────────────────────────────────

test("generateId: returns a base36-ish string", () => {
  const h = loadStorage();
  const id = h.appStorage.generateId();
  assert.equal(typeof id, "string");
  assert.ok(id.length > 0);
  assert.match(id, /^[0-9a-z]+$/);
});

test("generateId: returns unique values across calls", () => {
  const h = loadStorage();
  const ids = new Set();
  for (let i = 0; i < 100; i++) ids.add(h.appStorage.generateId());
  assert.equal(ids.size, 100);
});

// ── bookmarks ────────────────────────────────────────────────────────────────

test("loadBookmarks: delegates to syncStoreV2.loadBookmarks when present", () => {
  const remote = [{ id: "1", title: "remote" }];
  const h = loadStorage({ syncBookmarks: remote });
  assert.deepEqual(rehydrate(h.appStorage.loadBookmarks()), remote);
  assert.equal(h.syncStoreV2._calls.loadBookmarks, 1);
});

test("loadBookmarks: falls back to localStorage when syncStoreV2 missing", () => {
  const items = [{ id: "1", title: "local" }];
  const h = loadStorage({
    withSyncStoreV2: false,
    localStorageInit: { "bible-bookmarks": JSON.stringify(items) },
  });
  assert.deepEqual(rehydrate(h.appStorage.loadBookmarks()), items);
});

test("loadBookmarks: returns [] in fallback when no storage", () => {
  const h = loadStorage({ withSyncStoreV2: false });
  assert.deepEqual(rehydrate(h.appStorage.loadBookmarks()), []);
});

test("loadBookmarks: returns [] in fallback on malformed JSON", () => {
  const h = loadStorage({
    withSyncStoreV2: false,
    localStorageInit: { "bible-bookmarks": "{not json" },
  });
  assert.deepEqual(rehydrate(h.appStorage.loadBookmarks()), []);
});

test("saveBookmarks: writes JSON and notifies syncStoreV2 + driveSync", () => {
  const h = loadStorage();
  const items = [{ id: "1", title: "test" }];
  assert.equal(h.appStorage.saveBookmarks(items), "saved");
  assert.deepEqual(JSON.parse(h.localStorage._raw["bible-bookmarks"]), items);
  assert.equal(h.syncStoreV2._calls.saveBookmarks.length, 1);
  assert.deepEqual(rehydrate(h.syncStoreV2._calls.saveBookmarks[0]), items);
  assert.equal(h.driveSync._calls.scheduleUpload, 1);
});

test("saveBookmarks: triggers _maybeRequestPersist on first call", async () => {
  const h = loadStorage();
  h.appStorage.saveBookmarks([{ id: "1", title: "first" }]);
  await drain();
  assert.equal(h.persistCalls.count, 1);
});

test("saveBookmarks: _maybeRequestPersist guards against double-call", async () => {
  const h = loadStorage();
  h.appStorage.saveBookmarks([{ id: "1" }]);
  h.appStorage.saveBookmarks([{ id: "1" }, { id: "2" }]);
  h.appStorage.saveBookmarks([{ id: "1" }, { id: "2" }, { id: "3" }]);
  await drain();
  assert.equal(h.persistCalls.count, 1);
});

// A save the device refuses is reported, not swallowed — the bookmark screens say so (known-issues §15.4).
test("saveBookmarks: the sync store first, then the legacy key", () => {
  const h = loadStorage();
  const order = [];
  h.syncStoreV2.saveBookmarks = () => { order.push("sync store"); return "saved"; };
  const setItem = h.localStorage.setItem;
  h.localStorage.setItem = (k, v) => { if (k === "bible-bookmarks") order.push("legacy key"); setItem.call(h.localStorage, k, v); };
  assert.equal(h.appStorage.saveBookmarks([{ id: "1" }]), "saved");
  assert.deepEqual(order, ["sync store", "legacy key"]);
});

test("saveBookmarks: the sync store refuses — the legacy key keeps the list as it was, and nothing is uploaded", async () => {
  for (const outcome of ["full", "failed"]) {
    const h = loadStorage({ localStorageInit: { "bible-bookmarks": "[\"before\"]" } });
    h.syncStoreV2.saveBookmarks = () => outcome;
    assert.equal(h.appStorage.saveBookmarks([{ id: "1" }]), outcome);
    assert.equal(h.localStorage._raw["bible-bookmarks"], "[\"before\"]", outcome);
    assert.equal(h.driveSync._calls.scheduleUpload, 0, outcome);
    await drain();
    assert.equal(h.persistCalls.count, 0, outcome);
  }
});

test("saveBookmarks: the legacy key refusing alone does not fail the save — the sync store holds the list", () => {
  const h = loadStorage({ localStorageThrowOn: new Set(["bible-bookmarks"]) });
  assert.equal(h.appStorage.saveBookmarks([{ id: "1" }]), "saved");
  assert.equal(h.syncStoreV2._calls.saveBookmarks.length, 1);
  assert.equal(h.driveSync._calls.scheduleUpload, 1);
});

test("saveBookmarks: a sync store that throws is a failed save, not an escaped exception", () => {
  const h = loadStorage({ localStorageInit: { "bible-bookmarks": "[]" } });
  h.syncStoreV2.saveBookmarks = () => { throw new TypeError("boom"); };
  assert.equal(h.appStorage.saveBookmarks([{ id: "1" }]), "failed");
  assert.equal(h.localStorage._raw["bible-bookmarks"], "[]");
});

test("saveBookmarks: without the sync store, the legacy key's refusal — full for the quota, failed for anything else", () => {
  const full = loadStorage({ withSyncStoreV2: false, localStorageThrowOn: "all" });
  assert.equal(full.appStorage.saveBookmarks([{ id: "1" }]), "full");
  const off = loadStorage({ withSyncStoreV2: false });
  off.localStorage.setItem = () => { throw Object.assign(new Error("denied"), { name: "SecurityError" }); };
  assert.equal(off.appStorage.saveBookmarks([{ id: "1" }]), "failed");
  assert.equal(off.driveSync._calls.scheduleUpload, 0);
});

// rewriteBookmarks — 옛 판의 절 범위를 지금 표기로 옮길 때(coding-pitfalls §38). The real sync store
// (js/sync/store-v2.js) runs in the same context, so the per-item time (_u) is the one it keeps.
const STORE_V2_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/sync/store-v2.js"), "utf8")
  .replace(/\nexport\s*\{\s*\}\s*;?\s*$/, "");
function loadStorageWithSyncStore() {
  const h = loadStorage({ withSyncStoreV2: false });
  vm.runInContext(STORE_V2_SOURCE, h.ctx, { filename: "store-v2.js" });
  return h;
}
const LEGACY_TREE = [
  { type: "folder", id: "f", name: "옛 북마크", children: [
    { type: "bookmark", id: "a", bookId: "isa", chapter: 10, verseSpec: "16aa", label: "이사 10:16aa" },
    { type: "bookmark", id: "b", bookId: "john", chapter: 3, verseSpec: "16", label: "요한 3:16" },
  ] },
  { type: "bookmark", id: "c", bookId: "matt", chapter: 10, verseSpec: "35a", label: "마태 10:35a" },
];
const toWholeVerses = (bm) => {
  if (!/[a-z]/.test(bm.verseSpec ?? "")) return false;
  bm.verseSpec = bm.verseSpec.replace(/[a-z]+/g, "");
  return true;
};

test("rewriteBookmarks: both copies change in place, and the sync store keeps every per-item time (_u)", async () => {
  const h = loadStorageWithSyncStore();
  h.appStorage.saveBookmarks(LEGACY_TREE);
  const before = JSON.parse(h.localStorage._raw["bible-bookmarks-v2"]).bookmarks.items;
  await new Promise((r) => setTimeout(r, 5));   // a save now would stamp a later time
  h.appStorage.rewriteBookmarks(toWholeVerses);
  const legacy = JSON.parse(h.localStorage._raw["bible-bookmarks"]);
  assert.equal(legacy[0].children[0].verseSpec, "16");
  assert.equal(legacy[1].verseSpec, "35");
  const after = JSON.parse(h.localStorage._raw["bible-bookmarks-v2"]).bookmarks.items;
  assert.deepEqual(Object.fromEntries(Object.entries(after).map(([id, n]) => [id, n.verseSpec])), { f: undefined, a: "16", b: "16", c: "35" });
  for (const id of Object.keys(before)) assert.equal(after[id]._u, before[id]._u, id);
  assert.equal(h.driveSync._calls.scheduleUpload, 1, "only the first save woke the sync");
  // The next ordinary save of the same list finds nothing changed — no new times then either.
  h.appStorage.saveBookmarks(h.appStorage.loadBookmarks());
  const resaved = JSON.parse(h.localStorage._raw["bible-bookmarks-v2"]).bookmarks.items;
  for (const id of Object.keys(before)) assert.equal(resaved[id]._u, before[id]._u, id);
});

test("rewriteBookmarks: nothing to change writes nothing", () => {
  const h = loadStorageWithSyncStore();
  h.appStorage.saveBookmarks(LEGACY_TREE);
  const raw = { ...h.localStorage._raw };
  const writes = [];
  const setItem = h.localStorage.setItem;
  h.localStorage.setItem = (k, v) => { writes.push(k); setItem.call(h.localStorage, k, v); };
  h.appStorage.rewriteBookmarks(() => false);
  assert.deepEqual(writes, []);
  assert.deepEqual({ ...h.localStorage._raw }, raw);
});

test("rewriteBookmarks: a broken legacy copy or a store that throws does not escape", () => {
  const h = loadStorage({ localStorageInit: { "bible-bookmarks": "{not json" } });
  h.syncStoreV2.loadLocal = () => { throw new Error("boom"); };
  assert.doesNotThrow(() => h.appStorage.rewriteBookmarks(toWholeVerses));
  assert.equal(h.localStorage._raw["bible-bookmarks"], "{not json");
});

test("projectedStorageChars: the sync store's projected entry, the legacy key at the larger of the list and what it holds now, every other key as it is (ADR-040)", () => {
  // The sync store is written first, so for a moment the legacy key still holds the old list (ADR-015 D7).
  const init = {
    "bible-bookmarks": "x".repeat(500),
    "bible-bookmarks-v2": "y".repeat(900),     // replaced by the sync store's projected entry
    "bible-theme": "dark",
    "bible-search-history": "[\"사랑\"]",
  };
  const others = "bible-theme".length + "dark".length + "bible-search-history".length + "[\"사랑\"]".length;
  const h = loadStorage({ localStorageInit: init });
  const small = [{ type: "bookmark", id: "a", bookId: "john", chapter: 3, verseSpec: "16", label: "요한 3:16" }];
  assert.equal(h.appStorage.projectedStorageChars(small), "bible-bookmarks".length + 500 + 1234 + others);
  const large = Array.from({ length: 20 }, (_, i) => ({ ...small[0], id: `b${i}` }));
  assert.ok(JSON.stringify(large).length > 500);
  assert.equal(h.appStorage.projectedStorageChars(large), "bible-bookmarks".length + JSON.stringify(large).length + 1234 + others);
  assert.equal(h.localStorage._raw["bible-bookmarks"], "x".repeat(500));   // nothing written
});

// A key the sync store says its save gives up when storage is full (`givesUp`) is not counted. The base list was such a
// key until 2단계 (사용자 결정 2026-10-31); now none is, and a leftover base list (removed when the app opens) counts.
test("projectedStorageChars: a key the sync store gives up (givesUp) is not counted — none since the base list went", () => {
  const init = {
    "bible-bookmarks": "x".repeat(500),
    "bible-theme": "dark",
    "bible-drive-base-ids": "z".repeat(40_000),
  };
  const list = [{ type: "bookmark", id: "a", bookId: "john", chapter: 3, verseSpec: "16", label: "요한 3:16" }];
  const h = loadStorage({ localStorageInit: init });
  assert.equal(h.appStorage.projectedStorageChars(list),
    "bible-bookmarks".length + 500 + 1234 + "bible-theme".length + "dark".length + "bible-drive-base-ids".length + 40_000);
  h.syncStoreV2.projectedBookmarksEntry = () => ({ key: "bible-bookmarks-v2", chars: 1234, givesUp: ["bible-drive-base-ids"] });
  assert.equal(h.appStorage.projectedStorageChars(list),
    "bible-bookmarks".length + 500 + 1234 + "bible-theme".length + "dark".length);
});

test("projectedStorageChars: without the sync store, the legacy copy and every other key", () => {
  const h = loadStorage({ withSyncStoreV2: false, localStorageInit: { "bible-bookmarks": "x".repeat(500), "bible-theme": "dark" } });
  const list = [{ type: "folder", id: "f", name: "", children: [] }];
  assert.equal(h.appStorage.projectedStorageChars(list),
    "bible-bookmarks".length + JSON.stringify(list).length + "bible-theme".length + "dark".length);
});

// ── install nudge ────────────────────────────────────────────────────────────

test("_loadNudgeState: returns default when no storage", () => {
  const h = loadStorage();
  assert.deepEqual(rehydrate(h.appStorage._loadNudgeState()),
    { visits: 0, nextShow: 2, neverShow: false });
});

test("_loadNudgeState: returns parsed value", () => {
  const state = { visits: 5, nextShow: 8, neverShow: false };
  const h = loadStorage({ localStorageInit: { "bible-install-nudge": JSON.stringify(state) } });
  assert.deepEqual(rehydrate(h.appStorage._loadNudgeState()), state);
});

test("_loadNudgeState: returns default on malformed JSON", () => {
  const h = loadStorage({ localStorageInit: { "bible-install-nudge": "{not json" } });
  assert.deepEqual(rehydrate(h.appStorage._loadNudgeState()),
    { visits: 0, nextShow: 2, neverShow: false });
});

test("_saveNudgeState: writes serialized state", () => {
  const h = loadStorage();
  const state = { visits: 3, nextShow: 5, neverShow: true };
  h.appStorage._saveNudgeState(state);
  assert.deepEqual(JSON.parse(h.localStorage._raw["bible-install-nudge"]), state);
});

test("_saveNudgeState: swallows localStorage errors", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.doesNotThrow(() => h.appStorage._saveNudgeState({ visits: 1, nextShow: 1, neverShow: false }));
});

// ── _maybeRequestPersist ─────────────────────────────────────────────────────

test("_maybeRequestPersist: granted → debug log entry granted=true", async () => {
  const h = loadStorage({ persist: "granted" });
  h.appStorage._maybeRequestPersist();
  await drain();
  assert.equal(h.persistCalls.count, 1);
  const log = h.syncDebugLog._entries.find((e) => e.event === "storage-persist");
  assert.ok(log, "expected storage-persist log entry");
  assert.equal(log.granted, true);
});

test("_maybeRequestPersist: denied → debug log entry granted=false", async () => {
  const h = loadStorage({ persist: "denied" });
  h.appStorage._maybeRequestPersist();
  await drain();
  const log = h.syncDebugLog._entries.find((e) => e.event === "storage-persist");
  assert.ok(log);
  assert.equal(log.granted, false);
});

test("_maybeRequestPersist: rejection is swallowed silently", async () => {
  const h = loadStorage({ persist: "rejected" });
  h.appStorage._maybeRequestPersist();
  await drain(2);
  // No throw, no granted log entry (rejection skips the .then handler).
  assert.equal(h.persistCalls.count, 1);
  assert.equal(h.syncDebugLog._entries.find((e) => e.event === "storage-persist"), undefined);
});

test("_maybeRequestPersist: no-op when navigator.storage absent", async () => {
  const h = loadStorage({ persist: "no-storage" });
  h.appStorage._maybeRequestPersist();
  await drain();
  assert.equal(h.persistCalls.count, 0);
});

test("_maybeRequestPersist: no-op when navigator.storage.persist missing", async () => {
  const h = loadStorage({ persist: "no-method" });
  h.appStorage._maybeRequestPersist();
  await drain();
  assert.equal(h.persistCalls.count, 0);
});

test("_maybeRequestPersist: only the first call invokes persist (one-shot)", async () => {
  const h = loadStorage({ persist: "granted" });
  h.appStorage._maybeRequestPersist();
  h.appStorage._maybeRequestPersist();
  h.appStorage._maybeRequestPersist();
  await drain();
  assert.equal(h.persistCalls.count, 1);
});


test("loadPanelSides and savePanelSide: an object of left and right by panel; other values and malformed data dropped, other keys kept (ADR-104 §6)", () => {
  assert.deepEqual({ ...loadStorage().appStorage.loadPanelSides() }, {});
  assert.deepEqual({ ...loadStorage({ localStorageInit: { "bible-panel-sides": "[1,2]" } }).appStorage.loadPanelSides() }, {});
  assert.deepEqual({ ...loadStorage({ localStorageInit: { "bible-panel-sides": "{oops" } }).appStorage.loadPanelSides() }, {});
  const h = loadStorage({ localStorageInit: { "bible-panel-sides": JSON.stringify({ notes: "left", citations: "up" }) } });
  assert.deepEqual({ ...h.appStorage.loadPanelSides() }, { notes: "left" });
  h.appStorage.savePanelSide("bookmarks", "left");
  assert.deepEqual({ ...h.appStorage.loadPanelSides() }, { notes: "left", bookmarks: "left" });
  assert.equal(JSON.parse(h.localStorage._raw["bible-panel-sides"]).citations, "up", "another key's unknown value is kept");
  h.appStorage.savePanelSide("bookmarks", "right");
  assert.deepEqual({ ...h.appStorage.loadPanelSides() }, { notes: "left", bookmarks: "right" });
});

test("loadPanelSides and savePanelSide: a cell of a side too (ADR-106 §8); stage 1's sides read as they are", () => {
  const h = loadStorage({ localStorageInit: { "bible-panel-sides": JSON.stringify({ bookmarks: "left", citations: "right-top", player: "left-bottom", x: "middle-top" }) } });
  assert.deepEqual({ ...h.appStorage.loadPanelSides() }, { bookmarks: "left", citations: "right-top", player: "left-bottom" });
  h.appStorage.savePanelSide("bookmarks", "left-top");
  assert.deepEqual(JSON.parse(h.localStorage._raw["bible-panel-sides"]), { bookmarks: "left-top", citations: "right-top", player: "left-bottom", x: "middle-top" });
});

test("savePanelSide and loadPanelSides: swallow localStorage errors", () => {
  const h = loadStorage({ localStorageThrowOn: "all" });
  assert.doesNotThrow(() => h.appStorage.savePanelSide("bookmarks", "left"));
  assert.deepEqual({ ...h.appStorage.loadPanelSides() }, {});
});
