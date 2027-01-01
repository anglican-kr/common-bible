// ── Unit tests for js/sync/store-v2.js ───────────────────────────────────────
// Loads the real module in a node:vm context with localStorage/window stubbed
// (it is a classic-script module in the browser that publishes
// `window.syncStoreV2`), then drives the merge and the store round-trip.
//
// The merge is the one place in the sync layer that rebuilds a document from
// scratch, so it is the one place that can silently *lose* data — hence the
// unknown-setting-key cases below.

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stripEsmMarker, makeLocalStorage, loadStoreV2, loadAccounts, loadDriveFiles } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = stripEsmMarker(
  fs.readFileSync(path.resolve(__dirname, "../../js/sync/store-v2.js"), "utf8"),
);

// `now` fixes this device's clock (Date.now) for the loaded store — a slow-clock device is one whose `now` is behind.
// `localStorage` loads the store again on a storage already in use: the same device on a later day.
function load(initialStorage = {}, { now, localStorage: inUse } = {}) {
  const localStorage = inUse ?? makeLocalStorage(initialStorage);
  const win = {};
  const ClockDate = now === undefined ? Date : class extends Date { static now() { return now; } };
  const ctx = {
    localStorage,
    window: win,
    JSON, Object, Array, Set, Map, String, Number, Boolean, Math, Date: ClockDate,
    console, Error, isNaN, parseInt, crypto: globalThis.crypto, Uint8Array,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx, { filename: "store-v2.js" });
  return { store: win.syncStoreV2, localStorage, ctx };
}

// Cross-realm objects have the vm's prototypes, which trips assert.deepEqual.
const plain = (v) => JSON.parse(JSON.stringify(v));

function doc({ settings = {}, items = {}, tombstones = {}, lastRead, deviceId, reading, ...extra } = {}) {
  return {
    ...extra,
    ...(reading !== undefined ? { reading } : {}),
    bookmarks: { items, tombstones },
    settings,
    lastRead: lastRead ?? { v: null, _u: 0 },
    ...(deviceId ? { deviceId } : {}),
  };
}

// ── 설정 병합 (LWW) ──

test("설정은 병합하면 _u 가 큰 쪽이 남는다", () => {
  const { store } = load();
  const merged = store.mergeDocs(
    doc({ settings: { theme: { v: "dark", _u: 200 } } }),
    doc({ settings: { theme: { v: "light", _u: 100 } } }),
    "device-a",
  );
  assert.deepEqual(plain(merged.settings.theme), { v: "dark", _u: 200 });
});

test("설정 _u 가 같으면 병합할 때 어느 쪽이 기기의 것이든 같은 쪽이 남는다", () => {
  const { store } = load();
  const dark = doc({ settings: { theme: { v: "dark", _u: 100 } } });
  const light = doc({ settings: { theme: { v: "light", _u: 100 } } });
  assert.equal(store.mergeDocs(dark, light, "device-a").settings.theme.v, "light");
  assert.equal(store.mergeDocs(light, dark, "device-a").settings.theme.v, "light");
});

test("한쪽에만 있는 알려진 설정도 살아남는다", () => {
  const { store } = load();
  const merged = store.mergeDocs(
    doc({ settings: { fontSize: { v: 18, _u: 50 } } }),
    doc(),
    "device-a",
  );
  assert.equal(merged.settings.fontSize.v, 18);
});

// ── 모르는 설정 키 보존 ──
// 새 빌드가 쓴 키를 구 빌드가 병합할 때 떨어뜨리면, 구 빌드가 업로드한 문서에서
// 그 설정이 사라져 다른 기기에서 삭제된 것처럼 보인다.

test("원격에만 있는 모르는 키가 보존된다", () => {
  const { store } = load();
  const merged = store.mergeDocs(
    doc({ settings: { theme: { v: "dark", _u: 10 } } }),
    doc({ settings: { "future-setting": { v: "seoul", _u: 20 } } }),
    "device-a",
  );
  assert.deepEqual(plain(merged.settings["future-setting"]), { v: "seoul", _u: 20 });
  assert.equal(merged.settings.theme.v, "dark", "알려진 키가 함께 유지되어야 한다");
});

test("로컬에만 있는 모르는 키가 보존된다", () => {
  const { store } = load();
  const merged = store.mergeDocs(
    doc({ settings: { "future-setting": { v: 3, _u: 20 } } }),
    doc(),
    "device-a",
  );
  assert.equal(merged.settings["future-setting"].v, 3);
});

test("모르는 키도 LWW 를 따른다", () => {
  const { store } = load();
  const merged = store.mergeDocs(
    doc({ settings: { "future-setting": { v: "old", _u: 5 } } }),
    doc({ settings: { "future-setting": { v: "new", _u: 9 } } }),
    "device-a",
  );
  assert.equal(merged.settings["future-setting"].v, "new");
});

test("병합 결과를 다시 병합해도 모르는 키가 남는다", () => {
  // 왕복 시나리오: 병합 → 업로드 → 다시 내려받아 병합.
  const { store } = load();
  const once = store.mergeDocs(
    doc(),
    doc({ settings: { "future-setting": { v: "x", _u: 7 } } }),
    "device-a",
  );
  const twice = store.mergeDocs(once, doc(), "device-a");
  assert.equal(twice.settings["future-setting"].v, "x");
});

// ── 북마크 병합·삭제 표식 ──

test("삭제 표식이 더 새로우면 항목이 되살아나지 않는다", () => {
  const { store } = load();
  const item = { id: "b1", type: "bookmark", bookId: "gen", chapter: 1, _u: 100 };
  const merged = store.mergeDocs(
    doc({ items: { b1: item } }),
    doc({ tombstones: { b1: 200 } }),
    "device-a",
  );
  assert.equal(merged.bookmarks.items.b1, undefined);
  assert.equal(merged.bookmarks.tombstones.b1, 200);
});

test("항목이 삭제 표식보다 새로우면 되살아난다", () => {
  const { store } = load();
  const item = { id: "b1", type: "bookmark", bookId: "gen", chapter: 1, _u: 300 };
  const merged = store.mergeDocs(
    doc({ items: { b1: item } }),
    doc({ tombstones: { b1: 200 } }),
    "device-a",
  );
  assert.equal(merged.bookmarks.items.b1.bookId, "gen");
});

// 기기 id 순서에 따라 한쪽을 남기던 때는 비교 상대가 마지막으로 올린 기기라, 한 기기는 자기 사본을 남기고 올리지도 않아 기기마다
// 다른 사본이 남았다(2026-10-31 리뷰, 사용자 결정). 2단계부터는 두 사본만 보고 정한다(2단계 계획 해석 15).
test("수정 시각이 같으면 기기 id와 어느 쪽이 드라이브의 사본인지에 상관없이 같은 사본이 남는다", () => {
  const { store } = load();
  const local  = doc({ items: { b1: { id: "b1", type: "bookmark", name: "L", _u: 100 } } });
  const remote = doc({ items: { b1: { id: "b1", type: "bookmark", name: "R", _u: 100 } },
                       deviceId: "device-z" });
  assert.equal(store.mergeDocs(local, remote, "device-a").bookmarks.items.b1.name, "R");
  assert.equal(store.mergeDocs(local, remote, "device-zz").bookmarks.items.b1.name, "R");
  assert.equal(store.mergeDocs(remote, local, "device-a").bookmarks.items.b1.name, "R");
});

// 펼침 상태는 내용이 아니라서(_contentKey) 폴더를 열어도 수정 시각이 그대로다. 드라이브의 사본을 그대로 남기면 방금 연
// 폴더가 동기화 뒤에 닫혔다(2026-10-31 리뷰, 사용자 결정).
test("폴더의 펼침 상태는 늘 이 기기의 것이 남는다 — 이름은 남는 사본의 것", () => {
  const { store } = load();
  const folder = (extra) => ({ id: "f", type: "folder", parentId: null, _order: 0, _u: 100, ...extra });
  const tie = store.mergeDocs(
    doc({ items: { f: folder({ name: "L", expanded: true }) } }),
    doc({ items: { f: folder({ name: "R", expanded: false }) } }),
    "device-a",
  );
  assert.deepEqual(plain(tie.bookmarks.items.f), folder({ name: "R", expanded: true }));
  const remoteNewer = store.mergeDocs(
    doc({ items: { f: folder({ name: "L", expanded: true }) } }),
    doc({ items: { f: folder({ name: "R", expanded: false, _u: 200 }) } }),
    "device-a",
  );
  assert.deepEqual(plain(remoteNewer.bookmarks.items.f), folder({ name: "R", expanded: true, _u: 200 }),
    "드라이브의 사본이 더 늦어도 펼침 상태는 이 기기의 것이다(규칙 26)");
  const remoteLacks = store.mergeDocs(
    doc({ items: { f: folder({ name: "L", expanded: true }) } }),
    doc({ items: { f: folder({ name: "R" }) } }),
    "device-a",
  );
  assert.equal(remoteLacks.bookmarks.items.f.expanded, true, "드라이브의 사본에 펼침 값이 없어도 이 기기의 값이 남는다");
});

// 펼침 값 없이 가져온 폴더는 닫혀 보인다. 시각이 같은 드라이브의 사본에서 펼침 값을 받으면, 이 기기에서 손대지 않은 폴더가
// 열렸다(PR #456 리뷰에서 실행해 확인, 사용자 결정 2026-10-31).
test("수정 시각이 같으면 이 기기에 펼침 값이 없는 폴더는 드라이브의 펼침 값도 받지 않는다", () => {
  const { store } = load();
  const folder = (extra) => ({ id: "f", type: "folder", name: "폴더", parentId: null, _order: 0, _u: 100, ...extra });
  const local = doc({ items: { f: folder() } });
  const merged = store.mergeDocs(local, doc({ items: { f: folder({ expanded: true }) } }), "device-a");
  assert.equal(Object.hasOwn(merged.bookmarks.items.f, "expanded"), false);
});

// ── 저장 왕복 ──

test("모르는 설정 키는 저장·로드를 통과한다", () => {
  const { store } = load();
  const d = doc({ settings: { "future-setting": { v: "keep", _u: 42 } } });
  store.saveLocal(d);
  assert.equal(store.loadLocal().settings["future-setting"].v, "keep");
});

test("applyToLegacyKeys 는 아는 키만 localStorage 에 쓴다", () => {
  // 모르는 키는 어느 localStorage 키에 대응하는지 이 빌드가 모르므로 쓰지 않는다
  // — 문서에 보존되기만 하면 된다.
  const { store, localStorage } = load();
  store.applyToLegacyKeys(doc({
    settings: {
      theme: { v: "dark", _u: 1 },
      "future-setting": { v: "seoul", _u: 1 },
    },
  }));
  assert.equal(localStorage.getItem("bible-theme"), "dark");
  assert.equal(
    Object.keys(localStorage._raw).some((k) => localStorage._raw[k] === "seoul"),
    false,
  );
});

test("applyToLegacyKeys는 시작 화면과 대체 독서 표시를 앱이 읽는 키에 쓴다(ADR-041 §8)", () => {
  const { store, localStorage } = load();
  store.applyToLegacyKeys(doc({
    settings: {
      startPage: { v: "lectionary", _u: 1 },
      lectionaryAltShow: { v: true, _u: 1 },
      audioContinuous: { v: false, _u: 1 },
      eucharistBody: { v: "rite", _u: 1 },
      officeBody: { v: "rite", _u: 1 },
      officeCanticles: { v: "weekly", _u: 1 },
    },
  }));
  assert.equal(localStorage.getItem("bible-start-page"), "lectionary");
  assert.equal(localStorage.getItem("bible-lectionary-alt-show"), "true");
  assert.equal(localStorage.getItem("bible-audio-continuous"), "false");
  assert.equal(localStorage.getItem("bible-office-body"), "rite");
  assert.equal(localStorage.getItem("bible-office-canticles"), "weekly");
  // 감사성찬례의 따로 된 설정(dev에만 나갔다)은 없앴다. 다른 기기의 문서에 남은 eucharistBody는 쓰지 않는다(ADR-086 §1)
  assert.equal(localStorage.getItem("bible-eucharist-body"), null, "eucharistBody is no longer a setting");
});

test("applyToLegacyKeys는 소속교회 식별자를 그대로 쓰고, 해제(빈 문자열)도 쓴다(ADR-041 §8)", () => {
  const { store, localStorage } = load({ "bible-parish": "jqdnsv" });
  store.applyToLegacyKeys(doc({ settings: { parish: { v: "", _u: 2 } } }));
  assert.equal(localStorage.getItem("bible-parish"), "");
  store.applyToLegacyKeys(doc({ settings: { parish: { v: "2345e6", _u: 3 } } }));
  assert.equal(localStorage.getItem("bible-parish"), "2345e6");
});

test("절기 바탕색은 동기화하는 설정이다 — 끈 것과 다시 켠 것이 다른 기기로 간다(ADR-088 §3)", () => {
  const { store, localStorage } = load({ "bible-season-bg": "0" });
  const here = doc({ settings: { seasonBg: { v: true, _u: 1 } } });
  const off = store.mergeDocs(here, doc({ settings: { seasonBg: { v: false, _u: 2 } } }));
  assert.deepEqual(plain(off.settings.seasonBg), { v: false, _u: 2 });
  store.applyToLegacyKeys(off);
  assert.equal(localStorage.getItem("bible-season-bg"), "false");
  store.applyToLegacyKeys(store.mergeDocs(off, doc({ settings: { seasonBg: { v: true, _u: 3 } } })));
  assert.equal(localStorage.getItem("bible-season-bg"), "true");
});

const PLACE = { lat: 37.6, lon: 127, zone: "Asia/Seoul" };

test("북마크 정렬, 자동 업데이트, 해 질 때 저녁기도의 위치를 받으면 기기의 키에 쓴다(ADR-112 §1)", () => {
  const { store, localStorage } = load({ "bible-sunset-place": JSON.stringify({ ...PLACE, lat: 33.5 }) });
  store.applyToLegacyKeys(doc({ settings: {
    autoUpdate: { v: false, _u: 1 }, bookmarkSort: { v: "title", _u: 1 }, bookmarkSortDir: { v: { title: "desc" }, _u: 1 }, sunsetPlace: { v: PLACE, _u: 1 },
  } }));
  assert.equal(localStorage.getItem("bible-auto-update"), "0", "2.4.x도 끔으로 읽는 값");
  assert.equal(localStorage.getItem("bible-bookmark-sort"), "title");
  assert.equal(localStorage.getItem("bible-bookmark-sort-dir"), '{"title":"desc"}');
  assert.deepEqual(JSON.parse(localStorage.getItem("bible-sunset-place")), PLACE);
  // 끈 것은 false라 받은 기기의 위치를 덮고, 30일이 지나도 문서에 남는다
  const off = doc({ settings: { sunsetPlace: { v: false, _u: 2 } } });
  store.applyToLegacyKeys(off);
  assert.equal(localStorage.getItem("bible-sunset-place"), "false");
  store.saveLocal(off);
  store.sweepRetiredSettings(0);
  assert.equal(store.loadLocal().settings.sunsetPlace.v, false);
});

test("adoptDeviceSettings: 전에 고른 정렬과 자동 업데이트를 시각 0으로 옮기고, 위치는 옮기지 않는다(ADR-112 §2, §3)", () => {
  const { store, localStorage } = load({
    "bible-auto-update": "0", "bible-bookmark-sort": "title", "bible-bookmark-sort-dir": '{"title":"desc"}', "bible-sunset-place": JSON.stringify(PLACE),
  });
  store.saveLastRead({ bookId: "gen", chapter: 1 });   // 이 버전 전부터 있던 문서
  store.adoptDeviceSettings();
  const s = plain(store.loadLocal().settings);
  assert.deepEqual(s.autoUpdate, { v: 0, _u: 0 });
  assert.deepEqual(s.bookmarkSort, { v: "title", _u: 0 });
  assert.deepEqual(s.bookmarkSortDir, { v: { title: "desc" }, _u: 0 });
  assert.equal(s.sunsetPlace?.v ?? null, null);
  assert.equal(localStorage.getItem("bible-sunset-place"), JSON.stringify(PLACE), "기기의 값은 그대로다");
  // 다른 기기에서 고른 값이 이긴다. 옮긴 값은 다른 기기의 빈 값에 지지 않는다
  const merged = store.mergeDocs(store.loadLocal(), doc({ settings: { bookmarkSort: { v: "created", _u: 5 }, bookmarkSortDir: { v: null, _u: 0 } } }));
  assert.equal(merged.settings.bookmarkSort.v, "created");
  assert.deepEqual(plain(merged.settings.bookmarkSortDir.v), { title: "desc" });
});

test("adoptDeviceSettings: 문서에 값이 있으면 덮지 않고, 옮길 것이 없으면 저장하지 않는다(ADR-112 §2)", () => {
  const { store, localStorage } = load({ "bible-bookmark-sort": "title" });
  store.saveSetting("bookmarkSort", "viewed");
  const text = localStorage.getItem("bible-bookmarks-v2");
  store.adoptDeviceSettings();
  assert.equal(localStorage.getItem("bible-bookmarks-v2"), text);
  const fresh = load();
  fresh.store.adoptDeviceSettings();
  assert.equal(fresh.localStorage.getItem("bible-bookmarks-v2"), null);
});

test("adoptDeviceSettings: 2.4.x가 문서에만 합쳐 둔 값을 기기의 키에 쓴다(ADR-112 §2)", () => {
  const { store, localStorage } = load({
    "bible-bookmark-sort": "title", "bible-sunset-place": JSON.stringify(PLACE),
    "bible-bookmarks-v2": JSON.stringify(doc({ settings: {
      autoUpdate: { v: false, _u: 5 }, bookmarkSort: { v: "created", _u: 5 }, sunsetPlace: { v: false, _u: 5 },
    } })),
  });
  store.adoptDeviceSettings();
  assert.equal(localStorage.getItem("bible-auto-update"), "0");
  assert.equal(localStorage.getItem("bible-bookmark-sort"), "created");
  assert.equal(localStorage.getItem("bible-sunset-place"), "false");
  // 키가 없는 것이 이미 같은 뜻이면 쓰지 않는다
  const same = load({ "bible-bookmarks-v2": JSON.stringify(doc({ settings: { autoUpdate: { v: true, _u: 5 }, sunsetPlace: { v: false, _u: 5 } } })) });
  same.store.adoptDeviceSettings();
  assert.equal(same.localStorage.getItem("bible-auto-update"), null);
  assert.equal(same.localStorage.getItem("bible-sunset-place"), null);
});

test("adoptDeviceSettings: 2.4.x로 되돌린 동안 이 기기에서 바꾼 값이 문서의 옛 값에 덮이지 않는다(ADR-112 §2)", () => {
  // 3.0에서 고른 값. storage.js와 bookmark-core.js처럼 키를 먼저 쓰고 문서에 저장한다
  const { store, localStorage } = load();
  const choose = (/** @type {string} */ lsKey, /** @type {string} */ raw, /** @type {string} */ key, /** @type {unknown} */ v) => { localStorage.setItem(lsKey, raw); store.saveSetting(key, v); };
  choose("bible-bookmark-sort", "title", "bookmarkSort", "title");
  choose("bible-auto-update", "0", "autoUpdate", false);
  choose("bible-sunset-place", JSON.stringify(PLACE), "sunsetPlace", PLACE);
  store.adoptDeviceSettings();
  // 2.4.x는 키만 바꾼다
  localStorage.setItem("bible-bookmark-sort", "created");
  localStorage.removeItem("bible-auto-update");
  localStorage.removeItem("bible-sunset-place");
  const before = plain(store.loadLocal().settings);
  store.adoptDeviceSettings();
  const s = plain(store.loadLocal().settings);
  assert.equal(s.bookmarkSort.v, "created");
  assert.equal(s.autoUpdate.v, true);
  assert.equal(s.sunsetPlace.v, false, "끈 위치가 되살아나지 않고, 끈 것이 다른 기기로 간다");
  for (const k of ["bookmarkSort", "autoUpdate", "sunsetPlace"]) assert.ok(s[k]._u > before[k]._u, `${k}: 새로 고른 값이다`);
  assert.equal(localStorage.getItem("bible-sunset-place"), null);
  const text = localStorage.getItem("bible-bookmarks-v2");
  store.adoptDeviceSettings();
  assert.equal(localStorage.getItem("bible-bookmarks-v2"), text, "다음에 열 때는 그대로다");
});

test("adoptDeviceSettings: 저장 공간이 차서 문서에 저장하지 못한 값이 다음에 열 때 옛 값으로 돌아가지 않는다(ADR-112 §2)", () => {
  const { store, localStorage } = load();
  const choose = (/** @type {string} */ raw) => { localStorage.setItem("bible-bookmark-sort", raw); store.saveSetting("bookmarkSort", raw); };
  choose("title");
  store.adoptDeviceSettings();
  const write = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    if (k === "bible-bookmarks-v2") throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    write.call(localStorage, k, v);
  };
  choose("modified");
  // 다른 설정을 저장하거나 앱을 다시 열어도 저장하지 못한 값으로 남는다
  store.saveSetting("autoUpdate", false);
  store.adoptDeviceSettings();
  assert.equal(localStorage.getItem("bible-bookmark-sort"), "modified");
  assert.equal(store.loadLocal().settings.bookmarkSort.v, "title");
  // 공간이 생기면 다음에 열 때 문서에 저장한다
  localStorage.setItem = write;
  store.adoptDeviceSettings();
  assert.equal(store.loadLocal().settings.bookmarkSort.v, "modified");
  assert.equal(localStorage.getItem("bible-bookmark-sort"), "modified");
});

test("adoptDeviceSettings: 2.4.x로 되돌린 동안 켠 위치는 보내지 않고, 그동안 문서에만 합쳐진 값은 기기에 쓴다(ADR-112 §2, §3)", () => {
  const { store, localStorage } = load({ "bible-bookmark-sort": "title" });
  store.saveLastRead({ bookId: "gen", chapter: 1 });
  store.adoptDeviceSettings();
  localStorage.setItem("bible-sunset-place", JSON.stringify(PLACE));   // 2.4.x의 안내는 「이 기기에만 저장합니다」다
  const d = store.loadLocal();
  d.settings.bookmarkSort = { v: "viewed", _u: 7 };   // 2.4.x가 합친 다른 기기의 값. 이 기기의 키는 그대로다
  store.saveLocal(d);
  store.adoptDeviceSettings();
  assert.equal(localStorage.getItem("bible-bookmark-sort"), "viewed");
  assert.equal(store.loadLocal().settings.sunsetPlace?.v ?? null, null);
  assert.ok(!localStorage.getItem("bible-bookmarks-v2").includes("Asia/Seoul"));
  assert.equal(localStorage.getItem("bible-sunset-place"), JSON.stringify(PLACE));
});

