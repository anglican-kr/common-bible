// ── Unit tests for js/sync/reading-log.js ────────────────────────────────────
// The read log in the user-data DB "bible-user-data" (5단계 계획 작업 2, 해석 2, 3, 6, 7, 10, 11). The harness loads
// js/idb.js, the real store-v2.js and reading-log.js in one vm context on a fake IndexedDB (loadReadingLog); passing
// an earlier load's `fakeDb` is another tab on the same DB, `fakeDb: null` a page with no indexedDB.

import { test } from "node:test";
import assert from "node:assert/strict";

import { loadReadingLog, loadStoreV2 } from "./harness.js";

const DB = "bible-user-data";
const LOG = "reading-log";
const META = "meta";
const DOC_KEY = "bible-bookmarks-v2";

// Values from the vm context have that context's Array prototype; compare them as plain JSON.
/** @param {unknown} x */
const plain = (x) => JSON.parse(JSON.stringify(x));

/** localStorage of a device whose old field holds this reading record. @param {Record<string, unknown>} reading */
function storageWith(reading) {
  const { store, localStorage } = loadStoreV2();
  store.saveReading(reading);
  return { ...localStorage._raw };
}

/** The keys of the reading-log store, in text order. @param {any} fakeDb */
const keysOf = (fakeDb) => [...(fakeDb._peek(DB, LOG)?.keys() ?? [])].sort();

test("USER_DATA_DB is bible-user-data version 1 and makes reading-log, meta and uploaded", async () => {
  const { readingLog, fakeDb, idb } = loadReadingLog();
  assert.equal(readingLog.USER_DATA_DB.name, DB);
  assert.equal(readingLog.USER_DATA_DB.version, 1);
  await idb.withDB(readingLog.USER_DATA_DB, async () => {});
  for (const store of [LOG, META, "uploaded"]) assert.ok(fakeDb._peek(DB, store), `${store} 저장소가 없다`);
  // Opening again (version 1 on version 1) keeps what is stored.
  await readingLog.putMany([[10, "gen", 1, 0]]);
  await idb.withDB(readingLog.USER_DATA_DB, async () => {});
  assert.deepEqual(keysOf(fakeDb), ['[10,"gen",1,0]']);
});

test("putMany keeps each well-formed entry once under its JSON text and skips the rest", async () => {
  const { readingLog, fakeDb } = loadReadingLog();
  await readingLog.putMany([[10, "gen", 1, 0], "x", [10, "", 1, 0], [20, "exo", 2, 1, "v"], [10, "gen", 1, 0], null]);
  await readingLog.putMany([[10, "gen", 1, 0]]);
  assert.deepEqual(keysOf(fakeDb), ['[10,"gen",1,0]', '[20,"exo",2,1,"v"]']);
  assert.deepEqual(plain(fakeDb._peek(DB, LOG).get('[20,"exo",2,1,"v"]')), [20, "exo", 2, 1, "v"]);
});

test("putMany rejects when the DB cannot be opened or the commit fails", async () => {
  const { readingLog, fakeDb } = loadReadingLog();
  fakeDb._failOpens(DB);
  await assert.rejects(readingLog.putMany([[10, "gen", 1, 0]]), { name: "UnknownError" });
  fakeDb._allowOpens(DB);
  await readingLog.putMany([[5, "gen", 1, 0]]);
  fakeDb._failNextCommit();
  await assert.rejects(readingLog.putMany([[10, "gen", 1, 0]]), { name: "QuotaExceededError" });
  assert.deepEqual(keysOf(fakeDb), ['[5,"gen",1,0]'], "거절된 트랜잭션의 건은 남지 않는다");
});

test("moveEntry puts the entry, then takes it out of the old field; the count saved with it stays", async () => {
  const a = [10, "gen", 1, 0], b = [11, "gen", 2, 0];
  const counts = { gen: { 1: 1, 2: 1 } };
  const { readingLog, store, fakeDb, logEntries } = loadReadingLog({ initialStorage: storageWith({ counts, log: [a, b] }) });
  assert.equal(await readingLog.moveEntry([...b]), true);
  assert.deepEqual(keysOf(fakeDb), ['[11,"gen",2,0]']);
  assert.deepEqual(plain(store.loadReading()), { counts, log: [a] });
  assert.equal(await readingLog.moveEntry([...a]), true);
  assert.deepEqual(plain(store.loadReading()), { counts }, "마지막 건이 빠지면 필드를 지운다");
  // Already out of the old field (another tab moved it): the DB has it, nothing else to do.
  assert.equal(await readingLog.moveEntry([...a]), true);
  assert.deepEqual(logEntries, []);
});

