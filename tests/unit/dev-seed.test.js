// ── Unit tests for js/app/dev-seed.js ───────────────────────────────────────
// Run with: node --test tests/unit/dev-seed.test.js
//
// dev 주소의 시험 기록(이슈 #1236, ADR-110). The SEED_CALC and SEED_FLOW blocks run in node:vm (the module's own imports
// need a page); the user-data DB is an in-memory fake behind the same withStore/request surface as js/idb.js. The seeded
// record is read back through art-export.js `roundSpan` and reading-rounds.js `justFinished`, the code the stats screen
// uses, so the period and time the saved picture shows are the ones checked here.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");
const SOURCE = read("js/app/dev-seed.js");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = vm.createContext({ Object, Array, Number, String, Math, Map, Set, Date, JSON, Infinity, Promise, Error });
vm.runInContext(
  `${extractBlock("SEED_CALC", SOURCE)}
   ${extractBlock("SEED_FLOW", SOURCE)}
   ${extractBlock("EXPORT_CALC", read("js/app/art-export.js"))}
   ${extractBlock("ROUNDS_CALC", read("js/app/reading-rounds.js"))}
   this.fns = { DEV_SEED_KEY, SEED_BACKUP_KEY, SEED_HOSTS, SEED_DAYS, SEED_SECONDS, SEED_TEXT, seedRefusal, seedReading, plantSeed,
     restoreSeed, roundSpan, exportTexts, justFinished, roundDone };`,
  ctx,
  { filename: "dev-seed.js" },
);
const fns = ctx.fns;
const plain = (v) => JSON.parse(JSON.stringify(v));

const FIRST = "acfc50e8f88c2429";
// A small canon: two books and a liturgical one the seed leaves out.
const BOOKS = [
  { id: "gen", division: "old_testament", chapter_count: 3 },
  { id: "jhn", division: "new_testament", chapter_count: 2 },
  { id: "ps151", division: "liturgical", chapter_count: 1 },
];
const NOW = Math.floor(new Date(2026, 11, 25, 12).getTime() / 1000);

// ── The user-data DB: two stores of the real spec, behind js/idb.js's surface ──

function fakeIdb() {
  const stores = { "reading-log": new Map(), meta: new Map() };
  const req = (result) => ({ result });
  const idb = {
    stores,
    async withStore(spec, name, mode, fn) {
      assert.equal(spec.name, "bible-user-data");
      const m = stores[name];
      // Writes land at commit: a fn that throws leaves the store as it was.
      const draft = new Map(m);
      const store = {
        getAllKeys: () => req([...draft.keys()].sort()),
        getAll: () => req([...draft.keys()].sort().map((k) => draft.get(k))),
        get: (k) => req(draft.get(k)),
        put: (v, k) => { if (mode !== "readwrite") throw new Error("readonly"); draft.set(k, structuredClone(v)); },
        delete: (k) => { if (mode !== "readwrite") throw new Error("readonly"); draft.delete(k); },
        clear: () => { if (mode !== "readwrite") throw new Error("readonly"); draft.clear(); },
      };
      const out = await fn(store);
      if (mode === "readwrite") { m.clear(); for (const [k, v] of draft) m.set(k, v); }
      return out;
    },
    request: (r) => Promise.resolve(r.result),
  };
  return idb;
}

function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}

const REAL_READING = { counts: { me: { gen: [2, 1, 0] } }, cheered: 0, log: [[NOW - 5000, "gen", 1, 300]], partial: { gen: { 3: { r: 1, n: 4, v: 2 } } } };
const REAL_LOG = [[NOW - 9000, "gen", 2, 120, 0, "0-9", 10], [NOW - 100, "jhn", 1, 60]];
const REAL_ART = { width: 1, height: 1, rgb: new Uint8Array([1, 2, 3]), title: "실제 그림" };

function env({ hostname = "localhost", storage = fakeStorage(), connected = false, idb = fakeIdb(), artList = { first: FIRST } } = {}) {
  let reading = structuredClone(REAL_READING);
  for (const e of REAL_LOG) idb?.stores["reading-log"].set(JSON.stringify(e), e);
  idb?.stores.meta.set("art:1111aaaa2222bbbb", structuredClone(REAL_ART));
  idb?.stores.meta.set("google-profile", { name: "keep" });
  const saves = [];
  return {
    get reading() { return reading; },
    saves,
    idb,
    storage,
    env: {
      hostname,
      storage,
      connected: () => connected,
      store: {
        loadReading: () => structuredClone(reading),
        saveReading: (r) => { reading = structuredClone(r); saves.push(r); return "saved"; },
        getDeviceId: () => "dev1",
      },
      idb,
      db: idb ? { name: "bible-user-data", version: 1 } : null,
      loadBooks: async () => BOOKS,
      loadArtList: async () => artList,
      now: () => NOW,
    },
  };
}