test("adoptDeviceSettings: 저장 공간이 차서 문서에 저장하지 못한 위치도 다음에 열 때 다시 저장한다(ADR-112 §2)", () => {
  const { store, localStorage } = load();
  const write = localStorage.setItem;
  const fill = () => {
    localStorage.setItem = (k, v) => {
      if (k === "bible-bookmarks-v2") throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
      write.call(localStorage, k, v);
    };
  };
  const raw = JSON.stringify(PLACE);
  store.saveSetting("sunsetPlace", false);   // 전에 끈 것이 문서에 있다
  store.adoptDeviceSettings();
  fill();
  localStorage.setItem("bible-sunset-place", raw);
  store.saveSetting("sunsetPlace", PLACE);
  store.adoptDeviceSettings();
  assert.equal(localStorage.getItem("bible-sunset-place"), raw, "켠 것이 꺼지지 않는다");
  localStorage.setItem = write;
  store.adoptDeviceSettings();
  assert.deepEqual(plain(store.loadLocal().settings.sunsetPlace.v), PLACE);
  assert.equal(localStorage.getItem("bible-sunset-place"), raw);
  // 저장하지 못한 뒤 2.4.x가 바꾼 위치는 보내지 않는다(§3)
  fill();
  localStorage.setItem("bible-sunset-place", JSON.stringify({ ...PLACE, lat: 35.2 }));
  store.saveSetting("sunsetPlace", { ...PLACE, lat: 35.2 });
  localStorage.setItem = write;
  localStorage.setItem("bible-sunset-place", JSON.stringify({ ...PLACE, lat: 33.5 }));
  store.adoptDeviceSettings();
  assert.deepEqual(plain(store.loadLocal().settings.sunsetPlace.v), PLACE);
});

test("adoptDeviceSettings: 브라우저가 키 하나를 거절해도 나머지 키에는 문서의 값을 쓴다(ADR-112 §2)", () => {
  const { store, localStorage } = load({
    "bible-bookmark-sort": "title", "bible-sunset-place": JSON.stringify(PLACE),
    "bible-bookmarks-v2": JSON.stringify(doc({ settings: { bookmarkSort: { v: "modified", _u: 5 }, sunsetPlace: { v: false, _u: 5 } } })),
  });
  const write = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    if (k === "bible-bookmark-sort") throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    write.call(localStorage, k, v);
  };
  store.adoptDeviceSettings();
  assert.equal(localStorage.getItem("bible-sunset-place"), "false", "다른 기기에서 끈 위치를 계속 쓰지 않는다");
  localStorage.setItem = write;
  store.adoptDeviceSettings();
  assert.equal(localStorage.getItem("bible-bookmark-sort"), "modified");
  assert.equal(store.loadLocal().settings.bookmarkSort._u, 5, "쓰지 못한 키의 옛 값을 고른 값으로 세지 않는다");
});

test("adoptDeviceSettings: 동기화로 받은 값은 다음에 열 때 이 기기에서 고른 값으로 세지 않는다(ADR-112 §2)", () => {
  const { store, localStorage } = load();
  store.adoptDeviceSettings();
  const got = store.loadLocal();
  Object.assign(got.settings, { bookmarkSort: { v: "title", _u: 7 }, autoUpdate: { v: false, _u: 7 }, sunsetPlace: { v: false, _u: 7 } });
  store.saveLocal(got);
  store.applyToLegacyKeys(got);
  store.adoptDeviceSettings();
  const s = store.loadLocal().settings;
  for (const k of ["bookmarkSort", "autoUpdate", "sunsetPlace"]) assert.equal(s[k]._u, 7, k);
  assert.equal(localStorage.getItem("bible-bookmark-sort"), "title");
});

test("처음 문서를 만들 때도 전에 저장한 위치는 옮기지 않는다(ADR-112 §3)", () => {
  const { store, localStorage } = load({ "bible-sunset-place": JSON.stringify(PLACE), "bible-font-size": "20" });
  store.migrateLegacyIfNeeded();
  const s = storedDoc(localStorage).settings;
  assert.equal(s.fontSize.v, 20);
  assert.equal(s.sunsetPlace?.v ?? null, null);
  assert.ok(!localStorage.getItem("bible-bookmarks-v2").includes("Asia/Seoul"));
});

test("없앤 설정 colorScheme은 문서에 그대로 남고, 기기의 옛 값도 바꾸지 않는다(ADR-088 §5)", () => {
  // 2.4까지의 앱이 드라이브에 쓴 값이다. 옛 버전의 기기와 함께 쓰거나 앞 버전으로 되돌리면 그 앱이 다시 읽는다.
  const { store, localStorage } = load({ "bible-color-scheme": "red" });
  store.migrateLegacyIfNeeded();
  assert.equal("colorScheme" in storedDoc(localStorage).settings, false);
  const merged = store.mergeDocs(store.loadLocal(), doc({ settings: { colorScheme: { v: "green", _u: 5 } } }));
  assert.deepEqual(plain(merged.settings.colorScheme), { v: "green", _u: 5 });
  store.saveLocal(merged);
  store.applyToLegacyKeys(merged);
  store.sweepRetiredSettings();
  assert.equal(store.loadLocal().settings.colorScheme.v, "green");
  assert.equal(localStorage.getItem("bible-color-scheme"), "red");
});

test("두 글꼴은 동기화하지 않는다 — 옛 키를 문서로 옮기지 않고, 받은 값은 기기의 키에 쓰지 않는다(ADR-101 §8)", () => {
  const { store, localStorage } = load({ "bible-ui-font": "suit", "bible-body-font": "gowun-batang", "bible-font-size": "20" });
  store.migrateLegacyIfNeeded();
  const moved = storedDoc(localStorage).settings;
  assert.equal("uiFont" in moved, false);
  assert.equal("bodyFont" in moved, false);
  assert.deepEqual(moved.fontSize, { v: 20, _u: 0 });   // 글자 크기는 그대로 옮긴다
  // 이 결정 전의 3.0 빌드를 쓰는 기기가 올린 설정 파일
  const merged = store.mergeDocs(store.loadLocal(), doc({ settings: {
    uiFont: { v: "pretendard", _u: 5 }, bodyFont: { v: "maruburi", _u: 5 },
    fontSize: { v: 22, _u: 5 }, theme: { v: "dark", _u: 5 },
  } }));
  assert.deepEqual(plain(store.applyToLegacyKeys(merged)), []);
  assert.equal(localStorage.getItem("bible-ui-font"), "suit");
  assert.equal(localStorage.getItem("bible-body-font"), "gowun-batang");
  assert.equal(localStorage.getItem("bible-font-size"), "22");   // 글자 크기와 테마는 받는다
  assert.equal(localStorage.getItem("bible-theme"), "dark");
});

test("3.0 빌드가 쓴 두 글꼴은 문서에 그대로 남아 다음 파일로 옮겨 가고, 정리에도 지워지지 않는다(ADR-101 §8)", () => {
  // 이 기기가 업데이트 전에 쓴 값(3)과, 아직 업데이트하지 않은 기기가 나중에 바꾼 값(9)
  const { store, localStorage } = load();
  const here = doc({ settings: { uiFont: { v: "suit", _u: 3 }, theme: { v: "light", _u: 3 } } });
  const old = doc({ settings: { uiFont: { v: "maruburi", _u: 9 }, bodyFont: { v: "noto-sans", _u: 9 }, theme: { v: "dark", _u: 9 } } });
  const third = doc({ settings: { fontSize: { v: 24, _u: 7 } } });
  const merged = store.mergeAll(here, [old, third]);
  assert.deepEqual(plain(merged.settings.uiFont), { v: "maruburi", _u: 9 });   // 모르는 설정 항목처럼 늦은 쪽이 남는다
  assert.deepEqual(plain(merged.settings.bodyFont), { v: "noto-sans", _u: 9 });
  assert.deepEqual(plain(merged.settings.theme), { v: "dark", _u: 9 });   // 다른 설정의 병합은 그대로다
  assert.deepEqual(plain(merged.settings.fontSize), { v: 24, _u: 7 });
  // 합치는 차례가 달라도 같다
  assert.equal(store.dataHash(store.mergeAll(here, [third, old])), store.dataHash(merged));
  assert.equal(store.saveLocal(merged), "saved");
  store.sweepRetiredSettings(0);   // 값이 있는 항목은 정리하지 않는다
  assert.deepEqual(plain(store.loadLocal().settings.uiFont), { v: "maruburi", _u: 9 });
  assert.equal(localStorage.getItem("bible-ui-font"), null);
  // 이 기기가 올리는 설정 파일에도 그대로 실린다(ADR-081 §7의 정리가 옮겨 담는 것도 이 파일이다)
  const { files } = loadDriveFiles();
  const settingsFile = files.ownFiles(store.loadLocal(), "A").find((f) => f.kind === "settings").data;
  assert.deepEqual(plain(settingsFile.uiFont), { v: "maruburi", _u: 9 });
  assert.deepEqual(plain(settingsFile.bodyFont), { v: "noto-sans", _u: 9 });
});

test("세례명은 동기화하는 설정이다 — 옛 키를 옮기고, 받은 식별자와 해제(빈 문자열)를 기기에 쓴다(ADR-041 §5, §8)", () => {
  const { store, localStorage } = load({ "bible-baptismal-saint": "2345e6" });
  store.migrateLegacyIfNeeded();
  assert.deepEqual(storedDoc(localStorage).settings.baptismalSaint, { v: "2345e6", _u: 0 });   // 숫자로 읽히는 식별자도 글자 그대로
  store.applyToLegacyKeys(doc({ settings: { baptismalSaint: { v: "", _u: 2 } } }));
  assert.equal(localStorage.getItem("bible-baptismal-saint"), "");
  store.applyToLegacyKeys(doc({ settings: { baptismalSaint: { v: "vmbkfb", _u: 3 } } }));
  assert.equal(localStorage.getItem("bible-baptismal-saint"), "vmbkfb");
});

test("옛 키를 옮길 때 JSON으로 읽어 같은 글자로 돌아오지 않는 값은 문자열 그대로 옮긴다(ADR-041 §6)", () => {
  // JSON으로 읽으면 "2345e6"은 2345000000, "2e9999"는 Infinity(쓰면 "null")가 된다
  for (const id of ["2345e6", "2e9999", "jqdnsv"]) {
    const { store, localStorage } = load({ "bible-parish": id });
    store.migrateLegacyIfNeeded();
    const saved = storedDoc(localStorage);
    assert.deepEqual(saved.settings.parish, { v: id, _u: 0 });
    store.applyToLegacyKeys(saved);
    assert.equal(localStorage.getItem("bible-parish"), id);
  }
  // 같은 글자로 돌아오는 값은 전처럼 JSON 값이다. 숫자만으로 된 식별자도 기기에 다시 쓰면 같은 글자다
  const { store, localStorage } = load({ "bible-parish": "234567", "bible-font-size": "18", "bible-cite-show": "true", "bible-theme": "dark" });
  store.migrateLegacyIfNeeded();
  const saved = storedDoc(localStorage);
  assert.deepEqual([saved.settings.parish.v, saved.settings.fontSize.v, saved.settings.citeShow.v, saved.settings.theme.v], [234567, 18, true, "dark"]);
  store.applyToLegacyKeys(saved);
  assert.equal(localStorage.getItem("bible-parish"), "234567");
});

// ── 저장 결과 (known-issues §15.4, 실패를 성공과 같은 값으로 돌려주지 않는다) ──

test("applyToLegacyKeys는 브라우저가 거절한 키를 돌려주고, 나머지 키는 그대로 쓴다", () => {
  const { store, localStorage } = load();
  const setItem = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    if (k === "bible-theme") throw Object.assign(new Error("refused"), { name: "QuotaExceededError" });
    setItem(k, v);
  };
  const refused = store.applyToLegacyKeys(doc({
    settings: { theme: { v: "dark", _u: 1 }, bookOrder: { v: "vulgate", _u: 1 } },
    lastRead: { v: { bookId: "john", chapter: 3 }, _u: 1 },
    items: { a: { id: "a", type: "folder", name: "가", parentId: null, _order: 0, _u: 1 } },
  }));
  assert.deepEqual(plain(refused), ["bible-theme"]);
  assert.equal(localStorage.getItem("bible-book-order"), "vulgate", "거절된 키 뒤의 설정도 쓴다");
  assert.equal(JSON.parse(localStorage.getItem("bible-last-read")).bookId, "john");
  assert.deepEqual(JSON.parse(localStorage.getItem("bible-bookmarks")).map((n) => n.id), ["a"]);
});

test("saveLocal과 saveBookmarks는 저장했으면 saved를 돌려준다", () => {
  const { store } = load();
  assert.equal(store.saveLocal(doc()), "saved");
  assert.equal(store.saveBookmarks([{ type: "folder", id: "f", name: "가", children: [] }]), "saved");
  assert.deepEqual(plain(store.loadBookmarks()).map((n) => n.id), ["f"]);
});

test("브라우저가 쓰기를 거절하면 저장 공간이 찼을 때는 full, 그 밖에는 failed를 돌려주고 이전 문서는 그대로다", () => {
  for (const [name, outcome] of [["QuotaExceededError", "full"], ["SecurityError", "failed"]]) {
    const { store, localStorage } = load();
    store.saveBookmarks([{ type: "folder", id: "before", name: "가", children: [] }]);
    localStorage.setItem = () => { throw Object.assign(new Error("refused"), { name }); };
    assert.equal(store.saveLocal(doc()), outcome, name);
    assert.equal(store.saveBookmarks([{ type: "folder", id: "after", name: "나", children: [] }]), outcome, name);
    assert.deepEqual(plain(store.loadBookmarks()).map((n) => n.id), ["before"], name);
  }
});

// ── 계정이 바뀐 페이지의 쓰기 막기 (ADR-082 §2) ──

test("saveLocal은 기억한 계정이 이 페이지가 아는 계정과 다르면 쓰지 않는다", () => {
  const A = "a".repeat(32);
  const B = "b".repeat(32);
  const before = JSON.stringify(doc({ settings: { theme: { v: "light", _u: 1 } } }));
  const next = doc({ settings: { theme: { v: "dark", _u: 2 } }, items: { x: { id: "x", type: "folder", name: "가", parentId: null, _order: 0, _u: 2 } } });
  /** @param {any} page @param {string} name */
  const refuses = (page, name) => {
    assert.equal(page.store.saveLocal(next), "failed", name);
    assert.equal(page.localStorage.getItem("bible-bookmarks-v2"), before, name);
    const refused = plain(page.store.applyToLegacyKeys(next));
    assert.deepEqual(refused, ["bible-theme", "bible-bookmarks"], name);
    assert.equal(page.localStorage.getItem("bible-theme"), "light", name);
    assert.equal(page.localStorage.getItem("bible-bookmarks"), null, name);
  };
  const initialStorage = { "bible-sync-account": JSON.stringify({ hash: A }), "bible-bookmarks-v2": before, "bible-theme": "light" };

  const page = loadAccounts({ initialStorage });
  assert.equal(page.accounts.writable(), true);
  loadAccounts({ shareWith: page }).accounts.settle(B);
  refuses(page, "다른 탭이 다른 계정으로 로그인한 페이지");

  // 처음 로그인에서 합친 페이지는 다시 불러오지 않고 그대로 저장한다.
  const fresh = loadAccounts({ initialStorage: { "bible-bookmarks-v2": before, "bible-theme": "light" } });
  assert.equal(fresh.accounts.settle(A), "adopted");
  assert.equal(fresh.store.saveLocal(next), "saved");
  assert.deepEqual(plain(fresh.store.applyToLegacyKeys(next)), []);
  assert.equal(fresh.localStorage.getItem("bible-theme"), "dark");

  // 다른 탭이 합친 것은 이 페이지가 모르는 계정이다.
  const stale = loadAccounts({ initialStorage: { "bible-bookmarks-v2": before, "bible-theme": "light" } });
  loadAccounts({ shareWith: stale }).accounts.settle(A);
  refuses(stale, "다른 탭이 합친 페이지");
});

test("dropReminderGroup: 앞의 계정의 그룹 비밀값을 빼서, 새 계정의 Drive로 가지도 그 값을 이기지도 않는다", () => {
  const { store, localStorage } = load({
    "bible-bookmarks-v2": JSON.stringify(doc({ settings: { theme: { v: "dark", _u: 5 }, reminderGroup: { v: "OLD", _u: 9 } } })), "bible-reminder-group": "OLD",
  });
  store.dropReminderGroup();
  assert.equal(localStorage.getItem("bible-reminder-group"), null);
  const mine = store.loadLocal();
  assert.deepEqual([plain(mine.settings.reminderGroup), plain(mine.settings.theme)], [{ v: null, _u: 0 }, { v: "dark", _u: 5 }]);
  const merged = store.mergeDocs(mine, doc({ settings: { reminderGroup: { v: "THEIRS", _u: 3 } } }));
  assert.equal(merged.settings.reminderGroup.v, "THEIRS");
});

test("계정 모듈이 없으면 saveLocal은 지금처럼 쓴다", () => {
  const { store, localStorage } = load({ "bible-sync-account": "{}" });
  assert.equal(store.saveLocal(doc()), "saved");
  assert.notEqual(localStorage.getItem("bible-bookmarks-v2"), null);
});

// ── 옛 키의 목록 옮기기 (known-issues §34) ──
// 2026-05-04 전의 버전은 북마크를 옛 키(bible-bookmarks)에만 두었다. 옮기는 저장이 거절되면 동기화 저장소 키가 없는 채로
// 남아 빈 목록이 보였고, 읽던 위치의 저장이 그 키를 만든 뒤로는 옮기기를 다시 하지 않아 다음 북마크 저장이 옛 목록을 지웠다.

const legacyBm = (i) => ({ type: "bookmark", id: `b${i}`, bookId: "john", chapter: 3, verseSpec: String(i + 1), label: `요한 3:${i + 1}` });
const LEGACY_LIST = [
  { type: "folder", id: "f", name: "폴더", children: [legacyBm(100)] },
  ...Array.from({ length: 50 }, (_, i) => legacyBm(i)),
];
const treeIds = (tree) => tree.flatMap((n) => [n.id, ...treeIds(n.children ?? [])]);
const LEGACY_IDS = treeIds(LEGACY_LIST);
const storedDoc = (localStorage) => JSON.parse(localStorage.getItem("bible-bookmarks-v2"));

// 키와 값을 합쳐 지금보다 `room`자를 넘게 늘리는 쓰기를 거절한다 — 저장 공간이 찬 브라우저처럼.
function fillStorage(localStorage, room) {
  const raw = localStorage._raw;
  const size = () => Object.entries(raw).reduce((n, [k, v]) => n + k.length + v.length, 0);
  const limit = size() + room;
  localStorage.setItem = (k, v) => {
    const value = String(v);
    if (size() - (k in raw ? k.length + raw[k].length : 0) + k.length + value.length > limit) {
      throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    }
    raw[k] = value;
  };
}

test("옛 키에만 있는 목록은 시작할 때 동기화 저장소로 옮기고 옛 키는 그대로 둔다 — 배열과 _version 1 형식 모두", () => {
  for (const legacy of [LEGACY_LIST, { _version: 1, items: LEGACY_LIST }]) {
    const raw = JSON.stringify(legacy);
    const { store, localStorage } = load({ "bible-bookmarks": raw, "bible-theme": "dark" });
    store.migrateLegacyIfNeeded();
    const saved = storedDoc(localStorage);
    assert.deepEqual(Object.keys(saved.bookmarks.items).sort(), [...LEGACY_IDS].sort());
    assert.deepEqual(saved.settings.theme, { v: "dark", _u: 0 });
    assert.equal(localStorage.getItem("bible-bookmarks"), raw);
    assert.ok(localStorage.getItem("bible-sync-meta"));
  }
});

test("옮기는 저장이 거절되면 옛 키의 목록을 보이고, 읽던 위치는 옛 목록 없이 저장해 옮기기가 남는다", () => {
  const { store, localStorage } = load({ "bible-bookmarks": JSON.stringify(LEGACY_LIST) });
  fillStorage(localStorage, 1000);   // 옛 목록 없는 문서와 기기 id는 들어가고, 목록을 옮긴 문서는 들어가지 않는다
  store.migrateLegacyIfNeeded();
  assert.equal(localStorage.getItem("bible-bookmarks-v2"), null);
  assert.deepEqual(treeIds(plain(store.loadBookmarks())), LEGACY_IDS);
  // 고치기 전에는 이 저장이 만든 키를 보고 옮겼다고 판단해, 그 뒤로 옮기기를 다시 하지 않았다.
  store.saveLastRead({ bookId: "john", chapter: 3 });
  assert.deepEqual(Object.keys(storedDoc(localStorage).bookmarks.items), []);
  assert.equal(storedDoc(localStorage).lastRead.v.bookId, "john");
  store.migrateLegacyIfNeeded();
  assert.deepEqual(treeIds(plain(store.loadBookmarks())), LEGACY_IDS);
  // 북마크를 더해도, 하나를 지워도 저장 공간이 차 거절된다 — storage.js saveBookmarks는 그때 옛 키를 쓰지 않는다
  // (ADR-015 D7). 옛 키가 자리를 그대로 차지하고 지운 항목마다 삭제 기록이 남아, 한 번에 많이 지워야 저장된다.
  assert.equal(store.saveBookmarks([...store.loadBookmarks(), legacyBm(999)]), "full");
  assert.equal(store.saveBookmarks(store.loadBookmarks().slice(1)), "full");
  assert.deepEqual(treeIds(plain(store.loadBookmarks())), LEGACY_IDS);
});

test("옮기지 못한 뒤 저장 공간이 생기면 다음 시작 때 옮기고, 그 전에 들어간 북마크 저장도 옛 목록과 함께 저장한다", () => {
  for (const next of ["start", "save"]) {
    const lastRead = { bookId: "john", chapter: 3 };
    const { store, localStorage } = load({
      "bible-bookmarks": JSON.stringify(LEGACY_LIST), "bible-last-read": JSON.stringify(lastRead),
    });
    const setItem = localStorage.setItem;
    fillStorage(localStorage, 1000);
    store.migrateLegacyIfNeeded();
    localStorage.setItem = setItem;
    if (next === "start") store.migrateLegacyIfNeeded();
    else assert.equal(store.saveBookmarks([...store.loadBookmarks(), legacyBm(999)]), "saved");
    const saved = storedDoc(localStorage);
    const expected = next === "start" ? LEGACY_IDS : [...LEGACY_IDS, "b999"];
    assert.deepEqual(Object.keys(saved.bookmarks.items).sort(), [...expected].sort(), next);
    assert.deepEqual(saved.lastRead, { v: lastRead, _u: 0 }, next);
  }
});

