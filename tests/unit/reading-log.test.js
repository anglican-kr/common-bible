// ── js/sync/reading-log.js unit tests ───────────────────────────────────────
// Run with: node --test tests/unit/reading-log.test.js
//
// The read log in the user-data DB (ADR-078 §4, docs/design/verse-reading-progress.md §7). Each test loads the module
// with the real store-v2.js and js/idb.js on a fresh fake IndexedDB (loadReadingLog in harness.js).

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadReadingLog, loadStoreV2 } from "./harness.js";

const DB = "bible-user-data";
const STORE = "reading-log";

// Values from the vm context have that context's Array prototype; compare them as plain JSON.
/** @param {unknown} x */
const plain = (x) => JSON.parse(JSON.stringify(x));

/** localStorage of a device whose old slot reading.log holds these entries. @param {unknown[]} log */
function legacyStorage(log) {
  const { store, localStorage } = loadStoreV2();
  store.saveReading({ log });
  return { ...localStorage._raw };
}

/** Lets the import the module starts when it loads finish (fake IndexedDB commits on a timer). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("add stores the entry under its JSON text", async () => {
  const { readingLog, fakeDb } = loadReadingLog();
  assert.equal(await readingLog.add([10, "gen", 1, 30]), true);
  const records = fakeDb._peek(DB, STORE);
  assert.deepEqual([...records.keys()], ['[10,"gen",1,30]']);
  assert.deepEqual(plain(records.get('[10,"gen",1,30]')), [10, "gen", 1, 30]);
});

test("the same entry added twice is kept once", async () => {
  const { readingLog } = loadReadingLog();
  await readingLog.add([10, "gen", 1, 30]);
  await readingLog.add([10, "gen", 1, 30]);
  assert.equal((await readingLog.all()).length, 1);
});

for (const idb of /** @type {const} */ (["failing", "missing"])) {
  test(`add falls back to the legacy field when the DB fails (${idb})`, async () => {
    const { readingLog, store } = loadReadingLog({ idb });
    assert.equal(await readingLog.add([10, "gen", 1, 30]), false);
    assert.deepEqual(plain(store.loadReading().log), [[10, "gen", 1, 30]]);
  });
}

test("add ignores a malformed entry", async () => {
  const { readingLog, store, fakeDb } = loadReadingLog();
  assert.equal(await readingLog.add(/** @type {any} */ ([10, "", 1, 30])), false);
  await settle();
  assert.equal(fakeDb._peek(DB, STORE)?.size ?? 0, 0);
  assert.equal(store.loadReading().log, undefined);
});

test("all returns entries in merge order", async () => {
  const { readingLog } = loadReadingLog();
  await readingLog.add([20, "b", 1, 1]);
  await readingLog.add([10, "a", 1, 1]);
  await readingLog.add([10, "a", 1, 0]);
  assert.deepEqual(plain(await readingLog.all()), [[10, "a", 1, 0], [10, "a", 1, 1], [20, "b", 1, 1]]);
});

test("putMany stores only well-formed entries, in one go", async () => {
  const { readingLog } = loadReadingLog();
  await readingLog.putMany([[10, "a", 1, 0], "x", [10, "", 1, 0], [20, "b", 1, 1, 1]]);
  assert.deepEqual(plain(await readingLog.all()), [[10, "a", 1, 0], [20, "b", 1, 1, 1]]);
});

test("putMany rejects when the DB fails", async () => {
  const { readingLog } = loadReadingLog({ idb: "failing" });
  await assert.rejects(readingLog.putMany([[10, "a", 1, 0]]), { name: "QuotaExceededError" });
});

test("importLegacy copies the legacy field and leaves it as it was", async () => {
  const log = [[10, "gen", 1, 30], [20, "exo", 2, 40, 1]];
  const { readingLog, store } = loadReadingLog({ initialStorage: legacyStorage(log) });
  await readingLog.importLegacy();
  assert.deepEqual(plain(await readingLog.all()), log);
  assert.deepEqual(plain(store.loadReading().log), log);
  await readingLog.importLegacy();
  assert.equal((await readingLog.all()).length, 2);
  assert.deepEqual(plain(store.loadReading().log), log);
});

test("importLegacy does not reject when the DB fails", async () => {
  const { readingLog, logEntries } = loadReadingLog({ idb: "failing", initialStorage: legacyStorage([[10, "gen", 1, 30]]) });
  await readingLog.importLegacy();
  assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "readingLogImport"));
});

test("the module imports the legacy field when it loads", async () => {
  const { readingLog } = loadReadingLog({ initialStorage: legacyStorage([[10, "gen", 1, 30]]) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(plain(await readingLog.all()), [[10, "gen", 1, 30]]);
});

test("USER_DATA_DB is the user-data DB, version 1", async () => {
  const { readingLog } = loadReadingLog();
  assert.equal(readingLog.USER_DATA_DB.name, DB);
  assert.equal(readingLog.USER_DATA_DB.version, 1);
});