test("moveEntry leaves the entry in the old field when the DB fails, logs LOG_DB_FAIL once, and never rejects", async () => {
  const a = [10, "gen", 1, 0], b = [11, "gen", 2, 0], c = [12, "gen", 3, 0];
  const { readingLog, store, fakeDb, logEntries, localStorage } = loadReadingLog({ initialStorage: storageWith({ log: [a, b, c] }) });
  fakeDb._failOpens(DB);
  const before = localStorage.getItem(DOC_KEY);
  assert.equal(await readingLog.moveEntry([...a]), false);
  assert.equal(await readingLog.moveEntry([...b]), false);
  assert.equal(localStorage.getItem(DOC_KEY), before, "옛 필드를 건드리지 않는다");
  assert.deepEqual(plain(logEntries), [{ kind: "ERROR", event: "LOG_DB_FAIL", at: "move", reason: "UnknownError" }],
    "성공할 때까지 한 번, 건의 내용 없이");

  // A commit refused (a full disk) is a failure too; still logged once.
  fakeDb._allowOpens(DB);
  fakeDb._failNextCommit();
  assert.equal(await readingLog.moveEntry([...a]), false);
  assert.equal(logEntries.length, 1);
  assert.deepEqual(plain(store.loadReading().log), [a, b, c]);
  assert.deepEqual(keysOf(fakeDb), []);

  // It goes through: the next failure is logged again.
  assert.equal(await readingLog.moveEntry([...a]), true);
  fakeDb._failNextCommit();
  assert.equal(await readingLog.moveEntry([...b]), false);
  assert.deepEqual(plain(logEntries.slice(1)), [{ kind: "ERROR", event: "LOG_DB_FAIL", at: "move", reason: "QuotaExceededError" }]);
  assert.deepEqual(plain(store.loadReading().log), [b, c]);
});

test("snapshot makes the DB id once; two tabs reading at once get one id", async () => {
  const tab1 = loadReadingLog();
  const tab2 = loadReadingLog({ fakeDb: tab1.fakeDb });
  const [s1, s2] = await Promise.all([tab1.readingLog.snapshot([]), tab2.readingLog.snapshot([])]);
  assert.equal(typeof s1.id, "string");
  assert.ok(s1.id.length >= 16, "임의의 값");
  assert.equal(s2.id, s1.id);
  assert.deepEqual([...tab1.fakeDb._peek(DB, META).keys()], ["db"]);
  assert.equal((await tab1.readingLog.snapshot(undefined)).id, s1.id, "덮어쓰지 않는다");
  assert.notEqual((await loadReadingLog().readingLog.snapshot([])).id, s1.id, "DB마다 다르다");
});

test("snapshot puts the old field's entries the DB lacks and gives every entry in merge order; an entry already there is not put again", async () => {
  const { readingLog, fakeDb } = loadReadingLog();
  await readingLog.putMany([[20, "exo", 1, 0], [10, "gen", 2, 0]]);
  // The fake keeps values by reference: a put of the same key again would replace this object.
  const held = fakeDb._peek(DB, LOG).get('[10,"gen",2,0]');
  const legacy = [[10, "gen", 2, 0], [5, "gen", 1, 0], "x", [5, "", 1, 0], [20, "exo", 1, 0, "a"]];
  const snap = await readingLog.snapshot(legacy);
  assert.deepEqual(plain(snap.entries), [[5, "gen", 1, 0], [10, "gen", 2, 0], [20, "exo", 1, 0, "a"], [20, "exo", 1, 0]]);
  assert.equal(fakeDb._peek(DB, LOG).get('[10,"gen",2,0]'), held, "DB에 있는 건은 다시 넣지 않는다");
  assert.deepEqual(keysOf(fakeDb), ['[10,"gen",2,0]', '[20,"exo",1,0,"a"]', '[20,"exo",1,0]', '[5,"gen",1,0]']);
  assert.deepEqual(plain(legacy[0]), [10, "gen", 2, 0], "넘긴 배열을 바꾸지 않는다");
});