test("옮기지 못한 동안 바꾼 설정과 읽던 위치는 옮긴 뒤에도 남는다", () => {
  // 고치기 전 버전이 빈 목록으로 만든 동기화 저장소. 옛 목록을 담아 저장하면 거절되어, 옮긴 뒤 저장된 옛 값으로 돌아갔다.
  const { store, localStorage } = load({
    "bible-bookmarks": JSON.stringify(LEGACY_LIST),
    "bible-bookmarks-v2": JSON.stringify(doc({ settings: { theme: { v: "light", _u: 100 } }, lastRead: { v: { bookId: "gen", chapter: 1 }, _u: 100 } })),
  });
  const setItem = localStorage.setItem;
  fillStorage(localStorage, 1000);
  store.saveSetting("theme", "dark");
  store.saveLastRead({ bookId: "rev", chapter: 22 });
  localStorage.setItem = setItem;
  store.migrateLegacyIfNeeded();
  const saved = storedDoc(localStorage);
  assert.equal(Object.keys(saved.bookmarks.items).length, LEGACY_IDS.length);
  assert.equal(saved.settings.theme.v, "dark");
  assert.equal(saved.lastRead.v.bookId, "rev");
});

test("고치기 전 버전이 빈 목록으로 만든 동기화 저장소도 옛 키의 목록을 읽고, 다음 시작 때 옮긴다", () => {
  const lastRead = { v: { bookId: "john", chapter: 3 }, _u: 500 };
  const { store, localStorage } = load({
    "bible-bookmarks": JSON.stringify(LEGACY_LIST),
    "bible-bookmarks-v2": JSON.stringify(doc({ lastRead })),
  });
  assert.deepEqual(treeIds(plain(store.loadBookmarks())), LEGACY_IDS);
  store.migrateLegacyIfNeeded();
  const saved = storedDoc(localStorage);
  assert.deepEqual(Object.keys(saved.bookmarks.items).sort(), [...LEGACY_IDS].sort());
  assert.deepEqual(saved.lastRead, lastRead);
});

test("북마크 기록이 하나라도 있거나 옛 키에 목록이 없으면 옛 키를 읽지 않고, 시작할 때 다시 저장하지도 않는다", () => {
  const stale = JSON.stringify([legacyBm(7)]);   // 옛 키는 두 번째 사본이라 늦을 수 있다(ADR-015 D7)
  const item = { ...legacyBm(1), id: "a", parentId: null, _order: 0, _u: 100 };
  for (const [v2, legacy, expected] of [
    [doc({ items: { a: item } }), stale, ["a"]],
    [doc({ tombstones: { b7: 100 } }), stale, []],
    [doc(), "[]", []],
    [doc(), null, []],
    [doc(), "[null]", []],   // 북마크로 읽히는 것이 없다
  ]) {
    const { store, localStorage } = load({ "bible-bookmarks-v2": JSON.stringify(v2), ...(legacy ? { "bible-bookmarks": legacy } : {}) });
    assert.deepEqual(treeIds(plain(store.loadBookmarks())), expected, legacy);
    let writes = 0;
    const setItem = localStorage.setItem;
    localStorage.setItem = (k, v) => { if (k === "bible-bookmarks-v2") writes++; setItem(k, v); };
    store.migrateLegacyIfNeeded();
    assert.equal(writes, 0, legacy);
  }
});

test("옛 목록에 북마크가 아닌 항목이 있어도 앞의 항목은 옮기고, 저장된 설정과 읽던 위치를 지우지 않는다", () => {
  const settings = { theme: { v: "dark", _u: 100 } };
  const lastRead = { v: { bookId: "rev", chapter: 22 }, _u: 100 };
  const { store, localStorage } = load({
    "bible-bookmarks": JSON.stringify([legacyBm(1), null, legacyBm(2)]),
    "bible-bookmarks-v2": JSON.stringify(doc({ settings, lastRead })),
  });
  assert.deepEqual(treeIds(plain(store.loadBookmarks())), ["b1"]);
  store.migrateLegacyIfNeeded();
  const saved = storedDoc(localStorage);
  assert.deepEqual(Object.keys(saved.bookmarks.items), ["b1"]);
  assert.deepEqual(saved.settings.theme, settings.theme);
  assert.deepEqual(saved.lastRead, lastRead);
});

test("저장소를 읽을 수 없거나 꽉 차 기기 id를 저장하지 못해도 시작을 멈추지 않고, 한 번 연 동안 기기 id가 같다", () => {
  const { store, localStorage } = load({ "bible-bookmarks": JSON.stringify(LEGACY_LIST) });
  localStorage.setItem = () => { throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); };
  assert.doesNotThrow(() => store.migrateLegacyIfNeeded());
  assert.deepEqual(treeIds(plain(store.loadBookmarks())), LEGACY_IDS);
  assert.equal(store.getDeviceId(), store.getDeviceId());
  const blocked = load();
  blocked.localStorage.getItem = () => { throw Object.assign(new Error("blocked"), { name: "SecurityError" }); };
  assert.doesNotThrow(() => blocked.store.migrateLegacyIfNeeded());
});

test("옛 키에서 읽은 항목은 수정 시각이 0이라, 병합하면 다른 기기의 수정과 삭제가 남는다", () => {
  const { store } = load({ "bible-bookmarks": JSON.stringify(LEGACY_LIST) });
  const local = store.loadLocal();
  assert.deepEqual([...new Set(Object.values(local.bookmarks.items).map((n) => n._u))], [0]);
  const edited = { ...local.bookmarks.items.b1, label: "다른 기기에서 고침", _u: 2000 };
  const merged = store.mergeDocs(local, doc({ items: { b1: edited }, tombstones: { b2: 2000 } }), "device-a");
  assert.equal(merged.bookmarks.items.b1.label, "다른 기기에서 고침");
  assert.equal("b2" in merged.bookmarks.items, false);
  assert.equal(merged.bookmarks.tombstones.b2, 2000);
});

// ── 저장 전 크기 계산 (ADR-040 — 북마크 가져오기의 크기 검사) ──

test("projectedBookmarksEntry는 saveBookmarks가 쓸 항목의 글자 수 그대로다 — 쓰지는 않는다", () => {
  // 자식마다 되풀이되는 부모 id(1,000자), 바뀌지 않은 다시 저장(_u 유지), 덮어써 생기는 삭제 기록까지.
  const { store, localStorage } = load();
  const bm = (id) => ({ type: "bookmark", id, bookId: "john", chapter: 3, verseSpec: "16", label: "요한 3:16" });
  const longId = "f".repeat(1000);
  const first = [{ type: "folder", id: longId, name: "긴 id", children: [bm("a"), bm("b")] }, bm("c")];
  const second = [bm("d"), { type: "folder", id: "g", name: "", children: [] }];
  const occurrences = (id) => localStorage.getItem("bible-bookmarks-v2").split(id).length - 1;
  for (const [tree, longIds] of [[first, 4], [first, 4], [second, 1]]) {
    const before = JSON.stringify(localStorage._raw);
    const entry = store.projectedBookmarksEntry(tree);
    assert.equal(JSON.stringify(localStorage._raw), before);
    store.saveBookmarks(tree);
    assert.equal(entry.key, "bible-bookmarks-v2");
    assert.equal(entry.chars, entry.key.length + localStorage.getItem(entry.key).length);
    assert.deepEqual(plain(entry.givesUp), [], "저장 공간이 차도 먼저 지우는 키가 없다(기준 목록은 2단계에서 없앴다)");
    // 폴더의 키 · id, 자식 둘의 parentId — 덮어쓴 뒤에는 삭제 기록의 키 하나
    assert.equal(occurrences(longId), longIds);
  }
});

// ── __proto__ 검사 ──
// JSON.parse 는 "__proto__" 를 own key 로 만들 수 있고, 그 키를 그대로 대입하면
// 병합 결과 객체의 프로토타입이 바뀐다(키 탈락 + 오염). 병합은 이 키를 무시한다.

test("원격 settings 의 __proto__ 키는 병합에서 무시된다", () => {
  const { store } = load();
  const evil = doc();
  evil.settings = JSON.parse('{"__proto__": { "v": "polluted", "_u": 999 }}');
  const merged = store.mergeDocs(doc(), evil, "device-a");
  assert.equal(Object.prototype.hasOwnProperty.call(merged.settings, "__proto__"), false);
  // 프로토타입이 바뀌었다면 v 가 상속 프로퍼티로 보인다
  assert.equal(merged.settings.v, undefined);
});

test("원격 북마크의 __proto__ id 는 병합에서 무시된다", () => {
  const { store } = load();
  const evil = doc();
  evil.bookmarks.items = JSON.parse(
    '{"__proto__": { "id": "__proto__", "type": "bookmark", "_u": 100 }}',
  );
  const merged = store.mergeDocs(doc(), evil, "device-a");
  assert.equal(Object.prototype.hasOwnProperty.call(merged.bookmarks.items, "__proto__"), false);
  assert.equal(merged.bookmarks.items.id, undefined);
});

// ── 기본 속성 이름의 id (known-issues §15.2) ──
// 저장소는 id를 일반 객체의 키로 쓴다. 일반 객체는 toString · constructor 같은 이름에 Object.prototype에서
// 물려받은 함수로 답하므로, 그 이름의 id가 하나만 있어도 목록 전체를 읽지 못했다(2026-10-19 실측). 가져오기
// 검사(ADR-040)가 없던 버전(1.6.4 이하)에서 들인 기록은 동기화로 지금 버전에도 들어온다.

/** @param {string} id @param {number} [_u] */
const flatBm = (id, _u = 5) =>
  ({ type: "bookmark", id, bookId: "gen", chapter: 1, verseSpec: "all", parentId: null, _order: 0, _u });

test("기본 속성 이름의 id도 저장했다 다시 읽으면 그대로다 — 폴더와 그 안의 항목까지", () => {
  const { store } = load();
  const tree = [
    { type: "folder", id: "toString", name: "가", children: [
      { type: "bookmark", id: "constructor", bookId: "gen", chapter: 1, verseSpec: "all" },
      { type: "folder", id: "hasOwnProperty", name: "나", children: [] },
    ] },
    { type: "bookmark", id: "valueOf", bookId: "exo", chapter: 2, verseSpec: "all" },
  ];
  store.saveBookmarks(tree);
  assert.deepEqual(plain(store.loadBookmarks()), tree);
});

test("applyToLegacyKeys도 기본 속성 이름의 id에서 멈추지 않고 옛 키에 트리를 쓴다", () => {
  const { store, localStorage } = load();
  store.applyToLegacyKeys(doc({ items: {
    toString:    { type: "folder", id: "toString", name: "가", parentId: null, _order: 0, _u: 5 },
    constructor: { ...flatBm("constructor"), parentId: "toString" },
  } }));
  assert.deepEqual(JSON.parse(localStorage.getItem("bible-bookmarks")), [
    { type: "folder", id: "toString", name: "가", children: [
      { type: "bookmark", id: "constructor", bookId: "gen", chapter: 1, verseSpec: "all" },
    ] },
  ]);
});

test("한쪽에만 있는 기본 속성 이름의 id도 병합 결과에 남는다", () => {
  // 없는 쪽에서 찾으면 물려받은 함수가 나와 삭제 시각이 NaN이 되고, 살아 있는 항목이 양쪽 모두 죽은 것으로 빠졌다.
  const { store } = load();
  const merged = store.mergeDocs(
    doc({ items: { constructor: flatBm("constructor") } }),
    doc({ items: { toString: flatBm("toString") } }),
    "device-a",
  );
  assert.deepEqual(Object.keys(merged.bookmarks.items).sort(), ["constructor", "toString"]);
});

test("기본 속성 이름의 id에도 더 새로운 삭제 표식이 항목을 지우고, 표식은 병합 결과에 남는다", () => {
  const { store } = load();
  const merged = store.mergeDocs(
    doc({ tombstones: { toString: 10 } }),
    doc({ items: { toString: flatBm("toString", 5) } }),
    "device-a",
  );
  assert.equal(Object.hasOwn(merged.bookmarks.items, "toString"), false);
  assert.equal(merged.bookmarks.tombstones.toString, 10);
});

test("기본 속성 이름의 id를 지우면 삭제 표식이 남는다 — 다른 기기에서도 지워진다", () => {
  const { store } = load();
  const bm = (id) => ({ type: "bookmark", id, bookId: "gen", chapter: 1, verseSpec: "all" });
  store.saveBookmarks([bm("toString"), bm("b")]);
  store.saveBookmarks([bm("b")]);
  const { items, tombstones } = store.loadLocal().bookmarks;
  assert.deepEqual(Object.keys(items), ["b"]);
  assert.equal(typeof tombstones.toString, "number");
  assert.equal(Object.hasOwn(tombstones, "toString"), true);
});

test("__proto__ id의 폴더는 저장하지 않고, 안의 항목은 그 폴더의 자리로 올려 저장한다", () => {
  // 이 id는 일반 객체에 넣으면 키가 되지 않고 객체의 프로토타입을 바꾼다. 병합처럼 저장소에 두지 않는다. 안의 항목까지
  // 버리면 다음 저장이 그 항목을 삭제 기록으로 바꿔 모든 기기에서 지운다(PR #438 리뷰).
  const { store } = load();
  const bm = (id) => ({ type: "bookmark", id, bookId: "gen", chapter: 1, verseSpec: "all" });
  store.saveBookmarks([
    bm("a"),
    { type: "folder", id: "__proto__", name: "가", children: [bm("b"), bm("c")] },
    { type: "folder", id: "f", name: "나", children: [{ type: "folder", id: "__proto__", name: "다", children: [bm("d")] }] },
  ]);
  assert.deepEqual(plain(store.loadBookmarks()), [
    bm("a"), bm("b"), bm("c"),
    { type: "folder", id: "f", name: "나", children: [bm("d")] },
  ]);
  assert.deepEqual(Object.keys(store.loadLocal().bookmarks.items).sort(), ["a", "b", "c", "d", "f"]);
});

test("__proto__ id의 폴더가 없으면 순서 값은 전과 같다 — 다시 저장해도 수정 시각이 오르지 않는다", () => {
  const { store } = load();
  const bm = (id) => ({ type: "bookmark", id, bookId: "gen", chapter: 1, verseSpec: "all" });
  store.saveBookmarks([bm("a"), { type: "folder", id: "f", name: "가", children: [bm("b")] }, bm("c")]);
  const before = plain(store.loadLocal().bookmarks.items);
  assert.deepEqual([before.a._order, before.f._order, before.c._order, before.b._order], [0, 1, 2, 0]);
  store.saveBookmarks(store.loadBookmarks());
  assert.deepEqual(plain(store.loadLocal().bookmarks.items), before);
});

test("고치기 전 버전이 남긴, 부모가 __proto__인 항목은 맨 위 항목 뒤에서 읽고 다음 저장에서 지우지 않는다", () => {
  // 옛 버전의 저장은 폴더만 잃고 자식은 부모 id "__proto__"로 남겼다. 그 부모는 어떤 항목의 id도 아니어서, 맨 위부터
  // 그리면 그 자식이 보이지 않았고 다음 저장이 그 자식을 삭제 기록으로 바꿨다(PR #438 리뷰). 그 자식의 순서 값은
  // 옛 폴더 안에서 매긴 것이라 맨 위 항목과 겹친다. 맨 위 항목 사이에 섞으면 손대지 않은 맨 위 항목의 순서가 바뀌어
  // 수정 시각이 오르고, 다른 기기의 수정을 덮어쓴다(2차 리뷰).
  const { store } = load({
    "bible-bookmarks-v2": JSON.stringify(doc({ items: {
      x: { ...flatBm("x"), parentId: "__proto__", _order: 0 },
      a: { ...flatBm("a"), _order: 0 },
      b: { ...flatBm("b"), _order: 1 },
      y: { ...flatBm("y"), parentId: "__proto__", _order: 1 },
    } })),
  });
  assert.deepEqual(plain(store.loadBookmarks()).map((n) => n.id), ["a", "b", "x", "y"]);
  store.saveBookmarks(store.loadBookmarks());
  const { items, tombstones } = store.loadLocal().bookmarks;
  assert.deepEqual(Object.keys(tombstones), []);
  assert.deepEqual([items.a._u, items.b._u], [5, 5]);     // the top level kept its order, so its times stand
  assert.deepEqual([items.x.parentId, items.x._order, items.y._order], [null, 2, 3]);
});

// ── 순서 값 (PR #438 리뷰, 사용자 결정 2026-10-26) ──
// 저장은 목록을 통째로 다시 펼친다. 순서 값을 0부터 다시 매기면, 지우거나 옮긴 항목 뒤의 손대지 않은 항목까지 값이
// 바뀌어 수정 시각이 오르고, 다른 기기에서 그 항목을 고친 것을 덮어쓴다. 앞뒤 순서가 그대로인 항목은 값을 그대로 둔다.

/** @param {Record<string, [number, string | null]>} spec  id → [_order, parentId] */
function seeded(spec) {
  const items = {};
  for (const [id, [order, parentId]] of Object.entries(spec)) {
    items[id] = id.startsWith("f")
      ? { type: "folder", id, name: id, parentId, _order: order, _u: 5 }
      : { ...flatBm(id), parentId, _order: order };
  }
  return load({ "bible-bookmarks-v2": JSON.stringify(doc({ items })) }).store;
}
const treeBm = (id) => ({ type: "bookmark", id, bookId: "gen", chapter: 1, verseSpec: "all" });
/** @param {any} store @param {string[]} ids */
const ordersOf = (store, ids) => ids.map((id) => store.loadLocal().bookmarks.items[id]._order);
/** @param {any} store @param {string[]} ids */
const keptOf = (store, ids) => ids.map((id) => store.loadLocal().bookmarks.items[id]._u === 5);

test("하나를 지우면 뒤의 항목은 순서 값도 수정 시각도 그대로다", () => {
  const store = seeded({ a: [0, null], b: [1, null], c: [2, null] });
  store.saveBookmarks([treeBm("a"), treeBm("c")]);
  assert.deepEqual(ordersOf(store, ["a", "c"]), [0, 2]);
  assert.deepEqual(keptOf(store, ["a", "c"]), [true, true]);
});

test("하나를 맨 앞으로 옮기면 그 항목만 새 값과 새 수정 시각을 받는다", () => {
  const store = seeded({ a: [0, null], b: [1, null], c: [2, null] });
  store.saveBookmarks([treeBm("c"), treeBm("a"), treeBm("b")]);
  assert.deepEqual(ordersOf(store, ["c", "a", "b"]), [-1, 0, 1]);
  assert.deepEqual(keptOf(store, ["c", "a", "b"]), [false, true, true]);
  assert.deepEqual(plain(store.loadBookmarks()).map((n) => n.id), ["c", "a", "b"]);
});

test("빈 번호가 없는 사이에 넣으면 소수를 쓰고, 끝에 더하면 다음 정수를 쓴다", () => {
  const store = seeded({ a: [0, null], b: [1, null] });
  store.saveBookmarks([treeBm("a"), treeBm("x"), treeBm("b"), treeBm("y")]);
  assert.deepEqual(ordersOf(store, ["a", "x", "b", "y"]), [0, 0.5, 1, 2]);
  assert.deepEqual(keptOf(store, ["a", "b"]), [true, true]);
  assert.deepEqual(plain(store.loadBookmarks()).map((n) => n.id), ["a", "x", "b", "y"]);
});

test("빈 번호가 있는 목록을 다시 저장해도 아무것도 바뀌지 않는다 — 병합 뒤 처음 저장할 때", () => {
  const store = seeded({ a: [0, null], c: [3, null], f1: [5, null], d: [0, "f1"], e: [4, "f1"] });
  const before = plain(store.loadLocal().bookmarks.items);
  store.saveBookmarks(store.loadBookmarks());
  assert.deepEqual(plain(store.loadLocal().bookmarks.items), before);
});

test("다른 폴더로 옮긴 항목은 그 폴더의 끝 값을 받고, 원래 폴더의 다른 항목은 그대로다", () => {
  const store = seeded({ a: [0, null], b: [1, null], f1: [2, null], d: [0, "f1"] });
  store.saveBookmarks([treeBm("b"), { type: "folder", id: "f1", name: "f1", children: [treeBm("d"), treeBm("a")] }]);
  const items = store.loadLocal().bookmarks.items;
  assert.deepEqual([items.a.parentId, items.a._order], ["f1", 1]);
  assert.deepEqual(keptOf(store, ["b", "f1", "d", "a"]), [true, true, true, false]);
});

test("순서 값이 같으면 id 순서로 놓는다 — 두 기기가 동시에 맨 앞으로 옮겨도 어느 기기에서나 같은 순서다", () => {
  // 두 기기가 서로 다른 항목을 맨 앞으로 옮기면 둘 다 같은 값(-1)을 받는다. 값이 같을 때 문서의 키 순서를 따르면,
  // 병합은 자기 기기의 키를 먼저 넣으므로 기기마다 순서가 달랐다(4차 리뷰).
  const store = seeded({ y: [-1, null], x: [-1, null], a: [0, null] });
  assert.deepEqual(plain(store.loadBookmarks()).map((n) => n.id), ["x", "y", "a"]);
});

test("값을 더 나눌 수 없으면 그 폴더만 0부터 다시 매긴다", () => {
  const store = seeded({ a: [1, null], b: [1 + Number.EPSILON, null] });
  store.saveBookmarks([treeBm("a"), treeBm("x"), treeBm("b")]);
  assert.deepEqual(ordersOf(store, ["a", "x", "b"]), [0, 1, 2]);
  assert.deepEqual(plain(store.loadBookmarks()).map((n) => n.id), ["a", "x", "b"]);
});

// ── 부모 잃은 항목 (known-issues §32, 사용자 결정 2026-11-07) ──
// 목록은 맨 위 항목부터 부모 식별자를 따라 다시 만든다. 한 기기가 지운 폴더에 다른 기기가 넣은 북마크는 병합 결과에서
// 부모를 잃고, 두 기기가 서로 모르고 두 폴더를 서로의 안으로 옮기면 병합 결과에서 두 폴더가 서로의 부모가 된다. 둘 다 그
// 목록에 들지 않아 보이지 않았고, 어느 기기든 다음 저장이 그 항목을 삭제 기록으로 바꿔 모든 기기에서 지웠다. 이제 그런
// 항목은 맨 위 항목 뒤에 보이고, 다음 저장에서 맨 위 항목으로 저장된다.