// ── seedRefusal ──

test("seedRefusal: dev 호스트가 아니면 운영, 동기화를 켰거나 연결했으면 계정, IndexedDB가 없으면 거절한다", () => {
  const ok = { hostname: "dev.anglican.kr", syncOn: false, connected: false, idb: true };
  assert.equal(fns.seedRefusal(ok), null);
  assert.equal(fns.seedRefusal({ ...ok, hostname: "localhost" }), null);
  assert.equal(fns.seedRefusal({ ...ok, hostname: "127.0.0.1" }), null);
  for (const hostname of ["bible.anglican.kr", "www.bible.anglican.kr", "127.0.0.2", "dev.anglican.kr.evil.example", ""]) {
    assert.equal(fns.seedRefusal({ ...ok, hostname }), fns.SEED_TEXT.prod, hostname);
  }
  assert.equal(fns.seedRefusal({ ...ok, syncOn: true }), fns.SEED_TEXT.synced);
  assert.equal(fns.seedRefusal({ ...ok, connected: true }), fns.SEED_TEXT.synced);
  assert.equal(fns.seedRefusal({ ...ok, idb: false }), fns.SEED_TEXT.noDb);
  assert.equal(fns.seedRefusal({ ...ok, hostname: "bible.anglican.kr", connected: true }), fns.SEED_TEXT.prod, "운영이 먼저");
});

test("SEED_HOSTS는 helpers.js의 DEV_HOSTS, sw.js의 IS_DEV와 같다", () => {
  const helpers = read("js/app/helpers.js").match(/const DEV_HOSTS = (\[[^\]]*\]);/)?.[1];
  assert.deepEqual(plain(fns.SEED_HOSTS), JSON.parse(String(helpers)));
  const sw = read("sw.js").match(/const IS_DEV =([\s\S]*?);/)?.[1] ?? "";
  assert.deepEqual([...sw.matchAll(/"([^"]+)"/g)].map((m) => m[1]), plain(fns.SEED_HOSTS));
});