test("snapshot of a DB emptied since gives a new id", async () => {
  const { readingLog, fakeDb } = loadReadingLog();
  const first = await readingLog.snapshot([[10, "gen", 1, 0]]);
  fakeDb._reset();
  const second = await readingLog.snapshot([]);
  assert.notEqual(second.id, first.id);
  assert.deepEqual(plain(second.entries), []);
});

test("snapshot rejects when the DB cannot be opened, and with VersionError for a DB a later build raised", async () => {
  const { readingLog, fakeDb } = loadReadingLog();
  fakeDb._failOpens(DB);
  await assert.rejects(readingLog.snapshot([[10, "gen", 1, 0]]), { name: "UnknownError" });
  fakeDb._allowOpens(DB);
  const later = fakeDb.indexedDB.open(DB, 2);
  await new Promise((resolve) => { later.onsuccess = resolve; });
  await assert.rejects(readingLog.snapshot([[10, "gen", 1, 0]]), { name: "VersionError" });
  await assert.rejects(readingLog.all(), { name: "VersionError" });
});

test("all gives the entries in merge order and leaves out values that are no entry", async () => {
  const { readingLog, fakeDb, idb } = loadReadingLog();
  await readingLog.putMany([[20, "exo", 1, 0], [10, "gen", 2, 1], [10, "gen", 2, 0]]);
  // A record that is no entry (another build's, or tampered with) is left out, not thrown on.
  await idb.withStore(readingLog.USER_DATA_DB, LOG, "readwrite", async (/** @type {any} */ s) => { s.put({ t: 1 }, "odd"); });
  assert.equal(fakeDb._peek(DB, LOG).size, 4);
  assert.deepEqual(plain(await readingLog.all()), [[10, "gen", 2, 0], [10, "gen", 2, 1], [20, "exo", 1, 0]]);
  assert.deepEqual(plain(await loadReadingLog().readingLog.all()), [], "빈 DB");
});

test("hasIndexedDB is false on a page with no indexedDB, and moveEntry there neither logs nor touches the old field", async () => {
  assert.equal(loadReadingLog().readingLog.hasIndexedDB(), true);
  const a = [10, "gen", 1, 0];
  const { readingLog, logEntries, localStorage } = loadReadingLog({ fakeDb: null, initialStorage: storageWith({ log: [a] }) });
  assert.equal(readingLog.hasIndexedDB(), false);
  const before = localStorage.getItem(DOC_KEY);
  assert.equal(await readingLog.moveEntry([...a]), false);
  assert.equal(localStorage.getItem(DOC_KEY), before);
  assert.deepEqual(logEntries, []);
});

test("_snapshotIn runs snapshot on another DB of the same schema and leaves bible-user-data untouched", async () => {
  const { readingLog, fakeDb } = loadReadingLog();
  await readingLog.putMany([[10, "gen", 1, 0]]);
  const spec = { ...readingLog.USER_DATA_DB, name: "bible-check-idb" };
  const snap = await readingLog._snapshotIn(spec, [[5, "exo", 2, 0]]);
  assert.deepEqual(plain(snap.entries), [[5, "exo", 2, 0]]);
  assert.deepEqual([...fakeDb._peek("bible-check-idb", META).keys()], ["db"]);
  assert.equal((await readingLog._snapshotIn(spec, [])).id, snap.id, "식별자가 저장된다");
  assert.deepEqual(keysOf(fakeDb), ['[10,"gen",1,0]'], "사용자 자료 DB의 건은 그대로다");
  assert.equal(fakeDb._peek(DB, META).size, 0, "사용자 자료 DB에 식별자를 만들지 않는다");
  for (const store of [LOG, META, "uploaded"]) assert.ok(fakeDb._peek("bible-check-idb", store), `${store} 저장소가 없다`);
});