const T_LOST = Date.UTC(2026, 10, 7, 9);
const treeFolder = (id, children = []) => ({ type: "folder", id, name: id, children });
/** Merges `remote` into the device's stored document and saves the result, as a sync cycle does. */
function mergeInto(dev, remote) {
  const merged = plain(dev.store.mergeDocs(plain(dev.store.loadLocal()), plain(remote), "dev"));
  dev.store.saveLocal(merged);
  return merged;
}

// A와 B가 폴더 `f`(안에 `c`)를 함께 가진 뒤, A가 `f`를 지우고 그사이 B가 `f`에 `x`를 넣는다.
function deletedFolderCase() {
  const clock = { now: T_LOST };
  const A = loadStoreV2({ clock }), B = loadStoreV2({ clock });
  A.store.saveBookmarks([treeBm("a"), treeFolder("f", [treeBm("c")])]);
  B.store.saveLocal(plain(A.store.loadLocal()));
  clock.now += 1000;
  A.store.saveBookmarks([treeBm("a")]);
  clock.now += 1000;
  B.store.saveBookmarks([treeBm("a"), treeFolder("f", [treeBm("c"), treeBm("x")])]);
  return { clock, A, B };
}

test("한 기기가 지운 폴더에 다른 기기가 넣은 북마크는 병합 뒤 맨 위 항목 뒤에 보이고, 다음 저장에서 지우지 않고 맨 위 항목으로 저장한다", () => {
  const { clock, B, A } = deletedFolderCase();
  const merged = mergeInto(B, A.store.loadLocal());
  assert.equal(merged.bookmarks.items.x.parentId, "f", "병합 결과에서 x는 지워진 폴더를 부모로 둔다");
  assert.deepEqual(Object.keys(merged.bookmarks.tombstones).sort(), ["c", "f"]);
  assert.deepEqual(plain(B.store.loadBookmarks()), [treeBm("a"), treeBm("x")]);
  B.store.applyToLegacyKeys(merged);
  assert.deepEqual(JSON.parse(B.localStorage.getItem("bible-bookmarks")), [treeBm("a"), treeBm("x")], "옛 키의 사본에도 든다");

  const before = plain(B.store.loadLocal()).bookmarks.items;
  clock.now += 1000;
  B.store.saveBookmarks(B.store.loadBookmarks());
  const { items, tombstones } = plain(B.store.loadLocal()).bookmarks;
  assert.equal(Object.hasOwn(tombstones, "x"), false, "삭제 기록이 되지 않는다");
  assert.deepEqual([items.x.parentId, items.x._order], [null, 1]);
  assert.ok(items.x._u > before.x._u, "새 수정 시각을 받아 다른 기기로 간다");
  assert.equal(items.a._u, before.a._u, "손대지 않은 맨 위 항목은 수정 시각이 그대로다");
});

test("폴더를 지운 기기도 받은 북마크를 맨 위 항목 뒤에 보고, 한 기기가 저장해 맨 위 항목이 된 북마크는 다른 기기가 병합해도 남는다", () => {
  const { clock, A, B } = deletedFolderCase();
  mergeInto(B, A.store.loadLocal());                    // B가 동기화해 `x`를 드라이브에 올린다
  mergeInto(A, B.store.loadLocal());                    // 폴더를 지운 A가 받는다
  assert.deepEqual(plain(A.store.loadBookmarks()), [treeBm("a"), treeBm("x")]);

  clock.now += 1000;
  A.store.saveBookmarks([...A.store.loadBookmarks(), treeBm("d")]);   // A에서 무엇이든 저장한다
  const a = plain(A.store.loadLocal()).bookmarks;
  assert.equal(Object.hasOwn(a.tombstones, "x"), false);
  assert.equal(a.items.x.parentId, null);
  mergeInto(B, A.store.loadLocal());
  assert.deepEqual(plain(B.store.loadBookmarks()), [treeBm("a"), treeBm("x"), treeBm("d")]);
  assert.equal(plain(B.store.loadLocal()).bookmarks.items.x.parentId, null, "B의 x도 맨 위 항목이다");
});

test("두 기기가 서로 모르고 두 폴더를 서로의 안으로 옮기면, 먼저 옮긴 폴더의 부모 연결을 끊어 맨 위 항목 뒤에 보이고 두 기기가 같은 목록을 본다", () => {
  const clock = { now: T_LOST };
  const A = loadStoreV2({ clock }), B = loadStoreV2({ clock });
  A.store.saveBookmarks([treeBm("a"), treeFolder("fx", [treeBm("x1")]), treeFolder("fy", [treeBm("y1")])]);
  B.store.saveLocal(plain(A.store.loadLocal()));
  clock.now += 1000;
  A.store.saveBookmarks([treeBm("a"), treeFolder("fy", [treeBm("y1"), treeFolder("fx", [treeBm("x1")])])]);   // A가 `fx`를 `fy` 안으로 옮긴다
  clock.now += 1000;
  B.store.saveBookmarks([treeBm("a"), treeFolder("fx", [treeBm("x1"), treeFolder("fy", [treeBm("y1")])])]);   // B가 `fy`를 `fx` 안으로 옮긴다
  const docA = plain(A.store.loadLocal()), docB = plain(B.store.loadLocal());
  const toA = mergeInto(A, docB);
  mergeInto(B, docA);                                   // 병합은 자기 기기의 키를 먼저 넣으므로 두 문서는 키 순서가 다르다
  assert.deepEqual([toA.bookmarks.items.fx.parentId, toA.bookmarks.items.fy.parentId], ["fy", "fx"], "병합 결과에서 두 폴더가 서로의 부모다");

  // `fx`의 기록이 더 이르다(A가 먼저 옮겼다). 그 부모 연결을 끊으면 나중에 옮긴 B의 것(`fy`를 `fx` 안으로)이 남는다.
  const expected = [treeBm("a"), treeFolder("fx", [treeBm("x1"), treeFolder("fy", [treeBm("y1")])])];
  assert.deepEqual(plain(A.store.loadBookmarks()), expected);
  assert.deepEqual(plain(B.store.loadBookmarks()), expected);

  clock.now += 1000;
  A.store.saveBookmarks(A.store.loadBookmarks());
  const { items, tombstones } = plain(A.store.loadLocal()).bookmarks;
  assert.deepEqual(Object.keys(tombstones), [], "두 폴더와 그 안의 항목이 삭제 기록이 되지 않는다");
  assert.deepEqual([items.fx.parentId, items.fy.parentId], [null, "fx"]);
  mergeInto(B, A.store.loadLocal());
  assert.deepEqual(plain(B.store.loadBookmarks()), expected);
  assert.equal(plain(B.store.loadLocal()).bookmarks.items.fx.parentId, null);
});

/** A flat item: a folder when the id starts with "f" (as `seeded`), else a bookmark. */
const flatAt = (id, parentId, _order, _u = 5) => (id.startsWith("f")
  ? { type: "folder", id, name: id, parentId, _order, _u }
  : { ...flatBm(id, _u), parentId, _order });

test("부모를 잃은 항목은 잃은 부모의 식별자 순서로 묶어 맨 위 항목 뒤에 놓고, 묶음 안은 순서 값과 식별자 순서다. 부모가 __proto__인 항목도 같다", () => {
  const { store } = load();
  const items = {
    a: flatAt("a", null, 0), b: flatAt("b", null, 1),
    m: flatAt("m", "p2", 1), fn: flatAt("fn", "p2", 0), n1: flatAt("n1", "fn", 0),
    k: flatAt("k", "p1", 0),
    z: flatAt("z", "__proto__", 0),
  };
  const tree = plain(store.bookmarkTreeFromFlat(items));
  assert.deepEqual(treeIds(tree), ["a", "b", "z", "k", "fn", "n1", "m"]);
  assert.deepEqual(tree[4].children.map((n) => n.id), ["n1"], "아래 항목은 함께 온다");
  assert.deepEqual(plain(store.bookmarkTreeFromFlat(Object.fromEntries(Object.entries(items).reverse()))), tree);
});

test("고리는 수정 시각이 가장 이른 항목의 부모 연결을 끊고, 시각이 같으면 식별자가 작은 항목에서 끊는다. 고리 아래의 항목도 함께 온다", () => {
  const { store } = load();
  const items = {
    a: flatAt("a", null, 0),
    // `fp`의 부모는 `fr`, `fr`의 부모는 `fq`, `fq`의 부모는 `fp`이고 시각은 7, 9, 5다. 가장 이른 `fq`에서 끊는다.
    fp: flatAt("fp", "fr", 0, 7), fq: flatAt("fq", "fp", 0, 5), fr: flatAt("fr", "fq", 0, 9), h: flatAt("h", "fr", 1),
    // `fs`와 `ft`는 서로의 부모이고 시각이 같다. 식별자가 작은 `fs`에서 끊는다.
    fs: flatAt("fs", "ft", 0, 3), ft: flatAt("ft", "fs", 0, 3),
  };
  const tree = plain(store.bookmarkTreeFromFlat(items));
  assert.deepEqual(treeIds(tree), ["a", "fq", "fr", "fp", "h", "fs", "ft"]);
  assert.deepEqual(tree.map((n) => n.id), ["a", "fq", "fs"]);
  assert.deepEqual(plain(store.bookmarkTreeFromFlat(Object.fromEntries(Object.entries(items).reverse()))), tree);
});

test("부모 연결이 어떻든 살아 있는 항목은 모두 한 번씩 보이고, 문서의 키 순서가 달라도 같은 목록이다", () => {
  const { store } = load();
  let seed = 7;
  const rand = (n) => { seed = (seed * 48271) % 2147483647; return Math.floor((seed / 2147483647) * n); };
  for (let round = 0; round < 300; round++) {
    const count = 1 + rand(10);
    const ids = Array.from({ length: count }, (_, i) => (rand(2) ? "f" : "b") + i);
    const items = {};
    for (const id of ids) {
      const r = rand(count + 3);
      items[id] = flatAt(id, r < count ? ids[r] : [null, "gone", "__proto__"][r - count], rand(3), rand(4));
    }
    const tree = plain(store.bookmarkTreeFromFlat(items));
    assert.deepEqual([...treeIds(tree)].sort(), [...ids].sort(), JSON.stringify(items));
    const keys = Object.keys(items);
    for (let i = keys.length - 1; i > 0; i--) { const j = rand(i + 1); [keys[i], keys[j]] = [keys[j], keys[i]]; }
    const shuffled = Object.fromEntries(keys.map((k) => [k, items[k]]));
    assert.deepEqual(plain(store.bookmarkTreeFromFlat(shuffled)), tree, JSON.stringify(items));
  }
});

// ── 값을 null로 바꿔 둔 설정 키의 정리와 북마크 삭제 기록 (사용자 결정 2026-10-31, known-issues §39) ──
// 앱을 시작할 때의 정리(sweepRetiredSettings)는 값을 null로 바꿔 둔 지 30일이 지난 설정 키만 지운다. 북마크 삭제 기록도 지우던 때는(sweepTombstones)
// 다음 병합이 드라이브에서 그 기록을 다시 넣어 아무것도 줄어들지 않았고, 동기화를 끈 채 지운 북마크는, 지운 지 30일이 지난 뒤
// 동기화를 다시 켜면 드라이브에서 되살아났다.

const DAY = 864e5;

test("값을 null로 바꿔 둔 지 오래된 설정 키는 sweepRetiredSettings가 지운다", () => {
  // 설정 키를 없앨 때는 `{ v: null, _u: now }`를 쓰고, 30일 뒤 정리가 지운다.
  const { store } = load();
  store.saveLocal(doc({ settings: {
    "retired-setting": { v: null,   _u: 1 },          // 없앤 키의 표시, 30일이 지나 지운다
    theme:             { v: "dark", _u: 1 },          // 값이 있으면 나이와 무관하게 유지
    fontSize:          { v: null,   _u: 0 },          // _emptyDoc 기본값은 유지
    "fresh-null":      { v: null,   _u: Date.now() }, // 아직 30일 안 지난 `null`은 유지
  } }));
  store.sweepRetiredSettings();
  const s = store.loadLocal().settings;
  assert.equal("retired-setting" in s, false);
  assert.equal(s.theme.v, "dark");
  assert.deepEqual(plain(s.fontSize), { v: null, _u: 0 });
  assert.equal(s["fresh-null"].v, null);
});

test("sweepRetiredSettings는 북마크 삭제 기록을 지우지 않는다 — 40일이 지나도, 365일이 지나도", () => {
  const t0 = Date.UTC(2026, 9, 1);
  for (const days of [40, 365, 366]) {
    const { localStorage } = load({ "bible-bookmarks-v2": JSON.stringify(doc({
      tombstones: { gone: t0 },
      settings: { "retired-setting": { v: null, _u: t0 } },
    })) });
    const { store } = load({}, { localStorage, now: t0 + days * DAY });
    store.sweepRetiredSettings();
    const saved = plain(store.loadLocal());
    assert.deepEqual(saved.bookmarks.tombstones, { gone: t0 }, `${days}일`);
    assert.equal("retired-setting" in saved.settings, false, "값을 null로 바꿔 둔 설정 키는 그대로 지운다");
  }
});

test("동기화를 끈 채 지운 북마크는 40일 뒤 앱을 열고 다시 켜 병합해도 돌아오지 않는다", () => {
  const t0 = Date.UTC(2026, 9, 1);
  const tree = [treeBm("a1"), treeBm("a2")];
  const { store: before, localStorage } = load({}, { now: t0 });
  before.saveBookmarks(tree);
  const drive = { ...plain(before.loadLocal()), schemaVersion: 2, deviceId: "device-a" };   // 끄기 전 마지막으로 올린 파일
  const { store: off } = load({}, { localStorage, now: t0 + DAY });
  off.saveBookmarks([treeBm("a2")]);                                    // 끈 동안 지운다
  const { store: back } = load({}, { localStorage, now: t0 + 41 * DAY });
  back.sweepRetiredSettings();                                          // 앱을 연다
  const merged = plain(back.mergeDocs(back.loadLocal(), drive, "device-a"));   // 다시 켠 뒤 첫 병합
  assert.deepEqual(Object.keys(merged.bookmarks.items), ["a2"]);
  assert.equal(typeof merged.bookmarks.tombstones.a1, "number", "삭제 기록이 드라이브로 올라가 다른 기기에서도 지운다");
});

// ── 이전 수정 시각보다 늦은 시각으로 기록하기 (known-issues §39, 사용자 결정 2026-10-30) ──
// 새 수정 시각은 기기 시각과 「그 기록의 이전 수정 시각보다 1밀리초 늦은 시각」 가운데 늦은 쪽이다. 기기 시각만 기록하던 때는 시계가 느린 기기에서 받은 뒤
// 고친 내용이 먼저 고친 사본에 덮어써졌다.

const T = Date.UTC(2026, 9, 30, 12);          // 시계가 맞는 기기가 고친 시각
const SLOW = T - 10 * 60e3 + 60e3;            // 시계가 10분 느린 기기에서 1분 뒤
const bm = (extra = {}) => ({ id: "a", type: "bookmark", bookId: "gen", chapter: 1, note: "", parentId: null, _order: 0, _u: T, ...extra });
const stored = (d) => ({ "bible-bookmarks-v2": JSON.stringify(d) });
const remoteWith = (d) => ({ ...d, schemaVersion: 2, deviceId: "other" });

test("시계가 느린 기기가 받은 북마크를 고치면 이전 수정 시각보다 늦은 시각으로 기록하고, 병합하면 그 편집이 남는다", () => {
  const received = doc({ items: { a: bm() } });
  const { store } = load(stored(received), { now: SLOW });
  const tree = store.loadBookmarks();
  tree[0].note = "느린 기기가 나중에 고침";
  store.saveBookmarks(tree);
  const local = plain(store.loadLocal());
  assert.equal(local.bookmarks.items.a._u, T + 1);
  const merged = plain(store.mergeDocs(local, remoteWith(received), "slow"));
  assert.equal(merged.bookmarks.items.a.note, "느린 기기가 나중에 고침");
});

test("시계가 느린 기기가 방금 받은 북마크를 지우면 삭제 기록이 그 북마크보다 늦어서, 다음 병합에서 되살아나지 않는다", () => {
  const received = doc({ items: { a: bm() } });
  const { store } = load(stored(received), { now: SLOW });
  store.saveBookmarks([]);
  const local = plain(store.loadLocal());
  assert.equal(local.bookmarks.tombstones.a, T + 1);
  const merged = plain(store.mergeDocs(local, remoteWith(received), "slow"));
  assert.equal("a" in merged.bookmarks.items, false);
  assert.equal(merged.bookmarks.tombstones.a, T + 1);
});

test("같은 id의 삭제 기록이 기기 시각보다 늦은 시각이어도, 다시 넣은 북마크는 보인다 — 백업에서 되살릴 때", () => {
  const ahead = T + 3600e3;                     // 시각이 빠른 기기가 남긴 삭제 기록
  const { store } = load(stored(doc({ tombstones: { a: ahead } })), { now: T });
  store.saveBookmarks([{ id: "a", type: "bookmark", bookId: "gen", chapter: 1, note: "" }]);
  assert.equal(plain(store.loadLocal()).bookmarks.items.a._u, ahead + 1);
  assert.deepEqual(plain(store.loadBookmarks()).map((n) => n.id), ["a"]);
});

test("설정과 읽던 위치도 그 값의 이전 수정 시각보다 늦은 시각으로 기록한다", () => {
  const received = doc({ settings: { theme: { v: "dark", _u: T } }, lastRead: { v: { bookId: "gen", chapter: 1 }, _u: T } });
  const { store } = load(stored(received), { now: SLOW });
  store.saveSetting("theme", "light");
  store.saveLastRead({ bookId: "john", chapter: 3 });
  const local = plain(store.loadLocal());
  assert.deepEqual(local.settings.theme, { v: "light", _u: T + 1 });
  assert.deepEqual(local.lastRead, { v: { bookId: "john", chapter: 3 }, _u: T + 1 });
});

test("시계가 맞으면 기기 시각을 그대로 기록한다", () => {
  const { store } = load(stored(doc({ items: { a: bm() }, settings: { theme: { v: "dark", _u: T } } })), { now: T + 5000 });
  const tree = store.loadBookmarks();
  tree[0].note = "고침";
  store.saveBookmarks(tree);
  store.saveSetting("theme", "light");
  const local = plain(store.loadLocal());
  assert.equal(local.bookmarks.items.a._u, T + 5000);
  assert.equal(local.settings.theme._u, T + 5000);
});

test("숫자가 아닌 이전 시각은 0으로 본다 — 숫자 문자열 시각이 새 시각을 수천 년 뒤로 밀지 않는다", () => {
  // 숫자로 읽히는 글자("9999999999999")도 숫자가 아니다. 글자에 1을 더하면 글자가 이어 붙는다.
  const big = "9999999999999";
  const { store } = load(stored(doc({
    items: { a: bm({ _u: "bad" }), b: bm({ id: "b", _order: 1, _u: big }) },
    settings: { theme: { v: "dark", _u: null }, fontSize: { v: 16, _u: big } },
  })), { now: T });
  const tree = store.loadBookmarks();
  for (const n of tree) n.note = "고침";
  store.saveBookmarks(tree);
  store.saveSetting("theme", "light");
  store.saveSetting("fontSize", 18);
  const local = plain(store.loadLocal());
  assert.equal(local.bookmarks.items.a._u, T);
  assert.equal(local.bookmarks.items.b._u, T);
  assert.equal(local.settings.theme._u, T);
  assert.equal(local.settings.fontSize._u, T);
});

// ── 시계가 느린 기기의 편집 ──

test("시계가 느린 기기가 받은 북마크를 다른 폴더로 옮기면 이전 수정 시각보다 늦은 시각으로 기록한다", () => {
  const received = doc({ items: {
    f: { id: "f", type: "folder", name: "폴더", parentId: null, _order: 0, _u: T },
    a: bm({ _order: 1 }),
  } });
  const { store } = load(stored(received), { now: SLOW });
  const tree = plain(store.loadBookmarks());
  const a = tree.find((n) => n.id === "a");
  const folder = tree.find((n) => n.id === "f");
  folder.children = [a];
  store.saveBookmarks([folder]);
  const local = plain(store.loadLocal());
  assert.equal(local.bookmarks.items.a.parentId, "f");
  assert.equal(local.bookmarks.items.a._u, T + 1);
  assert.equal(local.bookmarks.items.f._u, T, "자리와 내용이 그대로인 폴더는 시각을 그대로 둔다");
});

test("저장된 삭제 기록에 가려진 북마크를 같은 내용으로 다시 넣어도 보인다 — 옛 버전이 남긴 상태", () => {
  const ahead = T + 3600e3;
  const { store } = load(stored(doc({ items: { a: bm() }, tombstones: { a: ahead } })), { now: T });
  assert.deepEqual(plain(store.loadBookmarks()), [], "삭제 기록이 더 늦어 가려져 있다");
  const { _u, parentId, _order, ...node } = bm();
  store.saveBookmarks([node]);
  assert.equal(plain(store.loadLocal()).bookmarks.items.a._u, ahead + 1);
  assert.deepEqual(plain(store.loadBookmarks()).map((n) => n.id), ["a"]);
});

const T0 = Date.UTC(2026, 9, 1, 9);
const item = (id, _u, extra = {}) => ({ id, type: "bookmark", bookId: "gen", chapter: 1, parentId: null, _order: 0, _u, ...extra });

// ── 저장 공간의 예산 (가져오기가 쓰는 규칙, 사용자 결정 2026-11-01) ──
// Safari 한도 5 MiB에서 64 KiB를 남긴다. 글자 하나를 2바이트로 센다. 가져오기의 크기 검사(bookmark-import.js
// _fitsStorage)도 이 함수를 쓴다.

const BUDGET_CHARS = (5 * 1024 * 1024 - 64 * 1024) / 2;   // 2,588,672자

test("fitsStorage: 키와 값의 글자를 2바이트로 세어 Safari의 5 MiB에서 64 KiB를 남길 때만 들어간다", () => {
  const { store, ctx } = load();
  assert.equal(vm.runInContext("_STORAGE_QUOTA_BYTES", ctx), 5 * 1024 * 1024);
  assert.equal(vm.runInContext("_STORAGE_HEADROOM_BYTES", ctx), 64 * 1024);
  assert.equal(store.fitsStorage(BUDGET_CHARS), true);
  assert.equal(store.fitsStorage(BUDGET_CHARS + 1), false);
});