test("표시의 이름이 연결(drive-sync.js), 동기화 시작(state-machine.js), 설정, app.js에서 같다", () => {
  assert.equal(fns.DEV_SEED_KEY, "bible-dev-seed");
  for (const rel of ["js/drive-sync.js", "js/sync/state-machine.js", "js/app/settings-ui.js", "js/app.js"]) {
    assert.ok(read(rel).includes(`"${fns.DEV_SEED_KEY}"`), rel);
  }
  // 연결은 표시가 있으면 리디렉션 전에 끝난다
  const signIn = read("js/drive-sync.js").match(/function signIn\(\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  assert.ok(signIn.indexOf("bible-dev-seed") >= 0 && signIn.indexOf("bible-dev-seed") < signIn.indexOf("beginRedirectAuth"));
  // 동기화는 IDLE의 SYNC_REQUEST에서만 시작하고, 그 조건에 표시가 있다
  const sm = read("js/sync/state-machine.js");
  assert.equal((sm.match(/_transition\(S\.SYNCING/g) ?? []).length, 1);
  assert.match(sm, /event\.type === "SYNC_REQUEST" && !_session\.held && !_devSeedHeld\(\)\) \{\s*\/\/[^\n]*\n[\s\S]*?_transition\(S\.SYNCING/);
});

// ── seedReading: what the stats screen and the saved picture read from it ──

test("seedReading: 통독에 드는 모든 장을 한 번, 1회차를 마친 직후, 기간 300일과 읽은 시간 약 80시간", () => {
  const r = fns.seedReading({ books: BOOKS, deviceId: "dev1", first: FIRST, now: NOW });
  assert.deepEqual(plain(r.counts), { dev1: { gen: [1, 1, 1], jhn: [1, 1] } });
  assert.equal(r.cheered, 1);
  const done = NOW - 60;
  assert.deepEqual(plain(r.rounds), { 1: { p: FIRST, t: done - 299 * 86400, done } });
  assert.equal(r.log.length, 5);
  assert.deepEqual(plain(r.log.map((e) => [e[1], e[2]])), [["gen", 1], ["gen", 2], ["gen", 3], ["jhn", 1], ["jhn", 2]]);
  assert.equal(r.log.reduce((s, e) => s + e[3], 0), fns.SEED_SECONDS);
  assert.equal(r.log[0][0], done - 299 * 86400);
  assert.equal(r.log.at(-1)[0], done);
  // 통계 화면: 2회차에서 보면 완독 직후다(마친 뒤 센 장이 없다)
  assert.equal(fns.justFinished(r, 2, r.log).round, 1);
});

test("seedReading: 성서의 1,328장이면 건마다 한 시간 안이고, 저장하는 그림에 300일과 약 80시간이 적힌다", () => {
  // 통독에 드는 73권 1,328장(ADR-102 §2). 건마다 한 시간까지만 세므로(art-export.js `LOG_ENTRY_MAX_SEC`) 장이 적은 목록으로는 보지 않는다
  const books = [{ id: "a", division: "old_testament", chapter_count: 1000 }, { id: "b", division: "new_testament", chapter_count: 328 },
    { id: "c", division: "liturgical", chapter_count: 150 }];
  const r = fns.seedReading({ books, deviceId: "d", first: FIRST, now: NOW });
  assert.equal(r.log.length, 1328);
  assert.equal(r.log.reduce((s, e) => s + e[3], 0), 80 * 3600);
  assert.ok(r.log.every((e) => e[3] <= 3600 && e[0] <= NOW - 60));
  for (let i = 1; i < r.log.length; i++) assert.ok(r.log[i][0] >= r.log[i - 1][0]);
  const span = fns.roundSpan({ round: 1, done: fns.roundDone(r, 1), prevDone: null, logs: r.log, books });
  const texts = fns.exportTexts({ span, title: "돌아온 탕자", artist: "렘브란트", year: "1668년경" });
  assert.equal(texts.round, "첫 번째 성서 완독");
  assert.match(texts.period, /^\d{4}\.\d{1,2}\.\d{1,2} – \d{4}\.\d{1,2}\.\d{1,2} · 300일$/);
  assert.equal(texts.time, "읽은 시간 약 80시간");
});

// ── plantSeed and restoreSeed ──

test("plantSeed: 운영 주소에서는 거절하고 아무것도 쓰지 않는다", async () => {
  for (const hostname of ["bible.anglican.kr", "127.0.0.2"]) {
    const t = env({ hostname });
    assert.equal(await fns.plantSeed(t.env), fns.SEED_TEXT.prod);
    assert.equal(t.saves.length, 0);
    assert.equal(t.storage.getItem(fns.DEV_SEED_KEY), null);
    assert.equal(t.idb.stores.meta.has(fns.SEED_BACKUP_KEY), false);
    assert.equal(t.idb.stores["reading-log"].size, REAL_LOG.length);
    assert.equal(await fns.restoreSeed(t.env), fns.SEED_TEXT.prod);
  }
});

test("plantSeed: 계정을 연결했거나 동기화를 켠 기기에서는 거절하고 아무것도 쓰지 않는다", async () => {
  for (const t of [env({ connected: true }), env({ storage: fakeStorage({ "bible-drive-sync": "1" }) })]) {
    assert.equal(await fns.plantSeed(t.env), fns.SEED_TEXT.synced);
    assert.equal(t.saves.length, 0);
    assert.equal(t.storage.getItem(fns.DEV_SEED_KEY), null);
    assert.equal(t.idb.stores.meta.has(fns.SEED_BACKUP_KEY), false);
  }
  const off = env({ storage: fakeStorage({ "bible-drive-sync": "0" }) });
  assert.equal(await fns.plantSeed(off.env), null, "연결을 해제한 기기(\"0\")는 심는다");
});

test("plantSeed: 보관하고, 표시를 남기고, 읽은 때의 기록을 비우고, 심은 기록을 저장한다. 다른 meta 키는 그대로다", async () => {
  const t = env();
  assert.equal(await fns.plantSeed(t.env), null);
  const backup = t.idb.stores.meta.get(fns.SEED_BACKUP_KEY);
  assert.deepEqual(plain(backup.reading), plain(REAL_READING));
  assert.deepEqual(plain(backup.log.map(([, v]) => v)).sort(), plain(REAL_LOG).sort());
  assert.deepEqual(backup.art.map(([k]) => k), ["art:1111aaaa2222bbbb"]);
  assert.equal(backup.at, NOW);
  assert.ok(t.storage.getItem(fns.DEV_SEED_KEY) !== null);
  assert.equal(t.idb.stores["reading-log"].size, 0);
  assert.deepEqual(plain(t.reading), plain(fns.seedReading({ books: BOOKS, deviceId: "dev1", first: FIRST, now: NOW })));
  assert.deepEqual(t.idb.stores.meta.get("google-profile"), { name: "keep" });
});

test("plantSeed: 두 번 심어도 보관본은 처음의 실제 기록이다", async () => {
  const t = env();
  await fns.plantSeed(t.env);
  const first = structuredClone(t.idb.stores.meta.get(fns.SEED_BACKUP_KEY));
  await fns.plantSeed(t.env);
  assert.deepEqual(plain(t.idb.stores.meta.get(fns.SEED_BACKUP_KEY)), plain(first));
  assert.deepEqual(plain(first.reading), plain(REAL_READING));
});

test("plantSeed: 그림 목록을 받지 못하면 아무것도 바꾸지 않고 실패한다", async () => {
  const t = env({ artList: null });
  await assert.rejects(fns.plantSeed(t.env));
  assert.equal(t.saves.length, 0);
  assert.equal(t.storage.getItem(fns.DEV_SEED_KEY), null);
  assert.equal(t.idb.stores["reading-log"].size, REAL_LOG.length);
});

test("restoreSeed: 읽기 기록, 읽은 때의 기록, 그림을 그대로 돌려놓고 보관본과 표시를 지운다", async () => {
  const t = env();
  await fns.plantSeed(t.env);
  // 심은 동안: 통계 화면이 받은 그림과, 실제 그림을 지운 일, 읽은 장 하나
  t.idb.stores.meta.set(`art:${FIRST}`, { title: "돌아온 탕자" });
  t.idb.stores.meta.delete("art:1111aaaa2222bbbb");
  t.idb.stores["reading-log"].set("x", [NOW, "gen", 1, 30]);
  assert.equal(await fns.restoreSeed(t.env), "restored");
  assert.deepEqual(plain(t.reading), plain(REAL_READING));
  assert.deepEqual(plain([...t.idb.stores["reading-log"].values()]).sort(), plain(REAL_LOG).sort());
  assert.deepEqual([...t.idb.stores["reading-log"].keys()].sort(), REAL_LOG.map((e) => JSON.stringify(e)).sort());
  assert.deepEqual(t.idb.stores.meta.get("art:1111aaaa2222bbbb"), REAL_ART);
  assert.equal(t.idb.stores.meta.has(`art:${FIRST}`), false);
  assert.equal(t.idb.stores.meta.has(fns.SEED_BACKUP_KEY), false);
  assert.deepEqual(t.idb.stores.meta.get("google-profile"), { name: "keep" });
  assert.equal(t.storage.getItem(fns.DEV_SEED_KEY), null);
});

test("restoreSeed: 보관본이 없으면 none이고 남은 표시를 지운다", async () => {
  const t = env({ storage: fakeStorage({ [fns.DEV_SEED_KEY]: "1" }) });
  assert.equal(await fns.restoreSeed(t.env), "none");
  assert.equal(t.storage.getItem(fns.DEV_SEED_KEY), null);
  assert.equal(t.saves.length, 0);
});

test("restoreSeed: 읽기 기록을 저장하지 못하면 표시와 보관본을 남긴다(다시 누르면 돌려놓는다)", async () => {
  const t = env();
  await fns.plantSeed(t.env);
  t.env.store.saveReading = () => "full";
  await assert.rejects(fns.restoreSeed(t.env));
  assert.ok(t.storage.getItem(fns.DEV_SEED_KEY) !== null);
  assert.ok(t.idb.stores.meta.has(fns.SEED_BACKUP_KEY));
});

test("plantSeed: 표시 없이 남은 보관본은 낡았으므로 지금의 기록으로 바꾼다", async () => {
  const t = env();
  t.idb.stores.meta.set(fns.SEED_BACKUP_KEY, { reading: { counts: {} }, log: [], art: [], at: 1 });
  assert.equal(await fns.plantSeed(t.env), null);
  assert.deepEqual(plain(t.idb.stores.meta.get(fns.SEED_BACKUP_KEY).reading), plain(REAL_READING));
});

test("plantSeed: 받는 동안 다른 탭에서 연결하면 심지 않고 표시와 보관본을 거둔다", async () => {
  let on = false;
  const t = env();
  t.env.connected = () => on;
  t.env.loadArtList = async () => { on = true; return { first: FIRST }; };
  assert.equal(await fns.plantSeed(t.env), fns.SEED_TEXT.synced);
  assert.equal(t.saves.length, 0);
  assert.equal(t.storage.getItem(fns.DEV_SEED_KEY), null);
  assert.equal(t.idb.stores.meta.has(fns.SEED_BACKUP_KEY), false);
  assert.equal(t.idb.stores["reading-log"].size, REAL_LOG.length);
});

test("restoreSeed: 표시 없이 남은 보관본은 지금의 기록을 덮지 않고 지우기만 한다", async () => {
  const t = env();
  t.idb.stores.meta.set(fns.SEED_BACKUP_KEY, { reading: { counts: {} }, log: [], art: [], at: 1 });
  assert.equal(await fns.restoreSeed(t.env), "none");
  assert.equal(t.saves.length, 0);
  assert.equal(t.idb.stores.meta.has(fns.SEED_BACKUP_KEY), false);
  assert.equal(t.idb.stores["reading-log"].size, REAL_LOG.length);
});

test("plantSeed: 표시만 있고 보관본이 없으면 지금의(이미 심은) 기록을 보관하지 않는다", async () => {
  const t = env({ storage: fakeStorage({ [fns.DEV_SEED_KEY]: "1" }) });
  assert.equal(await fns.plantSeed(t.env), null);
  assert.equal(t.idb.stores.meta.has(fns.SEED_BACKUP_KEY), false);
  assert.equal(await fns.restoreSeed(t.env), "none");
});

// ── 누른 칸의 읽은 날(설계 reading-grid §13): 심은 기록은 모든 칸에 날이 있다 ──

test("seedReading: 통계 화면의 1회차 판단으로도 모든 칸에 처음 읽은 날이 있고, 그 날은 그 장의 건의 시각이다", () => {
  const grid = vm.createContext({ Object, Array, Number, String, Math, Map, Set, Date, JSON, Infinity, Uint8Array, Uint16Array, Uint32Array, Int32Array, Uint8ClampedArray });
  vm.runInContext(
    `${extractBlock("GRID_CALC", read("js/app/reading-grid.js"))}
     ${extractBlock("ROUNDS_CALC", read("js/app/reading-rounds.js"))}
     this.g = { gridLayout, cellFirstReads, roundLogEntries, roundDone };`,
    grid,
  );
  const { gridLayout, cellFirstReads, roundLogEntries, roundDone } = grid.g;
  // 장마다 절 항목 수가 다르고, 전례 구분의 책은 격자에 없다
  const units = { gen: [3, 2, 4], jhn: [1, 5] };
  const layout = gridLayout({ format: 1, units }, BOOKS, 4);
  assert.ok(layout, "격자");
  const r = fns.seedReading({ books: BOOKS, deviceId: "dev1", first: FIRST, now: NOW });
  const done = roundDone(r, 1);
  // stats.js `prepareReadDates`와 같은 차례: 끝낸 1회차의 건, 회차를 가리지 않은 모든 건, 읽은 횟수(장 횟수 1이 모든 단위에 든다)
  const entries = roundLogEntries({ round: 1, done, prevDone: null, logs: r.log });
  const allEntries = roundLogEntries({ round: 1, done: null, prevDone: null, logs: r.log });
  const countsOf = (bookId, chapter, n) => Array.from({ length: n }, () => r.counts.dev1[bookId][chapter - 1]);
  const dates = cellFirstReads({ layout, round: 1, entries, allEntries, countsOf });
  assert.equal(dates.length, 15);
  const expected = [];
  for (const [i, [bookId, chapter]] of [["gen", 1], ["gen", 2], ["gen", 3], ["jhn", 1], ["jhn", 2]].entries()) {
    for (let u = 0; u < units[bookId][chapter - 1]; u++) expected.push(r.log[i][0]);
  }
  assert.deepEqual([...dates], expected);
  assert.ok([...dates].every((t) => t > 0));
});