// 동기화는 병합 결과를 저장할 때마다 목록을 다시 쓴다. 저장 공간이 거의 찬 기기에서는 그 목록이 가져오기가 남긴 64 KiB
// 여유를 써서, 거절을 알리지 않는 작은 저장(검색 기록, 오디오 위치)이 거절될 수 있었다(PR #460 3회차 리뷰).
test("동기화 저장소 저장이 저장 공간 부족으로 거절되면 full, 다른 까닭이면 failed — 다른 키를 지우고 다시 저장하지 않는다", () => {
  {
    const { store, localStorage } = load({}, { now: T0 });
    localStorage.setItem("bible-drive-base-ids", "{}");   // 옛 버전의 기준 목록(앱을 열 때 drive-book.js가 지운다)
    fillStorage(localStorage, 0);
    const huge = doc({ items: { x: item("x", 1, { note: "가".repeat(5000) }) } });
    let writes = 0;
    const setItem = localStorage.setItem;
    localStorage.setItem = (k, v) => { if (k === "bible-bookmarks-v2") writes++; setItem(k, v); };
    assert.equal(store.saveLocal(huge), "full");
    assert.equal(writes, 1, "한 번만 써 본다");
    assert.equal(localStorage.getItem("bible-drive-base-ids"), "{}", "다른 키를 지우지 않는다");
  }
  {
    const { store, localStorage } = load({}, { now: T0 });
    const setItem = localStorage.setItem;
    localStorage.setItem = (k, v) => {
      if (k === "bible-bookmarks-v2") throw Object.assign(new Error("blocked"), { name: "SecurityError" });
      setItem(k, v);
    };
    assert.equal(store.saveLocal(doc()), "failed");
  }
});

// ── 읽기 기록 ──

test("읽기 기록: 기기마다, 책마다, 장마다 큰 값이 남는다", () => {
  const { store } = load();
  const local  = doc({ reading: { counts: { A: { gen: [1, 0, 2] }, B: { ps: [1] } } } });
  const remote = doc({ reading: { counts: { A: { gen: [0, 1] },    C: { gen: [3] } } } });
  const m = plain(store.mergeDocs(local, remote));
  assert.deepEqual(m.reading.counts, { A: { gen: [1, 1, 2] }, B: { ps: [1] }, C: { gen: [3] } });
});

test("읽기 기록: 멈춘 기록은 회차가 큰 쪽, 같으면 n이 큰 쪽이 남고, 끝난 회차의 기록은 버린다", () => {
  const { store } = load();
  const local = doc({ reading: {
    counts: { A: { gen: [0, 0, 0, 0, 1] } },
    partial: { gen: { 4: { r: 0, n: 5, v: 3 }, 5: { r: 0, n: 7, v: 4 }, 6: { r: 0, n: 1, v: 1 } } },
  } });
  const remote = doc({ reading: {
    partial: { gen: { 4: { r: 0, n: 12, v: 9 }, 6: { r: 1, n: 3, v: 2 } } },
  } });
  const m = plain(store.mergeDocs(local, remote));
  // gen 5장은 r=0인데 병합한 횟수가 1이므로 그 회차는 끝났다 → 버린다
  assert.deepEqual(m.reading.partial, { gen: { 4: { r: 0, n: 12, v: 9 }, 6: { r: 1, n: 3, v: 2 } } });
});

test("읽기 기록: 축하한 횟수는 큰 값이 남는다", () => {
  const { store } = load();
  const m = plain(store.mergeDocs(doc({ reading: { cheered: 1 } }), doc({ reading: { cheered: 2 } })));
  assert.equal(m.reading.cheered, 2);
  const one = plain(store.mergeDocs(doc({ reading: { cheered: 3 } }), doc({ reading: { counts: {} } })));
  assert.equal(one.reading.cheered, 3);
  const none = plain(store.mergeDocs(doc({ reading: { cheered: -1 } }), doc({ reading: { cheered: "2" } })));
  assert.equal(Object.hasOwn(none.reading, "cheered"), false);
});

test("읽기 기록: 모르는 칸은 두 쪽에 있으면 같은 시각 규칙으로, 한쪽에만 있으면 그 값이 남는다(맨 위 단계와 reading 안)", () => {
  const { store } = load();
  const local = doc({ future: 2, only: "x", reading: { extra: "L", lonely: 1 } });
  const remote = doc({ future: 1, reading: { extra: "R" } });
  const m = plain(store.mergeDocs(local, remote));
  assert.equal(m.future, 2);
  assert.equal(m.only, "x");
  assert.equal(m.reading.extra, "R");
  assert.equal(m.reading.lonely, 1);
  // 알려진 칸은 이 규칙으로 옮기지 않는다
  const k = plain(store.mergeDocs(
    doc({ schemaVersion: 2, deviceId: "L", lastRead: { v: "a", _u: 9 } }),
    doc({ schemaVersion: 2, deviceId: "R" }),
  ));
  assert.equal(Object.hasOwn(k, "deviceId"), false);
  assert.equal(Object.hasOwn(k, "schemaVersion"), false);
  assert.equal(k.lastRead.v, "a");
});

test("읽기 기록: 어긋난 값은 0이나 없는 것으로 읽고 __proto__ 키는 건너뛴다", () => {
  const { store, ctx } = load();
  const bad = doc({ reading: {
    counts: { A: { gen: [-1, 1.5, "2", null, 3], ex: "no", lev: { 0: 1 } } },
    partial: { gen: { 1: { r: -1, n: 1, v: 1 }, 2: { r: 0, n: 0, v: 1 }, 3: { r: 0, n: 1, v: 1.5 }, 4: { r: 0, n: 2, v: 3 }, x: { r: 0, n: 1, v: 1 } } },
  } });
  const m = plain(store.mergeDocs(bad, doc()));
  assert.deepEqual(m.reading.counts, { A: { gen: [0, 0, 0, 0, 3] } });
  assert.deepEqual(m.reading.partial, { gen: { 4: { r: 0, n: 2, v: 3 } } });

  const evil = JSON.parse('{"reading":{"counts":{"__proto__":{"gen":[9]},"A":{"__proto__":[9],"gen":[1]}},"partial":{"__proto__":{"1":{"r":0,"n":1,"v":1}},"gen":{"4":{"r":0,"n":1,"v":1}}}}}');
  const out = store.mergeDocs({ ...doc(), ...evil }, doc());
  assert.equal(Array.isArray(Object.getPrototypeOf(out.reading.counts.A)), false, "책 키 __proto__가 프로토타입을 바꾸지 않는다");
  assert.equal(vm.runInContext("Object.getPrototypeOf({})['1']", ctx), undefined, "장 기록이 Object.prototype에 새지 않는다");
  assert.deepEqual(Object.keys(out.reading.partial), ["gen"]);
  assert.equal("1" in out.reading.partial, false, "책 키 __proto__가 partial의 프로토타입을 바꾸지 않는다");
  assert.equal(out.reading.counts.gen, undefined);
  assert.equal(out.reading.counts.A.gen[0], 1);
  assert.equal(Object.hasOwn(out.reading.counts, "__proto__"), false);
  assert.equal(Object.hasOwn(out.reading.partial ?? {}, "__proto__"), false);
});

test("읽기 기록: 양쪽에 없으면 병합 결과에도 reading 칸이 없다", () => {
  const { store } = load();
  assert.equal(Object.hasOwn(store.mergeDocs(doc(), doc()), "reading"), false);
  assert.equal(store.mergeReading(undefined, undefined), undefined);
});

// A field the merge keeps by the tie rule alone (_copyUnknown): a device whose progress file holds one is not cleaned up
// (4단계 계획 해석 6).
test("unknownReadingFields lists the fields this build does not know, and none for the data ownFiles writes", () => {
  const { store } = load();
  assert.deepEqual(plain(store.unknownReadingFields({ counts: {}, partial: {}, cheered: 1, log: [], future: { a: 1 }, later: 0 })), ["future", "later"]);
  assert.deepEqual(plain(store.unknownReadingFields({})), []);
  // __proto__ the merge never copies, so no build keeps it.
  assert.deepEqual(plain(store.unknownReadingFields(JSON.parse('{"__proto__": 1, "x": 2}'))), ["x"]);
  for (const data of [null, undefined, 3, "x", [1]]) assert.deepEqual(plain(store.unknownReadingFields(data)), [], String(data));

  const { files } = loadDriveFiles();
  const reading = { counts: { A: { gen: [1] } }, partial: { gen: { "3": { r: 0, n: 4, v: 5, d: 60 } } }, cheered: 1, log: [[1780000000, "gen", 1, 300]] };
  const progress = (r) => files.ownFiles(doc({ reading: r }), "A").find((f) => f.kind === "progress").data;
  assert.deepEqual(plain(store.unknownReadingFields(progress(reading))), []);
  assert.deepEqual(plain(store.unknownReadingFields(progress({ ...reading, future: {} }))), ["future"]);
  assert.deepEqual(plain(store.unknownReadingFields(progress(undefined))), []);
});

// ── 전례독서를 그날 읽은 기록 offices (ADR-103, 설계 office-days-week-line §6, §7) ──

// An older build: the same file with `offices` (ADR-103) and/or `rounds` (ADR-102) taken out of the known fields and of
// the merge, so the field goes through _copyUnknown as any field the build does not know. A build before ADR-103 knows
// neither (2.4.x); a 3.0 build before ADR-102 knows `offices` only.
function loadBuild({ offices = false, rounds = false } = {}) {
  let src = SOURCE;
  const known = '"cheered", "log", "offices", "rounds"]';
  const officeCall = /\n  const offices = _mergeOffices\(_own\(L, "offices"\), _own\(R, "offices"\)\);\n  if \(Object.keys\(offices\).length\) out.offices = offices;/;
  const roundCall = /\n  const rounds = _mergeRounds\(_own\(L, "rounds"\), _own\(R, "rounds"\)\);\n  if \(Object.keys\(rounds\).length\) out.rounds = rounds;/;
  assert.ok(src.includes(known) && officeCall.test(src) && roundCall.test(src), "the old build is made from the current source");
  const keep = ['"cheered"', '"log"', ...(offices ? ['"offices"'] : []), ...(rounds ? ['"rounds"'] : [])];
  src = src.replace(known, `${keep.join(", ")}]`);
  if (!offices) src = src.replace(officeCall, "");
  if (!rounds) src = src.replace(roundCall, "");
  const win = {};
  const ctx = { localStorage: makeLocalStorage({}), window: win, JSON, Object, Array, Set, Map, String, Number, Boolean, Math, Date,
    console, Error, isNaN, parseInt, crypto: globalThis.crypto, Uint8Array };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: "store-v2-old.js" });
  return win.syncStoreV2;
}
const loadOld = () => loadBuild();

const offices = (m) => plain(m).offices;

test("offices: 같은 날 다른 기도는 글자의 합집합이고, 같은 글자는 하나다(§7의 1, 2)", () => {
  const { store } = load();
  assert.deepEqual(offices(store.mergeReading({ offices: { "2026-12-24": "m" } }, { offices: { "2026-12-24": "v" } })),
    { "2026-12-24": "mv" });
  assert.deepEqual(offices(store.mergeReading({ offices: { "2026-12-24": "m" } }, { offices: { "2026-12-24": "m" } })),
    { "2026-12-24": "m" });
  assert.deepEqual(offices(store.mergeReading(
    { offices: { "2026-12-20": "e", "2026-12-24": "cm" } },
    { offices: { "2026-12-21": "v", "2026-12-24": "ev" } },
  )), { "2026-12-20": "e", "2026-12-21": "v", "2026-12-24": "cemv" });
});

test("offices: 값은 같은 글자를 하나로 하고 코드 포인트 순으로 정리한다 — 정리되지 않은 값(vm, mm)도", () => {
  const { store } = load();
  assert.deepEqual(offices(store.mergeReading({ offices: { "2026-12-24": "vm", "2026-12-23": "mm" } }, undefined)),
    { "2026-12-23": "m", "2026-12-24": "mv" });
  assert.deepEqual(offices(store.mergeReading({ offices: { "2026-12-24": "vmc" } }, { offices: { "2026-12-24": "edm" } })),
    { "2026-12-24": "cdemv" });
});

test("offices: 이 버전이 모르는 소문자 글자는 나중 버전의 기도로 보고 남긴다", () => {
  const { store } = load();
  assert.deepEqual(offices(store.mergeReading({ offices: { "2026-12-24": "zm" } }, { offices: { "2026-12-24": "q" } })),
    { "2026-12-24": "mqz" });
});

test("offices: 형식에 맞지 않는 키와 값은 버리고, 비면 키도 필드도 남기지 않는다(§7의 12)", () => {
  const { store, ctx } = load();
  const bad = JSON.parse(`{"offices": {
    "2026-13-01": "m", "2026-1-1": "m", "2026-12-24T00:00": "m", "__proto__": "m", "constructor": "m", "toString": "m",
    "2026-12-01": "", "2026-12-02": "M", "2026-12-03": 3, "2026-12-04": ["m"], "2026-12-05": {"m": 1}, "2026-12-06": null,
    "2026-12-07": "m1", "2026-12-08": "${"a".repeat(27)}", "2026-12-09": "ev"
  }}`);
  const m = store.mergeReading(bad, undefined);
  assert.deepEqual(plain(m.offices), { "2026-12-09": "ev" });
  assert.equal(vm.runInContext("Object.getPrototypeOf({}).m", ctx), undefined, "__proto__ 키가 프로토타입에 새지 않는다");
  assert.equal(Object.hasOwn(m.offices, "__proto__"), false);

  const empty = store.mergeReading({ counts: { A: { gen: [1] } }, offices: { "2026-12-01": "", "x": "m" } }, { offices: {} });
  assert.equal(Object.hasOwn(empty, "offices"), false);
  for (const v of [null, "m", 3, ["2026-12-24"], true]) {
    assert.equal(Object.hasOwn(store.mergeReading({ offices: v }, { counts: {} }), "offices"), false, JSON.stringify(v));
  }
  // 한쪽이 형식에 맞지 않는 필드여도 다른 쪽의 날짜는 남는다
  assert.deepEqual(offices(store.mergeReading({ offices: "m" }, { offices: { "2026-12-24": "m" } })), { "2026-12-24": "m" });
});

test("offices: 사본 셋을 어떤 차례와 묶음으로 합쳐도 같고, 같은 사본을 두 번 합쳐도 같다(§6)", () => {
  const { store } = load();
  const copies = [
    { offices: { "2026-12-20": "e", "2026-12-24": "m" } },
    { offices: { "2026-12-24": "vz", "2026-12-21": "mm" } },
    { offices: { "2026-12-24": "c", "2026-12-20": "d", "2026-13-01": "e" } },
  ];
  const want = { "2026-12-20": "de", "2026-12-21": "m", "2026-12-24": "cmvz" };
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const [a, b, c] of orders) {
    const left = store.mergeReading(store.mergeReading(copies[a], copies[b]), copies[c]);
    const right = store.mergeReading(copies[a], store.mergeReading(copies[b], copies[c]));
    assert.deepEqual(offices(left), want, `(${a}${b})${c}`);
    assert.deepEqual(offices(right), want, `${a}(${b}${c})`);
    // 키 순서까지 같아 두 기기가 같은 데이터 해시를 낸다
    assert.equal(JSON.stringify(plain(left).offices), JSON.stringify(want));
  }
  const once = store.mergeReading(copies[0], copies[1]);
  assert.deepEqual(plain(store.mergeReading(once, once)), plain(once));
  assert.deepEqual(plain(store.mergeReading(once, copies[1])), plain(once));
});

test("offices: 두 기기가 몇 초 안에 함께 올려도 각자의 파일을 합치면 둘 다 남는다(§7의 3)", () => {
  const { store } = load();
  const here = doc({ reading: { offices: { "2026-12-24": "m" } } });
  const fileA = doc({ reading: { offices: { "2026-12-24": "m" } } });
  const fileB = doc({ reading: { offices: { "2026-12-24": "v" } } });
  assert.deepEqual(plain(store.mergeAll(here, [fileA, fileB])).reading.offices, { "2026-12-24": "mv" });
  assert.equal(store.dataHash(store.mergeAll(here, [fileB, fileA])), store.dataHash(store.mergeAll(here, [fileA, fileB])));
});

test("offices: 로그인하지 않고 쓰던 기기를 계정에 연결하면 날짜마다 합쳐진다(§7의 4)", () => {
  const { store } = load();
  const local = doc({ reading: { counts: { C: { gen: [1] } }, offices: { "2026-12-22": "e", "2026-12-24": "c" } } });
  const account = [
    doc({ reading: { offices: { "2026-12-20": "e", "2026-12-24": "m" } } }),
    doc({ reading: { offices: { "2026-12-24": "v" } } }),
  ];
  assert.deepEqual(plain(store.mergeAll(local, account)).reading.offices,
    { "2026-12-20": "e", "2026-12-22": "e", "2026-12-24": "cmv" });
});

test("offices: offices를 모르는 옛 버전이 하나를 통째로 고른 사본을 합쳐도 새 버전에서 날짜가 사라지지 않는다(§7의 5)", () => {
  const { store } = load();
  const old = loadOld();
  const newA = { offices: { "2026-12-24": "m" } };
  const newB = { offices: { "2026-12-20": "e", "2026-12-21": "v" } };
  // 옛 버전 O는 두 사본 가운데 하나를 통째로 고른다(필드가 많은 쪽)
  const oCopy = plain(old.mergeReading(newA, newB));
  assert.deepEqual(oCopy.offices, newB.offices, "옛 병합은 하나를 고른다 — 12-24가 빠진다");
  // 새 버전 기기는 O의 파일과 다른 새 버전 기기의 파일을 날짜마다 합친다
  assert.deepEqual(offices(store.mergeReading(oCopy, newA)), { "2026-12-20": "e", "2026-12-21": "v", "2026-12-24": "m" });
  assert.deepEqual(offices(store.mergeReading(newB, store.mergeReading(oCopy, newA))),
    { "2026-12-20": "e", "2026-12-21": "v", "2026-12-24": "m" });
  // 옛 버전은 이 필드를 모르는 필드로 세어, 이 필드가 든 기기의 파일을 정리하지 않는다(§7의 5-1)
  assert.deepEqual(plain(old.unknownReadingFields(newA)), ["offices"]);
});

test("offices: 같은 기기 식별자의 두 사본(백업에서 복원)과 정리하며 옮겨 담는 사본도 합집합이다(§7의 8, 10)", () => {
  const { store } = load();
  const restored = doc({ deviceId: "A", reading: { offices: { "2026-12-01": "e" } } });
  const original = doc({ deviceId: "A", reading: { offices: { "2026-12-01": "m", "2026-12-24": "v" } } });
  assert.deepEqual(plain(store.mergeDocs(restored, original)).reading.offices, { "2026-12-01": "em", "2026-12-24": "v" });
  // 정리하는 기기는 지울 파일을 자기 사본에 먼저 합친다: 고를 것이 없다
  const own = doc({ reading: { offices: { "2026-12-24": "c" } } });
  const retired = doc({ reading: { offices: { "2026-09-01": "e", "2026-12-24": "e" } } });
  assert.deepEqual(plain(store.mergeDocs(own, retired)).reading.offices, { "2026-09-01": "e", "2026-12-24": "ce" });
});

test("offices: 병합은 시각을 비교하지 않는다 — 시계가 틀린 기기의 기록도 다른 기기의 기록을 지우지 않는다(§7의 7)", () => {
  const { store } = load();
  const wrong = doc({ lastRead: { v: "gen/1", _u: 9e12 }, reading: { offices: { "2027-12-24": "m" } } });
  const right = doc({ lastRead: { v: "ex/1", _u: 1 }, reading: { offices: { "2026-12-24": "v" } } });
  assert.deepEqual(plain(store.mergeDocs(wrong, right)).reading.offices, { "2026-12-24": "v", "2027-12-24": "m" });
  assert.deepEqual(plain(store.mergeDocs(right, wrong)).reading.offices, { "2026-12-24": "v", "2027-12-24": "m" });
});

test("offices: unknownReadingFields는 offices를 모르는 필드로 세지 않는다 — verses와 함께 든 기록, progress 파일로도", () => {
  const { store } = load();
  assert.deepEqual(plain(store.unknownReadingFields({ offices: { "2026-12-24": "m" } })), []);
  assert.deepEqual(plain(store.unknownReadingFields({
    counts: {}, partial: {}, verses: { A: { gen: { 1: [31, 0, 0, 3] } } }, cheered: 1, log: [], offices: { "2026-12-24": "m" },
  })), []);
  const { files } = loadDriveFiles();
  const reading = { counts: { A: { gen: [1] } }, log: [[1780000000, "gen", 1, 300]], offices: { "2026-12-24": "emv" } };
  const progress = files.ownFiles(doc({ reading }), "A").find((f) => f.kind === "progress").data;
  assert.deepEqual(plain(progress.offices), { "2026-12-24": "emv" }, "progress 파일에 offices가 든다");
  assert.deepEqual(plain(store.unknownReadingFields(progress)), []);
});

test("offices: saveReading으로 저장한 값을 loadReading이 읽는다", () => {
  const { store } = load();
  assert.equal(store.saveReading({ offices: { "2026-12-24": "m" } }), "saved");
  assert.deepEqual(plain(store.loadReading().offices), { "2026-12-24": "m" });
});

// ── 통독 회차 기록 rounds (ADR-102 §4-§5, 설계 reading-grid §5, §7) ──

const PA = "3f9c1a7e5b2d4c80", PB = "a41d0c9e77b25f13", PC = "0b7e5d2c9a184f36";
const rounds = (m) => plain(m).rounds;
const roundsOf = (store, a, b) => rounds(store.mergeReading(a === undefined ? undefined : { rounds: a }, b === undefined ? undefined : { rounds: b }));

test("rounds: 한쪽에만 있는 회차는 그대로 남고, 회차는 번호 순으로 남는다(설계 §7 병합 규칙 1)", () => {
  const { store } = load();
  assert.deepEqual(roundsOf(store, { "2": { p: PA, t: 100, c: 1 } }, { "1": { done: 50 }, "10": { p: PB, t: 300 } }),
    { "1": { done: 50 }, "2": { p: PA, t: 100, c: 1 }, "10": { p: PB, t: 300 } });
  assert.deepEqual(roundsOf(store, { "3": { p: PA, t: 0 } }, undefined), { "3": { p: PA, t: 0 } }, "t는 0도 형식에 맞는다");
  assert.equal(JSON.stringify(roundsOf(store, { "10": { done: 3 }, "2": { done: 2 } }, { "1": { done: 1 } })),
    '{"1":{"done":1},"2":{"done":2},"10":{"done":3}}');
});

test("rounds: 연결한 채 받은 기록(c가 1)이 더 늦게 받았어도 남는다(경우 4, 4-1)", () => {
  const { store } = load();
  const account = { "4": { p: PA, t: 2000, c: 1 } };
  const local = { "4": { p: PC, t: 1000 } };
  assert.deepEqual(roundsOf(store, account, local), account);
  assert.deepEqual(roundsOf(store, local, account), account);
  // 경우 4-2: 계정에 그 회차의 기록이 없으면 연결하지 않고 받은 그림이 계정의 그림이 된다
  assert.deepEqual(roundsOf(store, local, { "3": { p: PA, t: 10, c: 1 } }), { "3": { p: PA, t: 10, c: 1 }, "4": { p: PC, t: 1000 } });
});

test("rounds: c가 같으면 먼저 받은(t가 작은) 기록이 남는다(경우 2)", () => {
  const { store } = load();
  const a = { "2": { p: PA, t: 100, c: 1 } }, b = { "2": { p: PB, t: 102, c: 1 } };
  assert.deepEqual(roundsOf(store, a, b), a);
  assert.deepEqual(roundsOf(store, b, a), a);
  const na = { "2": { p: PA, t: 100 } }, nb = { "2": { p: PB, t: 102 } };
  assert.deepEqual(roundsOf(store, nb, na), na, "둘 다 연결하지 않은 기록도 같다");
});

test("rounds: c와 t가 같으면 같은 시각 규칙으로 어느 차례로 합쳐도 같은 쪽이 남는다(경우 2-1)", () => {
  const { store } = load();
  const a = { "2": { p: PA, t: 100, c: 1 } }, b = { "2": { p: PB, t: 100, c: 1 } };
  const ab = roundsOf(store, a, b), ba = roundsOf(store, b, a);
  assert.deepEqual(ab, ba);
  // 필드가 같은 수면 키 순서를 맞춘 JSON이 사전순으로 뒤인 쪽: PB("a4…")가 PA("3f…")보다 뒤다
  assert.deepEqual(ab, b);
  // 필드가 많은 쪽(나중 버전이 더한 필드)이 앞선다
  const more = { "2": { p: PA, t: 100, c: 1, x: 0 } };
  assert.deepEqual(roundsOf(store, b, more), more);
  assert.deepEqual(roundsOf(store, more, b), more);
});

test("rounds: done은 모든 사본의 가장 이른 값이 남은 그림 기록에 붙고, 형식이 틀린 done은 없는 것이다(설계 §7 규칙 3)", () => {
  const { store } = load();
  assert.deepEqual(roundsOf(store, { "2": { p: PA, t: 100, c: 1, done: 900 } }, { "2": { p: PB, t: 200, done: 800 } }),
    { "2": { p: PA, t: 100, c: 1, done: 800 } });
  // 그림 기록 없이 done만 있는 사본의 done도 붙는다
  assert.deepEqual(roundsOf(store, { "2": { p: PA, t: 100 } }, { "2": { done: 700 } }), { "2": { p: PA, t: 100, done: 700 } });
  assert.deepEqual(roundsOf(store, { "2": { done: 700 } }, { "2": { done: 600 } }), { "2": { done: 600 } });
  for (const bad of [-1, 1.5, "700", null, true, Number.MAX_SAFE_INTEGER + 1, Infinity]) {
    assert.deepEqual(roundsOf(store, { "2": { p: PA, t: 100, done: bad } }, { "2": { done: 999 } }), { "2": { p: PA, t: 100, done: 999 } },
      JSON.stringify(bad));
    assert.deepEqual(roundsOf(store, { "2": { p: PA, t: 100, done: bad } }, undefined), { "2": { p: PA, t: 100 } }, JSON.stringify(bad));
  }
});

test("rounds: 그림 기록이 아닌 기록(p나 t가 없거나 형식이 틀림)의 p, t, c와 다른 필드는 남지 않고 done만 남는다(설계 §5, §7 규칙 4-5)", () => {
  const { store } = load();
  const notPictures = [
    { p: PA }, { t: 100 }, { p: PA.toUpperCase(), t: 100 }, { p: PA.slice(1), t: 100 }, { p: `${PA}0`, t: 100 },
    { p: PA, t: -1 }, { p: PA, t: 1.5 }, { p: PA, t: "100" }, { p: 12, t: 100 }, { c: 1, x: 2 },
  ];
  for (const r of notPictures) {
    assert.deepEqual(roundsOf(store, { "2": { ...r, done: 5 } }, undefined), { "2": { done: 5 } }, JSON.stringify(r));
    assert.equal(Object.hasOwn(store.mergeReading({ rounds: { "2": r } }, { counts: {} }), "rounds"), false, JSON.stringify(r));
    // 다른 쪽의 그림 기록이 남는다
    assert.deepEqual(roundsOf(store, { "2": { ...r, c: 1 } }, { "2": { p: PB, t: 500 } }), { "2": { p: PB, t: 500 } }, JSON.stringify(r));
  }
  // c는 1만 형식에 맞는다: 다른 값은 없는 것으로 읽고 결과에 남지 않는다
  for (const c of [0, 2, true, "1", null]) {
    assert.deepEqual(roundsOf(store, { "2": { p: PA, t: 100, c } }, undefined), { "2": { p: PA, t: 100 } }, JSON.stringify(c));
    assert.deepEqual(roundsOf(store, { "2": { p: PA, t: 100, c } }, { "2": { p: PB, t: 200, c: 1 } }), { "2": { p: PB, t: 200, c: 1 } },
      `c=${JSON.stringify(c)}는 연결한 것으로 앞서지 않는다`);
  }
});

test("rounds: 나중 버전이 더한 필드는 남은 그림 기록과 함께 남고, 진 쪽의 필드는 남지 않는다(설계 §5)", () => {
  const { store } = load();
  assert.deepEqual(roundsOf(store, { "2": { p: PA, t: 100, c: 1, note: { a: [1] } } }, { "2": { p: PB, t: 50, z: 1, done: 9 } }),
    { "2": { p: PA, t: 100, c: 1, note: { a: [1] }, done: 9 } });
});

test("rounds: 같은 내용의 두 사본은 키 순서가 달라도 같은 JSON을 낸다 — 두 기기가 같은 데이터 해시를 낸다", () => {
  const { store } = load();
  const a = JSON.parse(`{"2": {"done": 9, "z": 1, "c": 1, "t": 100, "p": "${PA}"}}`);
  const b = JSON.parse(`{"2": {"p": "${PA}", "t": 100, "c": 1, "z": 1, "done": 9}}`);
  const one = JSON.stringify(roundsOf(store, a, b)), two = JSON.stringify(roundsOf(store, b, a));
  assert.equal(one, two);
  assert.equal(JSON.stringify(roundsOf(store, a, undefined)), one);
  assert.equal(one, `{"2":{"p":"${PA}","t":100,"c":1,"z":1,"done":9}}`);
  // 나중 버전의 필드가 둘 이상이어도 이름 순이다
  const x = JSON.parse(`{"2": {"zz": 1, "aa": 2, "p": "${PA}", "t": 100}}`);
  const y = JSON.parse(`{"2": {"aa": 2, "p": "${PA}", "t": 100, "zz": 1}}`);
  assert.equal(JSON.stringify(roundsOf(store, x, y)), `{"2":{"p":"${PA}","t":100,"aa":2,"zz":1}}`);
  assert.equal(JSON.stringify(roundsOf(store, y, x)), `{"2":{"p":"${PA}","t":100,"aa":2,"zz":1}}`);
});

test("rounds: 배열 색인보다 큰 회차 번호도 번호 순이다 — 자바스크립트가 넣은 차례로 늘어놓는 키", () => {
  const { store } = load();
  const a = { "4294967296": { done: 2 }, "10": { done: 1 }, "4294967295": { done: 3 } };
  const b = { "4294967295": { done: 4 }, "99999999999": { done: 5 }, "3": { done: 6 }, "4294967296": { done: 7 } };
  const want = '{"3":{"done":6},"10":{"done":1},"4294967295":{"done":3},"4294967296":{"done":2},"99999999999":{"done":5}}';
  assert.equal(JSON.stringify(roundsOf(store, a, b)), want);
  assert.equal(JSON.stringify(roundsOf(store, b, a)), want);
});

test("rounds: 형식에 맞지 않는 회차 키는 버리고, __proto__ 키가 프로토타입에 새지 않는다(설계 §5)", () => {
  const { store, ctx } = load();
  const bad = JSON.parse(`{"rounds": {
    "0": {"done": 1}, "01": {"done": 1}, "-1": {"done": 1}, "1.5": {"done": 1}, " 1": {"done": 1}, "1e3": {"done": 1},
    "__proto__": {"p": "${PA}", "t": 1}, "constructor": {"done": 1}, "toString": {"done": 1},
    "3": {"__proto__": {"x": 1}, "p": "${PA}", "t": 7}
  }}`);
  const m = store.mergeReading(bad, undefined);
  assert.deepEqual(Object.keys(m.rounds), ["3"]);
  assert.equal(vm.runInContext("Object.getPrototypeOf({}).p", ctx), undefined, "__proto__ 키가 프로토타입에 새지 않는다");
  assert.equal(Object.hasOwn(m.rounds["3"], "__proto__"), false);
  assert.equal(m.rounds["3"].x, undefined);
  for (const v of [null, "x", 3, [{ done: 1 }], true]) {
    assert.equal(Object.hasOwn(store.mergeReading({ rounds: v }, { counts: {} }), "rounds"), false, JSON.stringify(v));
    assert.equal(Object.hasOwn(store.mergeReading({ rounds: { "1": v } }, { counts: {} }), "rounds"), false, `회차 값 ${JSON.stringify(v)}`);
  }
  // 한쪽 필드가 형식에 맞지 않아도 다른 쪽의 회차는 남는다
  assert.deepEqual(roundsOf(store, "x", { "1": { done: 3 } }), { "1": { done: 3 } });
});

test("rounds: 사본 셋을 어떤 차례와 묶음으로 합쳐도 같고, 같은 사본을 두 번 합쳐도 같다 — 결합 법칙의 반례 포함(설계 §7, §15)", () => {
  const { store } = load();
  const sets = [
    // 적대적 검토가 찾은 반례: c와 t가 같고 done이 한쪽에만 있다
    [{ "1": { p: PA, t: 100, c: 1 } }, { "1": { p: PB, t: 100, c: 1 } }, { "1": { done: 5 } }],
    [
      { "1": { done: 30 }, "2": { p: PA, t: 100, c: 1, x: 1 }, "3": { p: PC, t: 10 } },
      { "1": { p: PB, t: 5, done: 40 }, "2": { p: PB, t: 50, done: 900 }, "3": { p: PA, t: 20, c: 1 }, "4": { p: "bad", t: 1, done: 7 } },
      { "2": { p: PC, t: 100, c: 1, done: 800 }, "3": { done: 1.5 }, "4": { p: PB, t: 3, c: 2 }, "01": { done: 1 } },
    ],
  ];
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const copies of sets) {
    const R = copies.map((r) => ({ rounds: r }));
    const want = JSON.stringify(plain(store.mergeReading(store.mergeReading(R[0], R[1]), R[2])).rounds);
    for (const [a, b, c] of orders) {
      const left = store.mergeReading(store.mergeReading(R[a], R[b]), R[c]);
      const right = store.mergeReading(R[a], store.mergeReading(R[b], R[c]));
      assert.equal(JSON.stringify(plain(left).rounds), want, `(${a}${b})${c}`);
      assert.equal(JSON.stringify(plain(right).rounds), want, `${a}(${b}${c})`);
    }
    const once = store.mergeReading(R[0], R[1]);
    assert.deepEqual(plain(store.mergeReading(once, once)), plain(once));
    assert.deepEqual(plain(store.mergeReading(once, R[1])), plain(once));
  }
  assert.deepEqual(rounds(store.mergeReading(store.mergeReading({ rounds: sets[0][0] }, { rounds: sets[0][1] }), { rounds: sets[0][2] })),
    { "1": { p: PB, t: 100, c: 1, done: 5 } });
  assert.deepEqual(rounds(store.mergeReading(store.mergeReading({ rounds: sets[1][0] }, { rounds: sets[1][1] }), { rounds: sets[1][2] })), {
    "1": { p: PB, t: 5, done: 30 }, "2": { p: PA, t: 100, c: 1, x: 1, done: 800 }, "3": { p: PA, t: 20, c: 1 }, "4": { p: PB, t: 3, done: 7 },
  });
});

test("rounds: 두 기기가 몇 초 안에 함께 고르면 각자의 파일을 합쳐 먼저 고른 쪽 하나로 모인다(경우 2)", () => {
  const { store } = load();
  const here = doc({ reading: { rounds: { "3": { p: PB, t: 102, c: 1 } } } });
  const fileA = doc({ reading: { rounds: { "3": { p: PA, t: 100, c: 1 } } } });
  const fileB = doc({ reading: { rounds: { "3": { p: PB, t: 102, c: 1 } } } });
  assert.deepEqual(plain(store.mergeAll(here, [fileA, fileB])).reading.rounds, { "3": { p: PA, t: 100, c: 1 } });
  assert.equal(store.dataHash(store.mergeAll(here, [fileB, fileA])), store.dataHash(store.mergeAll(here, [fileA, fileB])));
});

test("rounds: 연결하지 않고 쓰던 기기를 계정에 연결하면 회차마다 합쳐지고 계정의 그림이 남는다(경우 4, 4-3)", () => {
  const { store } = load();
  const local = doc({ reading: { counts: { C: { gen: [1] } }, rounds: { "1": { p: PA, t: 10 }, "2": { p: PC, t: 20 } } } });
  const account = [doc({ reading: { rounds: { "1": { p: PA, t: 50, c: 1, done: 60 }, "2": { p: PB, t: 70, c: 1 } } } })];
  assert.deepEqual(plain(store.mergeAll(local, account)).reading.rounds,
    { "1": { p: PA, t: 50, c: 1, done: 60 }, "2": { p: PB, t: 70, c: 1 } });
});

test("rounds: 시계가 틀린 기기의 기록도 지워지지 않고, 모든 기기가 같은 쪽을 남긴다(경우 9)", () => {
  const { store } = load();
  const fast = doc({ lastRead: { v: "gen/1", _u: 9e12 }, reading: { rounds: { "2": { p: PA, t: 4e9, done: 4e9 } } } });
  const slow = doc({ lastRead: { v: "ex/1", _u: 1 }, reading: { rounds: { "2": { p: PB, t: 5, c: 1 }, "1": { done: 2 } } } });
  const want = { "1": { done: 2 }, "2": { p: PB, t: 5, c: 1, done: 4e9 } };
  assert.deepEqual(plain(store.mergeDocs(fast, slow)).reading.rounds, want);
  assert.deepEqual(plain(store.mergeDocs(slow, fast)).reading.rounds, want);
});

test("rounds: 같은 기기 식별자의 두 사본(백업에서 복원)도 회차마다 합쳐진다(경우 10)", () => {
  const { store } = load();
  const restored = doc({ deviceId: "A", reading: { rounds: { "1": { p: PA, t: 10, c: 1 } } } });
  const original = doc({ deviceId: "A", reading: { rounds: { "1": { p: PA, t: 10, c: 1, done: 99 }, "2": { p: PB, t: 120, c: 1 } } } });
  assert.deepEqual(plain(store.mergeDocs(restored, original)).reading.rounds,
    { "1": { p: PA, t: 10, c: 1, done: 99 }, "2": { p: PB, t: 120, c: 1 } });
});

test("rounds: rounds를 모르는 옛 버전이 하나를 통째로 고른 사본을 합쳐도 새 버전에서 회차가 사라지지 않는다(경우 5)", () => {
  const { store } = load();
  for (const old of [loadBuild(), loadBuild({ offices: true })]) {
    const newA = { rounds: { "2": { p: PA, t: 100, c: 1 } } };
    const newB = { rounds: { "1": { p: PB, t: 5, c: 1, done: 50 }, "3": { done: 60 } } };
    // 옛 버전 O는 두 사본 가운데 하나를 통째로 고른다(필드가 많은 쪽)
    const oCopy = plain(old.mergeReading(newA, newB));
    assert.deepEqual(oCopy.rounds, newB.rounds, "옛 병합은 하나를 고른다 — 2회차가 빠진다");
    // 새 버전 기기는 O의 파일과 다른 새 버전 기기의 파일을 회차마다 합친다
    const want = { "1": { p: PB, t: 5, c: 1, done: 50 }, "2": { p: PA, t: 100, c: 1 }, "3": { done: 60 } };
    assert.deepEqual(rounds(store.mergeReading(oCopy, newA)), want);
    assert.deepEqual(rounds(store.mergeReading(newB, store.mergeReading(oCopy, newA))), want);
    // 옛 버전은 이 필드를 모르는 필드로 세어, 이 필드가 든 기기의 파일을 정리하지 않는다(경우 5-4)
    assert.ok(plain(old.unknownReadingFields(newA)).includes("rounds"));
  }
});

test("rounds: unknownReadingFields는 rounds를 모르는 필드로 세지 않고, progress 파일에 rounds가 든다", () => {
  const { store } = load();
  assert.deepEqual(plain(store.unknownReadingFields({ rounds: { "1": { done: 1 } } })), []);
  assert.deepEqual(plain(store.unknownReadingFields({
    counts: {}, partial: {}, verses: {}, cheered: 1, log: [], offices: { "2026-12-24": "m" }, rounds: { "2": { p: PA, t: 1 } },
  })), []);
  const { files } = loadDriveFiles();
  const reading = { counts: { A: { gen: [1] } }, log: [[1780000000, "gen", 1, 300]], rounds: { "1": { p: PA, t: 1, c: 1 } } };
  const progress = files.ownFiles(doc({ reading }), "A").find((f) => f.kind === "progress").data;
  assert.deepEqual(plain(progress.rounds), { "1": { p: PA, t: 1, c: 1 } }, "progress 파일에 rounds가 든다");
  assert.deepEqual(plain(store.unknownReadingFields(progress)), []);
});

test("rounds: rounds가 없는 옛 형식의 기록은 rounds 없이 합쳐진다", () => {
  const { store } = load();
  const m = plain(store.mergeReading({ counts: { A: { gen: [1] } }, cheered: 0 }, { counts: { B: { gen: [2] } } }));
  assert.equal(Object.hasOwn(m, "rounds"), false);
  assert.equal(Object.hasOwn(plain(store.mergeReading({ rounds: {} }, { rounds: {} })), "rounds"), false);
});

test("rounds: saveReading으로 저장한 값을 loadReading이 읽고, sameReading이 rounds의 차이를 본다", () => {
  const { store } = load();
  assert.equal(store.saveReading({ rounds: { "1": { p: PA, t: 1 } } }), "saved");
  assert.deepEqual(plain(store.loadReading().rounds), { "1": { p: PA, t: 1 } });
  assert.equal(store.sameReading(doc({ reading: { rounds: { "1": { p: PA, t: 1 } } } }), doc({ reading: { rounds: { "1": { p: PB, t: 1 } } } })), false);
});

test("읽기 기록: sameReading은 키 순서와 상관없이 reading만 견준다", () => {
  const { store } = load();
  assert.equal(store.sameReading(doc(), doc()), true);
  assert.equal(store.sameReading(doc({ reading: { cheered: 1, counts: {} } }), doc({ reading: { counts: {}, cheered: 1 } })), true);
  assert.equal(store.sameReading(doc({ reading: { cheered: 1 } }), doc()), false);
});

test("읽기 기록: saveReading으로 저장한 값을 loadReading이 읽고, 옛 키에는 쓰지 않는다", () => {
  const { store, localStorage } = load();
  assert.deepEqual(plain(store.loadReading()), {});
  assert.equal(store.saveReading({ cheered: 2, counts: { A: { gen: [1] } } }), "saved");
  assert.deepEqual(plain(store.loadReading()), { cheered: 2, counts: { A: { gen: [1] } } });
  // 옛 키에는 쓰지 않는다: reading이 있는 문서를 옛 키로 옮겨도 없는 문서와 같은 키만 쓴다
  const bare = load();
  bare.store.applyToLegacyKeys(doc());
  const withReading = load();
  withReading.store.applyToLegacyKeys(doc({ reading: { cheered: 2 } }));
  assert.deepEqual(Object.keys(withReading.localStorage._raw).sort(), Object.keys(bare.localStorage._raw).sort());
});

test("읽기 기록: 병합한 결과를 다시 병합해도 읽기 기록이 그대로다", () => {
  const { store } = load();
  const a = doc({ reading: { counts: { A: { gen: [1, 2] } }, partial: { gen: { 3: { r: 0, n: 2, v: 1 } } }, cheered: 1, x: 1 } });
  const b = doc({ reading: { counts: { B: { gen: [0, 0, 1] } }, partial: { gen: { 3: { r: 0, n: 9, v: 4 } } } } });
  const m = store.mergeDocs(a, b);
  assert.deepEqual(plain(store.mergeDocs(m, m).reading), plain(m.reading));
});

// 내장 속성 이름(constructor, toString, valueOf, prototype, length)이 기기나 책 키여도 병합이 그 기록을 그대로 남기고,
// 전역 객체를 건드리지 않으며 던지지도 않는다. 브라우저는 이 파일을 모듈(엄격 모드)로 싣는다.
for (const strict of [false, true]) {
  test(`읽기 기록: 내장 속성 이름의 기기와 책 키가 살아남는다${strict ? "(엄격 모드)" : ""}`, () => {
    const names = ["constructor", "toString", "valueOf", "prototype", "length", "hasOwnProperty"];
    const mk = () => {
      const counts = {}, partial = {};
      for (const n of names) { counts[n] = { [n]: [1, 2], gen: [3] }; partial[n] = { 3: { r: 0, n: 4, v: 5 } }; }
      return doc({ reading: { counts, partial } });
    };
    const src = (strict ? '"use strict";\n' : "") + SOURCE;
    const win = {};
    const ctx = { localStorage: makeLocalStorage(), window: win, JSON, Object, Array, Set, Map, String, Number, Boolean, Math, Date, console, Error, isNaN, parseInt, crypto: globalThis.crypto, Uint8Array };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(src, ctx, { filename: "store-v2.js" });
    const m = plain(win.syncStoreV2.mergeDocs(mk(), doc()));
    for (const n of names) {
      assert.deepEqual(m.reading.counts[n], { [n]: [1, 2], gen: [3] }, `counts.${n}`);
      assert.deepEqual(m.reading.partial[n], { 3: { r: 0, n: 4, v: 5 } }, `partial.${n}`);
    }
    assert.equal(vm.runInContext("Object.gen === undefined && Object.constructor.gen === undefined", ctx), true, "Object에 쓰지 않는다");
    assert.equal(vm.runInContext("Object.prototype.valueOf.length === 0 && Object.prototype.valueOf[3] === undefined", ctx), true, "Object.prototype에 쓰지 않는다");
    assert.deepEqual(plain(win.syncStoreV2.mergeDocs(win.syncStoreV2.mergeDocs(mk(), doc()), mk()).reading), m.reading);
  });
}

test("읽기 기록: 아주 깊이 중첩된 알 수 없는 칸이 있어도 sameReading은 던지지 않고 다르다고 답한다", () => {
  const { store } = load();
  let deep = {};
  for (let i = 0; i < 10000; i++) deep = { x: deep };
  const a = doc({ reading: { unknown: deep } });
  assert.equal(store.sameReading(a, a), false);
  assert.equal(store.sameReading(a, doc()), false);
});

// ── 읽은 때와 걸린 시간(ADR-069 §2, §6) ──

test("읽은 때의 기록: 두 쪽의 건을 모두 모으고 똑같은 건은 하나만 남기며, 어느 쪽에서 병합해도 차례가 같다", () => {
  const { store } = load();
  const a = { log: [[300, "gen", 3, 40], [100, "gen", 1, 60]] };
  const b = { log: [[200, "exo", 2, 30, 1], [100, "gen", 1, 60], [100, "exo", 1, 5]] };
  const want = [[100, "exo", 1, 5], [100, "gen", 1, 60], [200, "exo", 2, 30, 1], [300, "gen", 3, 40]];
  assert.deepEqual(plain(store.mergeReading(a, b).log), want);
  assert.deepEqual(plain(store.mergeReading(b, a).log), want);
  const m = store.mergeReading(a, b);
  assert.deepEqual(plain(store.mergeReading(m, m).log), want);
  assert.deepEqual(plain(store.mergeReading(m, undefined).log), want);
});

test("읽은 때의 기록: 시각이 더 이른 건도 버리지 않는다 — 시계가 틀린 기기의 건", () => {
  const { store } = load();
  const m = store.mergeReading({ log: [[1796461200, "gen", 1, 60]] }, { log: [[5, "gen", 1, 60]] });
  assert.deepEqual(plain(m.log), [[5, "gen", 1, 60], [1796461200, "gen", 1, 60]]);
});

test("읽은 때의 기록: 형식이 어긋난 건은 버리고, 배열이 아닌 log는 없는 것으로 본다", () => {
  const { store } = load();
  const bad = [
    "x", null, {}, [100, "gen", 1], [-1, "gen", 1, 5], [1.5, "gen", 1, 5], ["100", "gen", 1, 5], [100, 7, 1, 5], [100, "", 1, 5],
    [100, "gen", 0, 5], [100, "gen", 1.5, 5], [100, "gen", 1, -1], [100, "gen", 1, "5"], [100, "gen", 1, 5, {}], [100, "gen", 1, 5, [1]],
    [100, "gen", 1, 5, 1, 2, 3, 4, 5],
  ];
  const m = store.mergeReading({ log: [...bad, [100, "gen", 1, 5]] }, { log: "x" });
  assert.deepEqual(plain(m.log), [[100, "gen", 1, 5]]);
  assert.equal(Object.hasOwn(store.mergeReading({ log: bad }, { cheered: 1 }), "log"), false);
  assert.equal(Object.hasOwn(store.mergeReading({ cheered: 1 }, { counts: {} }), "log"), false);
});

test("읽은 때의 기록: 이 버전이 모르는 뒤쪽 값(숫자와 문자열)은 그대로 옮긴다", () => {
  const { store } = load();
  const m = store.mergeReading({ log: [[100, "gen", 1, 5, 0, 540]] }, { log: [[100, "gen", 1, 5], [100, "gen", 1, 5, 1, "x"]] });
  // 시각이 같은 건의 차례는 건의 JSON 글자 차례다
  assert.deepEqual(plain(m.log), [[100, "gen", 1, 5, 0, 540], [100, "gen", 1, 5, 1, "x"], [100, "gen", 1, 5]]);
});

test("읽은 때의 기록: 문서를 병합해도 남고, 바뀌면 sameReading이 다르다고 답한다", () => {
  const { store } = load();
  const a = doc({ reading: { counts: { A: { gen: [1] } }, log: [[100, "gen", 1, 60]] } });
  const b = doc({ reading: { counts: { B: { gen: [0, 1] } }, log: [[200, "gen", 2, 30]] } });
  const m = store.mergeDocs(a, b);
  assert.deepEqual(plain(m.reading.log), [[100, "gen", 1, 60], [200, "gen", 2, 30]]);
  assert.equal(store.sameReading(m, a), false);
  assert.equal(store.sameReading(m, store.mergeDocs(b, a)), true);
});

test("읽기 기록: 멈춘 기록의 걸린 시간은 남는 쪽 기록의 값을 따르고, 어긋난 값은 옮기지 않는다", () => {
  const { store } = load();
  const rec = (n, d) => ({ partial: { gen: { 1: { r: 0, n, v: n, ...(d === undefined ? {} : { d }) } } } });
  assert.deepEqual(plain(store.mergeReading(rec(5, 40), rec(9, 70)).partial.gen[1]), { r: 0, n: 9, v: 9, d: 70 });
  assert.deepEqual(plain(store.mergeReading(rec(9, 70), rec(5, 40)).partial.gen[1]), { r: 0, n: 9, v: 9, d: 70 });
  assert.deepEqual(plain(store.mergeReading(rec(9), rec(5, 40)).partial.gen[1]), { r: 0, n: 9, v: 9 });
  for (const bad of [-1, 1.5, "70", null]) {
    assert.deepEqual(plain(store.mergeReading(rec(9, bad), rec(5, 40)).partial.gen[1]), { r: 0, n: 9, v: 9 }, String(bad));
  }
});

test("읽기 기록: 회차와 절 수가 같은 멈춘 기록은 걸린 시간이 큰 쪽이 남는다 — 더 읽지 않고 머문 시간이 동기화에서 사라지지 않는다", () => {
  const { store } = load();
  const rec = (d, v = 5) => ({ partial: { gen: { 1: { r: 0, n: 5, v, ...(d === undefined ? {} : { d }) } } } });
  // 이 기기가 더 읽지 않고 머물러 시간만 는 기록(70)과 드라이브의 옛 기록(40)
  assert.deepEqual(plain(store.mergeReading(rec(70), rec(40)).partial.gen[1]), { r: 0, n: 5, v: 5, d: 70 });
  assert.deepEqual(plain(store.mergeReading(rec(40), rec(70)).partial.gen[1]), { r: 0, n: 5, v: 5, d: 70 });
  // 병합 결과가 드라이브의 것과 달라 올린다
  const local = doc({ reading: rec(70) }), remote = doc({ reading: rec(40) });
  assert.equal(store.sameReading(store.mergeDocs(local, remote), remote), false);
  assert.equal(store.sameReading(store.mergeDocs(remote, local), local), true);
  // 걸린 시간이 같으면 같은 시각 규칙으로 정한다. 어느 쪽이 드라이브의 것이든 같다
  assert.deepEqual(plain(store.mergeReading(rec(40, 7), rec(40, 9)).partial.gen[1]), { r: 0, n: 5, v: 9, d: 40 });
  assert.deepEqual(plain(store.mergeReading(rec(40, 9), rec(40, 7)).partial.gen[1]), { r: 0, n: 5, v: 9, d: 40 });
  // 걸린 시간이 없는 기록(2.3.12까지의 버전이 쓴 기록)은 가장 작게 본다. 2단계는 sync.json에 쓰지 않아 그 버전과 서로 다시 올리지 않는다
  assert.deepEqual(plain(store.mergeReading(rec(70), rec(undefined)).partial.gen[1]), { r: 0, n: 5, v: 5, d: 70 });
  assert.deepEqual(plain(store.mergeReading(rec(undefined), rec(70)).partial.gen[1]), { r: 0, n: 5, v: 5, d: 70 });
  // 절 수가 많은 쪽은 걸린 시간이 작아도 남는다
  const far = { partial: { gen: { 1: { r: 0, n: 9, v: 9, d: 10 } } } };
  assert.deepEqual(plain(store.mergeReading(rec(70), far).partial.gen[1]), { r: 0, n: 9, v: 9, d: 10 });
  assert.deepEqual(plain(store.mergeReading(far, rec(70)).partial.gen[1]), { r: 0, n: 9, v: 9, d: 10 });
});

test("읽기 기록: 중단한 읽기가 회차와 절 수까지 같고 v만 다르면 어느 쪽이 드라이브의 것이든 같은 기록이 남는다", () => {
  const { store } = load();
  const rec = (v) => ({ partial: { gen: { 1: { r: 0, n: 5, v } } } });
  assert.deepEqual(plain(store.mergeReading(rec(7), rec(9)).partial.gen[1]), { r: 0, n: 5, v: 9 });
  assert.deepEqual(plain(store.mergeReading(rec(9), rec(7)).partial.gen[1]), { r: 0, n: 5, v: 9 });
});

// ── 시각이 같은 사본과 합치는 차례(2단계 계획 해석 15) ──
// 2단계에서는 기기 안의 문서, 다른 기기의 파일 여럿, sync.json을 차례와 상관없이 합친다. 그래서 시각이 같으면 드라이브의
// 사본을 남기지 않고 두 사본만 보고 정한다: 값이 있는 쪽(설정과 읽던 위치), 자기 키가 많은 쪽, _stableJson이 뒤에 오는 쪽.

// JSON with every object's keys sorted, to compare merge results whatever order their keys came in.
function sortedJson(v) {
  if (Array.isArray(v)) return `[${v.map(sortedJson).join(",")}]`;
  if (v !== null && typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${sortedJson(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

// mergeDocs(a, b) and mergeDocs(b, a), compared whatever their key order.
function bothOrders(store, a, b) {
  const ab = store.mergeDocs(a, b), ba = store.mergeDocs(b, a);
  assert.equal(sortedJson(ab), sortedJson(ba), "both orders give the same document");
  return plain(ab);
}

test("merge: same time keeps the copy whose stable JSON sorts later, on either side", () => {
  const { store } = load();
  const item = (name) => ({ id: "b1", type: "bookmark", name, parentId: null, _order: 0, _u: 100 });
  const m = bothOrders(store,
    doc({ items: { b1: item("R") }, settings: { theme: { v: "light", _u: 5 } }, lastRead: { v: { bookId: "john", chapter: 1 }, _u: 9 } }),
    doc({ items: { b1: item("L") }, settings: { theme: { v: "dark", _u: 5 } }, lastRead: { v: { bookId: "gen", chapter: 1 }, _u: 9 } }),
  );
  assert.equal(m.bookmarks.items.b1.name, "R");
  assert.equal(m.settings.theme.v, "light");
  assert.equal(m.lastRead.v.bookId, "john");
});

// 1.3.0 전부터 쓴 기기에서 옮긴 설정은 시각이 0이다(_docFromLegacyKeys). 받은 파일은 그 기능만 담은 문서라 다른 기능의 설정은
// 빈 기본값 { v: null, _u: 0 }이고, 문자열만 비교하면 "null"이 뒤에 와 옮긴 설정을 덮었다(2026-12-15 계획 리뷰).
test("merge: a setting moved from the legacy keys at time 0 stays over the empty default", () => {
  const { store } = load();
  for (const v of [18, false, "dark", 0]) {
    const m = bothOrders(store, doc({ settings: { fontSize: { v, _u: 0 } } }), doc({ settings: { fontSize: { v: null, _u: 0 } } }));
    assert.equal(m.settings.fontSize.v, v, String(v));
    const lr = bothOrders(store, doc({ lastRead: { v, _u: 0 } }), doc());
    assert.equal(lr.lastRead.v, v, `lastRead ${v}`);
  }
});

test("merge: at the same time the copy with more keys stays", () => {
  const { store } = load();
  // By text alone `{"_u":5,"v":"a"}` sorts after `{"_u":5,"v":"a","x":1}` (`}` > `,`).
  const m = bothOrders(store,
    doc({ settings: { theme: { v: "a", _u: 5, x: 1 } }, items: { b1: { id: "b1", type: "bookmark", name: "a", _u: 3, note: "n" } } }),
    doc({ settings: { theme: { v: "a", _u: 5 } }, items: { b1: { id: "b1", type: "bookmark", name: "a", _u: 3 } } }),
  );
  assert.equal(m.settings.theme.x, 1);
  assert.equal(m.bookmarks.items.b1.note, "n");
  const p = (extra) => ({ partial: { gen: { 1: { r: 0, n: 5, v: 5, d: 9, ...extra } } } });
  assert.equal(plain(store.mergeReading(p({ u: 1 }), p({}))).partial.gen[1].u, 1);
  assert.equal(plain(store.mergeReading(p({}), p({ u: 1 }))).partial.gen[1].u, 1);
});

test("merge: a stopped read keeps all its fields", () => {
  const { store } = load();
  const kept = { r: 0, n: 9, v: 9, d: 30, u: [[1, 9]] };
  const other = { r: 0, n: 5, v: 5, d: 40 };
  for (const [a, b] of [[kept, other], [other, kept]]) {
    assert.deepEqual(plain(store.mergeReading({ partial: { gen: { 1: a } } }, { partial: { gen: { 1: b } } })).partial.gen[1], kept);
  }
});

test("merge: a folder keeps this device's expanded whichever copy stays", () => {
  const { store } = load();
  const folder = (extra) => ({ id: "f", type: "folder", parentId: null, _order: 0, ...extra });
  const m = plain(store.mergeDocs(
    doc({ items: { f: folder({ name: "L", _u: 100, expanded: true }) } }),
    doc({ items: { f: folder({ name: "R", _u: 200 }) } }),
  ));
  assert.deepEqual(m.bookmarks.items.f, folder({ name: "R", _u: 200, expanded: true }));
  // Another copy's expanded never comes in, later or not.
  const closed = plain(store.mergeDocs(
    doc({ items: { f: folder({ name: "L", _u: 100 }) } }),
    doc({ items: { f: folder({ name: "R", _u: 200, expanded: true }) } }),
  ));
  assert.equal(Object.hasOwn(closed.bookmarks.items.f, "expanded"), false);
  // At the same time the copies are compared without it: `expanded: false` would make the first copy's keys as many.
  const a = doc({ items: { f: folder({ name: "R", _u: 100, expanded: false }) } });
  const b = doc({ items: { f: folder({ name: "R", _u: 100, z: 1 }) } });
  assert.deepEqual(plain(store.mergeDocs(a, b)).bookmarks.items.f, folder({ name: "R", _u: 100, z: 1, expanded: false }));
  assert.deepEqual(plain(store.mergeDocs(b, a)).bookmarks.items.f, folder({ name: "R", _u: 100, z: 1 }));
});

test("merge: stopped reads compare round, verses, time, then text", () => {
  const { store } = load();
  const both = (a, b) => {
    const ab = plain(store.mergeReading({ partial: { gen: { 1: a } } }, { partial: { gen: { 1: b } } })).partial.gen[1];
    const ba = plain(store.mergeReading({ partial: { gen: { 1: b } } }, { partial: { gen: { 1: a } } })).partial.gen[1];
    assert.deepEqual(ab, ba);
    return ab;
  };
  assert.deepEqual(both({ r: 1, n: 1, v: 1 }, { r: 0, n: 9, v: 9, d: 99 }), { r: 1, n: 1, v: 1 });
  assert.deepEqual(both({ r: 0, n: 6, v: 1 }, { r: 0, n: 5, v: 9, d: 99 }), { r: 0, n: 6, v: 1 });
  assert.deepEqual(both({ r: 0, n: 5, v: 1, d: 50 }, { r: 0, n: 5, v: 9, d: 40 }), { r: 0, n: 5, v: 1, d: 50 });
  // 걸린 시간이 없는 기록(2.3.12까지의 버전)은 가장 작게 본다. 0보다도 작다.
  assert.deepEqual(both({ r: 0, n: 5, v: 9 }, { r: 0, n: 5, v: 1, d: 0 }), { r: 0, n: 5, v: 1, d: 0 });
  assert.deepEqual(both({ r: 0, n: 5, v: 7, d: 40 }, { r: 0, n: 5, v: 9, d: 40 }), { r: 0, n: 5, v: 9, d: 40 });
});

// The comparison sees the record as it is kept: a d that is not a count and an own "__proto__" key are dropped first.
// Compared raw, the extra key decided at one step and was gone at the next, so the order of sources changed the result.
test("merge: a stopped read is compared as it is kept, whatever the order of sources", () => {
  const { store } = load();
  const A = { r: 0, n: 5, v: 1, d: "x" };
  const B = { r: 0, n: 5, v: 9 };
  const C = JSON.parse('{"__proto__":1,"r":0,"n":5,"v":1}');
  const src = (p) => doc({ reading: { partial: { gen: { 1: p } } } });
  for (const other of [A, C]) {
    const results = [[src(other), src(B)], [src(B), src(other)]].map((order) =>
      plain(store.mergeAll(doc(), order)).reading.partial.gen[1]);
    results.push(plain(store.mergeDocs(src(other), src(B))).reading.partial.gen[1]);
    results.push(plain(store.mergeDocs(src(B), src(other))).reading.partial.gen[1]);
    for (const got of results) assert.deepEqual(got, { r: 0, n: 5, v: 9 });
  }
});

test("merge: an unknown field that differs keeps the later stable JSON on both orders", () => {
  const { store } = load();
  const m = bothOrders(store,
    doc({ future: 1, obj: { a: 1, b: 0 }, reading: { extra: "R" } }),
    doc({ future: 2, obj: { a: 1 }, reading: { extra: "L", lonely: 1 } }),
  );
  assert.equal(m.future, 2);
  assert.deepEqual(m.obj, { a: 1, b: 0 }, "more keys first");
  assert.equal(m.reading.extra, "R");
  assert.equal(m.reading.lonely, 1, "a field one side lacks stays");
});

// A small seeded generator (mulberry32), so a failing case can be run again.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A document whose records share ids and times with the others: few ids, few times, time 0 next to the empty default.
function randomDoc(rand) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const maybe = (p = 0.5) => rand() < p;
  const items = {}, tombstones = {};
  for (const id of ["a", "b", "c", "d", "e"]) {
    if (maybe(0.7)) {
      items[id] = {
        id, type: id === "a" ? "folder" : "bookmark", name: pick(["가", "나", "다"]), parentId: pick([null, "a"]),
        _order: pick([0, 1]), _u: pick([0, 1, 2]),
        ...(maybe(0.3) ? { expanded: maybe() } : {}), ...(maybe(0.2) ? { note: pick(["x", "y"]) } : {}),
      };
    }
    if (maybe(0.3)) tombstones[id] = pick([1, 2, 3]);
  }
  const settings = {};
  for (const key of ["fontSize", "theme", "future-setting"]) {
    if (maybe(0.8)) settings[key] = { v: pick([null, 18, 20, false, 0, "dark"]), _u: pick([0, 0, 1]), ...(maybe(0.1) ? { x: 1 } : {}) };
  }
  const partial = { gen: {} };
  for (const ch of ["1", "2"]) {
    if (maybe(0.7)) {
      partial.gen[ch] = { r: pick([0, 1]), n: pick([3, 5]), v: pick([1, 5, 9]), ...(maybe() ? { d: pick([0, 10, 20, "x"]) } : {}),
        ...(maybe(0.3) ? { u: pick([[[1, 3]], [[2, 5]]]) } : {}) };
      // An own "__proto__" key, as JSON.parse leaves it: the merge drops it.
      if (maybe(0.2)) partial.gen[ch] = JSON.parse(`{"__proto__":1,${JSON.stringify(partial.gen[ch]).slice(1)}`);
    }
  }
  const log = [];
  for (let i = 0; i < 3; i++) if (maybe()) log.push([pick([100, 200]), pick(["gen", "exo"]), pick([1, 2]), pick([10, 20]), ...(maybe(0.3) ? [1] : [])]);
  return {
    bookmarks: { items, tombstones },
    settings,
    lastRead: maybe(0.8) ? { v: pick([null, { bookId: "gen", chapter: 1 }, { bookId: "exo", chapter: 2 }]), _u: pick([0, 1]) } : { v: null, _u: 0 },
    reading: {
      counts: { [pick(["A", "B"])]: { gen: [pick([0, 1]), pick([0, 1])] } },
      partial, log, cheered: pick([0, 1]),
      ...(maybe() ? { extra: pick(["p", "q", { k: 1 }, { k: 1, j: 2 }]) } : {}),
    },
    ...(maybe() ? { future: pick([1, 2, "z", [1]]) } : {}),
  };
}

/** @template T @param {T[]} list @returns {T[][]} */
function permutations(list) {
  if (list.length <= 1) return [list];
  return list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]));
}

test("mergeAll: every order of four sources gives the same document", () => {
  const { store } = load();
  for (let seed = 1; seed <= 60; seed++) {   // from seed 43: stopped reads that tie but for a d that is not a count
    const rand = rng(seed);
    const local = randomDoc(rand);
    const sources = [randomDoc(rand), randomDoc(rand), randomDoc(rand), randomDoc(rand)];
    const orders = permutations(sources);
    assert.equal(orders.length, 24);
    const want = sortedJson(store.mergeAll(local, orders[0]));
    for (const order of orders) assert.equal(sortedJson(store.mergeAll(local, order)), want, `seed ${seed}`);
    // expanded is this device's alone.
    const merged = store.mergeAll(local, sources);
    for (const [id, item] of Object.entries(merged.bookmarks.items)) {
      const own = local.bookmarks.items[id];
      assert.equal(item.expanded, own && Object.hasOwn(own, "expanded") ? own.expanded : undefined, `seed ${seed} ${id}`);
      assert.equal(Object.hasOwn(item, "expanded"), Boolean(own && Object.hasOwn(own, "expanded")), `seed ${seed} ${id}`);
    }
  }
});

// ── 문서 해시와 기기 식별자(2단계 계획 해석 1, 2, 6) ──

test("dataHash hashes the JSON text, undefined as null", () => {
  const { store } = load();
  assert.equal(store.dataHash({ a: 1 }), store.dataHash(JSON.parse('{"a":1}')));
  assert.notEqual(store.dataHash({ a: 1 }), store.dataHash({ a: 2 }));
  assert.equal(store.dataHash(undefined), store.dataHash(null));
  assert.match(store.dataHash([]), /^[0-9a-z]+$/);
});

test("saveLocal writes the doc hash as s5:; a doc an older build wrote does not match; no doc and no hash match", () => {
  const { store, localStorage } = load();
  assert.equal(store.docHashMatches(), true, "no doc and no hash");
  const d = doc({ settings: { theme: { v: "dark", _u: 5 } } });
  assert.equal(store.saveLocal(d), "saved");
  assert.equal(localStorage.getItem("bible-sync-doc-hash"), `s5:${store.dataHash(d)}`);
  assert.equal(store.docHashMatches(), true);
  // An older build saves the doc without the hash.
  localStorage.setItem("bible-bookmarks-v2", JSON.stringify(doc({ settings: { theme: { v: "light", _u: 6 } } })));
  assert.equal(store.docHashMatches(), false);
  assert.equal(load({ "bible-bookmarks-v2": JSON.stringify(d) }).store.docHashMatches(), false, "a doc and no hash");
  assert.equal(load({ "bible-sync-doc-hash": "s5:x" }).store.docHashMatches(), false, "a hash and no doc");
  // The hash write refused: the key goes, so the next start reads the doc as changed.
  store.saveLocal(d);
  const setItem = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    if (k === "bible-sync-doc-hash") throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    setItem(k, v);
  };
  assert.equal(store.saveLocal(doc()), "saved");
  assert.equal(localStorage.getItem("bible-sync-doc-hash"), null);
  assert.equal(store.docHashMatches(), false);
});

test("docHashMatches takes a doc hashed s2: by an earlier build or s5:, and no other notation", () => {
  const { store, localStorage } = load();
  const d = doc({ settings: { theme: { v: "dark", _u: 5 } } });
  const text = JSON.stringify(d);
  const h = store.dataHash(d);
  localStorage.setItem("bible-bookmarks-v2", text);
  for (const [hash, want] of [[`s2:${h}`, true], [`s5:${h}`, true], [`s3:${h}`, false], [`s9:${h}`, false], [h, false], [`s5:x`, false], [`s2:x`, false]]) {
    localStorage.setItem("bible-sync-doc-hash", hash);
    assert.equal(store.docHashMatches(), want, hash);
  }
});

// ── 옛 필드의 읽은 때의 기록(5단계 계획 해석 2, 4) ──

test("splitLog gives a copy without reading.log and that field's well-formed entries; the doc given stays as it was; a doc with no log gives none", () => {
  const { store } = load();
  const good = [[5, "gen", 1, 0], [3, "exo", 2, 1, 1]];
  const d = doc({ reading: { counts: { gen: { 1: 2 } }, cheered: 3, log: [...good, [1, "", 1, 0], "x", [1, "a", 0, 0]], extra: { k: 1 } } });
  const before = JSON.stringify(d);
  const out = plain(store.splitLog(d));
  assert.equal(JSON.stringify(d), before, "the doc given stays");
  assert.deepEqual(out.log, good);
  assert.deepEqual(out.doc.reading, { counts: { gen: { 1: 2 } }, cheered: 3, extra: { k: 1 } });
  assert.deepEqual(out.doc.settings, d.settings);
  assert.deepEqual(out.doc.bookmarks, d.bookmarks);
  const noLog = doc({ reading: { counts: { gen: { 1: 1 } } } });
  assert.deepEqual(plain(store.splitLog(noLog)), { doc: noLog, log: [] });
  const noReading = doc();
  assert.deepEqual(plain(store.splitLog(noReading)), { doc: noReading, log: [] });
  const notArray = doc({ reading: { log: "x" } });
  const s = plain(store.splitLog(notArray));
  assert.deepEqual(s.log, []);
  assert.equal("log" in s.doc.reading, false);
});

test("dropLogEntry takes that one entry out of the old field and saves; the other entries and the counts stay; null when it is not there", () => {
  const { store, localStorage } = load();
  const a = [5, "gen", 1, 0], b = [6, "gen", 2, 0], c = [7, "exo", 1, 1];
  store.saveLocal(doc({ reading: { counts: { gen: { 1: 1, 2: 1 } }, cheered: 2, log: [a, b, c] } }));
  assert.equal(store.dropLogEntry([...b]), "saved");
  const r = JSON.parse(localStorage.getItem("bible-bookmarks-v2")).reading;
  assert.deepEqual(r.log, [a, c]);
  assert.deepEqual(r.counts, { gen: { 1: 1, 2: 1 } });
  assert.equal(r.cheered, 2);
  assert.equal(store.docHashMatches(), true);
  const text = localStorage.getItem("bible-bookmarks-v2");
  assert.equal(store.dropLogEntry([...b]), null, "already gone");
  assert.equal(store.dropLogEntry([9, "gen", 1, 0]), null);
  assert.equal(localStorage.getItem("bible-bookmarks-v2"), text, "nothing was written");
  assert.equal(load().store.dropLogEntry(a), null, "no doc");
  const none = load();
  none.store.saveLocal(doc({ reading: { counts: {} } }));
  assert.equal(none.store.dropLogEntry(a), null, "no log field");
});

test("dropLogEntry saves nothing on a page that may not write the account's data", () => {
  const A = "a".repeat(32), B = "b".repeat(32);
  const before = JSON.stringify(doc({ reading: { log: [[5, "gen", 1, 0]] } }));
  const page = loadAccounts({ initialStorage: { "bible-sync-account": JSON.stringify({ hash: A }), "bible-bookmarks-v2": before } });
  loadAccounts({ shareWith: page }).accounts.settle(B);
  assert.equal(page.accounts.writable(), false);
  assert.equal(page.store.dropLogEntry([5, "gen", 1, 0]), "failed");
  assert.equal(page.localStorage.getItem("bible-bookmarks-v2"), before);
});

test("mergeReading keeps the local old field when the other side has no log", () => {
  const { store } = load();
  const log = [[5, "gen", 1, 0], [6, "gen", 2, 0]];
  const local = { counts: { gen: { 1: 1 } }, log };
  assert.deepEqual(plain(store.mergeReading(local, { counts: { gen: { 1: 2 } } }).log), log);
  assert.deepEqual(plain(store.mergeReading({ counts: { gen: { 1: 2 } } }, local).log), log);
  assert.equal("log" in store.mergeReading({ counts: {} }, { counts: {} }), false);
});

test("isLogEntry and mergeLog are exported", () => {
  const { store } = load();
  assert.equal(store.isLogEntry([1, "gen", 1, 0]), true);
  assert.equal(store.isLogEntry([1, "gen", 0, 0]), false);
  assert.deepEqual(plain(store.mergeLog([[2, "a", 1, 0]], [[1, "a", 1, 0], [2, "a", 1, 0]])), [[1, "a", 1, 0], [2, "a", 1, 0]]);
});

test("renewDeviceId writes a new 36-character id and getDeviceId returns it", () => {
  const { store, localStorage } = load();
  const before = store.getDeviceId();
  const id = store.renewDeviceId();
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.notEqual(id, before);
  assert.equal(store.getDeviceId(), id);
  assert.equal(JSON.parse(localStorage.getItem("bible-sync-meta")).deviceId, id);
  // A refused write keeps the new id for this page, not the stored one.
  localStorage.setItem = () => { throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); };
  const unsaved = store.renewDeviceId();
  assert.notEqual(unsaved, id);
  assert.equal(store.getDeviceId(), unsaved);
  assert.equal(JSON.parse(localStorage.getItem("bible-sync-meta")).deviceId, id);
});

// ── 다른 기기의 변경으로 치는 병합 (remoteChanges, known-issues §15.2) ──
// 상태 기계의 시험(72, 72b, 72c)에서 옮겼다. 2단계부터 이 판단은 cycle.js가 병합한 직후에 부른다.
// 「다른 기기에서 바뀐 것이 있는가」는 로컬 문서를 id로 찾는다. 일반 객체는 toString 같은 이름에 물려받은 함수로 답해, 그 id의
// 삭제 기록만 새로 받은 병합을 바뀐 것이 없다고 보았다(안내가 뜨지 않았다).
test("remoteChanges: 기본 속성 이름의 id라도, 이 기기에 보이는 북마크를 지운 삭제 기록은 다른 기기의 변경으로 친다", () => {
  const { store } = load();
  const local = doc({ items: { toString: { id: "toString", type: "bookmark", parentId: null, _order: 0, _u: 5 } } });
  assert.equal(store.remoteChanges(local, doc({ tombstones: { toString: 10 } })), true);
});

// 2026-10-31 전의 버전은 앱을 시작할 때 30일 지난 삭제 기록을 기기에서 지웠고, 첫 병합이 드라이브에서 그 기록을 다시 넣었다.
// 그 기록을 다른 기기의 변경으로 세어, 그런 기록이 있는 사용자는 앱을 열 때마다 안내를 보았다(2026-10-31 리뷰).
test("remoteChanges: 이 기기에 없는 북마크의 삭제 기록은 다른 기기의 변경으로 치지 않는다 — 다시 들어온 옛 삭제 기록", () => {
  const { store } = load();
  assert.equal(store.remoteChanges(doc(), doc({ tombstones: { gone: 10 } })), false);
});

// 옛 버전은 삭제 기록보다 이른 북마크를 문서에 남겼다. 그 북마크는 이 기기에서도 보이지 않으므로, 병합이 지워도 바뀐 것이 아니다.
test("remoteChanges: 이 기기에서 이미 삭제 기록에 가려진 북마크가 병합에서 빠져도 다른 기기의 변경으로 치지 않는다", () => {
  const { store } = load();
  const local = doc({ items: { hidden: { id: "hidden", type: "bookmark", parentId: null, _order: 0, _u: 5 } }, tombstones: { hidden: 10 } });
  assert.equal(store.remoteChanges(local, doc({ tombstones: { hidden: 10 } })), false);
});

// 옛 버전의 목록에서 옮긴 항목은 수정 시각이 0이다(known-issues §34). 그 목록을 처음 받는 기기에서 시각을 0과 견주면 변경으로
// 보지 않아, 저장이 거절돼도 알리지 않았다(PR #451 리뷰). 상태 기계의 시험 75a에서 옮겼다.
test("remoteChanges: 이 기기에 없던 항목이 들어오면 수정 시각이 0이어도 다른 기기의 변경으로 본다", () => {
  const { store } = load();
  const merged = doc({ items: { old: { id: "old", type: "bookmark", parentId: null, _order: 0, _u: 0 } } });
  assert.equal(store.remoteChanges(doc(), merged), true);
});

// ── The profile (ADR-094 §3, §6) ─────────────────────────────────────────────
// 앱 안의 이름과 사진은 동기화 문서의 `profile` 필드다. 항목마다 나중에 바꾼 쪽이 남고, 시각이 같으면 설정과 같은 규칙이다.

const PHOTO_A = "data:image/jpeg;base64,QUFB";
const PHOTO_B = "data:image/jpeg;base64,QkJC";

test("merge profile: the later entry stays, entry by entry, whatever the order", () => {
  const { store } = load();
  const m = bothOrders(store,
    { ...doc(), profile: { name: { v: "요셉", _u: 10 }, photo: { v: PHOTO_A, _u: 30 } } },
    { ...doc(), profile: { name: { v: "마리아", _u: 20 }, photo: { v: PHOTO_B, _u: 5 } } },
  );
  assert.deepEqual(m.profile, { name: { v: "마리아", _u: 20 }, photo: { v: PHOTO_A, _u: 30 } });
});

test("merge profile: a cleared value at a later time wins; the same time goes by the tie rule (a value first)", () => {
  const { store } = load();
  let m = bothOrders(store, { ...doc(), profile: { photo: { v: null, _u: 40 } } }, { ...doc(), profile: { photo: { v: PHOTO_A, _u: 30 } } });
  assert.deepEqual(m.profile.photo, { v: null, _u: 40 });
  m = bothOrders(store, { ...doc(), profile: { name: { v: null, _u: 7 } } }, { ...doc(), profile: { name: { v: "요셉", _u: 7 } } });
  assert.equal(m.profile.name.v, "요셉");
  m = bothOrders(store, { ...doc(), profile: { name: { v: "가", _u: 7 } } }, { ...doc(), profile: { name: { v: "나", _u: 7 } } });
  assert.equal(m.profile.name.v, "나", "문자열이 뒤에 오는 쪽");
});

test("merge profile: one side only, unknown entries kept, none on either side gives no field", () => {
  const { store } = load();
  let m = bothOrders(store, { ...doc(), profile: { name: { v: "요셉", _u: 1 }, later: { v: "x", _u: 2 } } }, doc());
  assert.deepEqual(m.profile, { name: { v: "요셉", _u: 1 }, later: { v: "x", _u: 2 } });
  m = bothOrders(store, doc(), doc());
  assert.equal(Object.hasOwn(m, "profile"), false, "프로필이 없는 문서끼리 합치면 필드가 생기지 않는다");
  m = bothOrders(store, { ...doc(), profile: { name: { v: "a", _u: 1 } } }, { ...doc(), profile: "broken" });
  assert.deepEqual(m.profile, { name: { v: "a", _u: 1 } }, "객체가 아닌 쪽은 없는 것으로 읽는다");
});

test("saveProfileEntry writes a later time than the one stored; loadProfile reads it back", () => {
  const { store } = load({}, { now: 1000 });
  assert.deepEqual(plain(store.loadProfile()), {});
  assert.equal(store.saveProfileEntry("name", "요셉"), "saved");
  assert.deepEqual(plain(store.loadProfile().name), { v: "요셉", _u: 1000 });
  // A received entry stamped ahead of this device's clock: the next edit still goes after it.
  const d = store.loadLocal();
  d.profile.name = { v: "마리아", _u: 5000 };
  store.saveLocal(d);
  store.saveProfileEntry("name", null);
  assert.deepEqual(plain(store.loadProfile().name), { v: null, _u: 5001 });
  assert.equal(store.saveProfileEntry("photo", PHOTO_A), "saved");
  assert.equal(store.loadProfile().photo.v, PHOTO_A);
  assert.equal(store.loadLocal().settings.fontSize.v, null, "다른 필드는 그대로");
});

// ── 리본의 보던 절과 두 기기의 저장(ADR-096 §4의 표) ──
// 기기마다 저장소를 따로 두고, 동기화는 두 기기의 문서를 병합해 각자 저장하는 것으로 흉내 낸다(ADR-081 §3: 병합은 차례와
// 상관없이 같은 결과다). 시계는 기기를 다시 불러 앞으로 옮긴다.
function ribbonDevice(now) {
  const dev = load({}, { now });
  return {
    ...dev,
    at(t) { const next = load({}, { now: t, localStorage: dev.localStorage }); dev.store = next.store; return this; },
    get s() { return dev.store; },
  };
}
function syncDevices(a, b) {
  const merged = a.s.mergeDocs(a.s.loadLocal(), b.s.loadLocal());
  a.s.saveLocal(JSON.parse(JSON.stringify(merged)));
  b.s.saveLocal(JSON.parse(JSON.stringify(merged)));
}
const ribbonBm = (extra = {}) => ({ type: "bookmark", id: "r1", bookId: "gen", chapter: 1, verseSpec: "all", label: "창세 1장", note: "", at: 12, createdAt: 50, ...extra });
const idsOf = (s) => plain(s.loadBookmarks()).map((n) => n.id);

test("보던 절(at)만 다른 사본은 다른 내용이다 — 칸을 바꿔 저장하면 수정 시각이 오른다(_contentKey)", () => {
  const a = ribbonDevice(100);
  a.s.saveBookmarks([ribbonBm()]);
  const before = a.s.loadLocal().bookmarks.items.r1._u;
  a.at(200).s.saveBookmarks([ribbonBm({ at: 30 })]);
  assert.ok(a.s.loadLocal().bookmarks.items.r1._u > before);
  a.at(300).s.saveBookmarks([ribbonBm({ at: 30 })]);
  assert.equal(a.s.loadLocal().bookmarks.items.r1._u, 200, "같은 내용이면 시각이 그대로다");
});

test("받은 칸(at)은 다른 것을 고쳐 저장해도 남는다 — 옛 버전 기기가 칸을 지니는 까닭(일곱째 줄)", () => {
  // 이 시험은 지금의 저장소로 돈다. 옛 버전이 칸을 남기는 것은 같은 코드(`_flattenTree`의 나머지 칸 펼치기, `bookmarkTreeFromFlat`)가
  // 2.4.x에도 있기 때문이다. 여기서는 받은 항목을 트리로 읽어 이름만 고쳐 저장해도 칸이 남는지를 본다.
  const a = ribbonDevice(100), c = ribbonDevice(100);
  a.s.saveBookmarks([ribbonBm()]);
  syncDevices(a, c);
  const tree = plain(c.s.loadBookmarks());
  tree[0].label = "C의 이름";
  c.at(200).s.saveBookmarks(tree);
  syncDevices(a, c);
  const got = plain(a.s.loadBookmarks())[0];
  assert.equal(got.label, "C의 이름");
  assert.equal(got.at, 12);
});

test("두 기기가 동기화 전에 같은 장을 리본으로 저장하면 장 전체 북마크 둘이 남는다(아홉째 줄)", () => {
  const a = ribbonDevice(100), b = ribbonDevice(100);
  a.s.saveBookmarks([ribbonBm({ id: "ra" })]);
  b.s.saveBookmarks([ribbonBm({ id: "rb", at: 3 })]);
  syncDevices(a, b);
  assert.deepEqual(idsOf(a.s).sort(), ["ra", "rb"]);
});

// ── 올리지 않은 고르기 표시와 거두기(ADR-102 §4, 설계 reading-grid §6의 7, 10, 11) ──

const PICK_KEY = "bible-round-pick-pending";
const PK1 = "3f9c1a7e5b2d4c80", PK2 = "a41d0c9e77b25f13";
const pickDoc = (rounds) => JSON.stringify({ bookmarks: { items: {}, tombstones: {} }, settings: {}, reading: { counts: { d: { gen: [1] } }, rounds } });
const readRounds = (localStorage) => JSON.parse(localStorage.getItem("bible-bookmarks-v2")).reading.rounds;

test("loadPickMarker: 형식에 맞는 표시만 읽는다", () => {
  const { store, localStorage } = load();
  assert.equal(store.PICK_KEY, PICK_KEY);
  assert.equal(store.loadPickMarker(), null);
  assert.equal(store.savePickMarker({ R: 2, p: PK1, t: 100, at: 5000 }), true);
  assert.deepEqual(plain(store.loadPickMarker()), { R: 2, p: PK1, t: 100, at: 5000 });
  for (const bad of ["{", "[]", JSON.stringify({ R: 0, p: PK1, t: 1, at: 1 }), JSON.stringify({ R: 2, p: "X", t: 1, at: 1 }),
    JSON.stringify({ R: 2, p: PK1, t: -1, at: 1 }), JSON.stringify({ R: 2, p: PK1, t: 1 })]) {
    localStorage.setItem(PICK_KEY, bad);
    assert.equal(store.loadPickMarker(), null, bad);
  }
  store.clearPickMarker();
  assert.equal(localStorage.getItem(PICK_KEY), null);
});

test("withdrawPick: 그 회차의 p, t, c가 표시와 같을 때만 지우고 done과 다른 필드는 남긴다", () => {
  const { store, localStorage } = load({ "bible-bookmarks-v2": pickDoc({
    "1": { p: PK2, t: 50, c: 1, done: 70 }, "2": { p: PK1, t: 100, c: 1, x: 3, done: 90 }, "3": { p: PK1, t: 200, c: 1 } }) });
  assert.equal(store.withdrawPick({ R: 2, p: PK1, t: 100, at: 1 }), "saved");
  assert.deepEqual(plain(readRounds(localStorage)), { "1": { p: PK2, t: 50, c: 1, done: 70 }, "2": { x: 3, done: 90 }, "3": { p: PK1, t: 200, c: 1 } });
  // 남는 것이 없는 회차는 없앤다
  assert.equal(store.withdrawPick({ R: 3, p: PK1, t: 200, at: 1 }), "saved");
  assert.deepEqual(Object.keys(readRounds(localStorage)), ["1", "2"]);
});

test("withdrawPick: 기록이 바뀌었으면(다른 그림, 다른 시각, 연결하지 않고 정함, 없음) 아무것도 쓰지 않는다", () => {
  const initial = pickDoc({ "2": { p: PK1, t: 100, c: 1 }, "3": { p: PK1, t: 100 } });
  const { store, localStorage } = load({ "bible-bookmarks-v2": initial });
  assert.equal(store.withdrawPick({ R: 2, p: PK2, t: 100, at: 1 }), null);
  assert.equal(store.withdrawPick({ R: 2, p: PK1, t: 101, at: 1 }), null);
  assert.equal(store.withdrawPick({ R: 3, p: PK1, t: 100, at: 1 }), null, "c가 없으면 이 기기가 연결한 채 정한 것이 아니다");
  assert.equal(store.withdrawPick({ R: 4, p: PK1, t: 100, at: 1 }), null);
  assert.equal(store.withdrawPick(null), null);
  assert.equal(localStorage.getItem("bible-bookmarks-v2"), initial);
});

test("withdrawPick: 마지막 회차를 거두면 rounds를 없앤다", () => {
  const { store, localStorage } = load({ "bible-bookmarks-v2": pickDoc({ "1": { p: PK1, t: 100, c: 1 } }) });
  assert.equal(store.withdrawPick({ R: 1, p: PK1, t: 100, at: 1 }), "saved");
  assert.equal(JSON.parse(localStorage.getItem("bible-bookmarks-v2")).reading.rounds, undefined);
});

test("dropStalePick: 30초가 넘었거나 지금보다 늦은 표시는 그 고르기를 거두고 표시를 지운다. 30초 안의 표시는 그대로다", () => {
  const rounds = { "2": { p: PK1, t: 100, c: 1 } };
  for (const [at, now, dropped] of [[1_000, 31_001, true], [1_000, 31_000, false], [1_000, 20_000, false], [50_000, 20_000, true]]) {
    const { store, localStorage } = load({ "bible-bookmarks-v2": pickDoc(rounds), [PICK_KEY]: JSON.stringify({ R: 2, p: PK1, t: 100, at }) });
    store.dropStalePick(now);
    assert.equal(localStorage.getItem(PICK_KEY) === null, dropped, `at ${at}, now ${now}`);
    assert.equal(readRounds(localStorage)?.["2"]?.p === PK1, !dropped, `at ${at}, now ${now}`);
  }
});

test("dropStalePick: 형식이 틀린 표시는 지우기만 하고, 표시가 없으면 아무것도 쓰지 않는다", () => {
  const initial = pickDoc({ "2": { p: PK1, t: 100, c: 1 } });
  const a = load({ "bible-bookmarks-v2": initial, [PICK_KEY]: "{" });
  a.store.dropStalePick(1e12);
  assert.equal(a.localStorage.getItem(PICK_KEY), null);
  assert.equal(a.localStorage.getItem("bible-bookmarks-v2"), initial);
  const b = load({ "bible-bookmarks-v2": initial });
  b.store.dropStalePick(1e12);
  assert.equal(b.localStorage.getItem("bible-bookmarks-v2"), initial);
});
