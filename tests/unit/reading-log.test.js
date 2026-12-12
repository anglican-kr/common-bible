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

test("add logs the legacy fallback when the old slot does not take the entry", async () => {
  const { readingLog, store, logEntries } = loadReadingLog({ idb: "failing" });
  store.appendLegacyLog = () => "full";
  assert.equal(await readingLog.add([10, "gen", 1, 30]), false);
  assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "readingLogLegacyFallback" && e.outcome === "full"));
});

test("add does not log the legacy fallback when the old slot takes the entry", async () => {
  const { readingLog, logEntries } = loadReadingLog({ idb: "failing" });
  await readingLog.add([10, "gen", 1, 30]);
  assert.ok(!logEntries.some((e) => e.event === "readingLogLegacyFallback"));
});

// ── syncFile: reading-log.json on Drive ──────────────────────────────────────

const FILE = "reading-log.json";
const CACHE_KEY = "bible-drive-cache-log-file-id";

/**
 * A Drive appDataFolder of named files. `calls` records every request; `failNext(op, status)` makes the next request
 * of that kind answer with that status.
 */
function makeFakeDrive() {
  /** @type {Map<string, { name: string, doc: unknown }>} */
  const files = new Map();
  /** @type {{ op: string, name?: string, fileId?: string, body?: unknown }[]} */
  const calls = [];
  /** @type {Record<string, number>} */
  const failures = {};
  let nextId = 1;
  /** @param {string} op */
  const takeFailure = (op) => {
    const status = failures[op];
    delete failures[op];
    return status;
  };
  return {
    files,
    calls,
    /** @param {"find" | "download" | "upload"} op @param {number} status */
    failNext(op, status) { failures[op] = status; },
    /** @param {string} name @param {unknown} doc */
    put(name, doc) {
      const id = `id-${nextId++}`;
      files.set(id, { name, doc });
      return id;
    },
    /** @param {string} name */
    docNamed(name) { return [...files.values()].find((f) => f.name === name)?.doc; },
    uploads() { return calls.filter((c) => c.op === "upload"); },
    /** @param {string} _token @param {string} name */
    async findSyncFileId(_token, name) {
      calls.push({ op: "find", name });
      const failed = takeFailure("find");
      if (failed !== undefined) return { fileId: null, fileIds: [], status: failed };
      const ids = [...files].filter(([, f]) => f.name === name).map(([id]) => id);
      return { fileId: ids[0] ?? null, fileIds: ids, status: 200 };
    },
    /** @param {string} _token @param {string} fileId */
    async downloadSyncFile(_token, fileId) {
      calls.push({ op: "download", fileId });
      const failed = takeFailure("download");
      if (failed !== undefined) return { doc: null, etag: null, status: failed };
      const file = files.get(fileId);
      if (!file) return { doc: null, etag: null, status: 404 };
      return { doc: plain(file.doc), etag: null, status: 200 };
    },
    /** @param {string} _token @param {unknown} body @param {{ fileId?: string, name?: string }} opts */
    async uploadSyncFile(_token, body, { fileId, name } = {}) {
      calls.push({ op: "upload", fileId, name, body: plain(body) });
      const failed = takeFailure("upload");
      if (failed !== undefined) return { ok: false, status: failed, etag: null };
      if (fileId) {
        const file = files.get(fileId);
        if (!file) return { ok: false, status: 404, etag: null };
        file.doc = plain(body);
        return { ok: true, status: 200, etag: null };
      }
      const id = this.put(name ?? "", plain(body));
      return { ok: true, status: 200, etag: null, fileId: id };
    },
  };
}

const A = [10, "gen", 1, 30];
const B = [20, "exo", 2, 40];
const C = [30, "lev", 3, 50];
const T0 = 1_800_000_000_000;
const LOG_RESYNC_MS = 600_000;

test("LOG_FILE_NAME and LOG_FILE_CACHE_KEY", () => {
  const { readingLog } = loadReadingLog();
  assert.equal(readingLog.LOG_FILE_NAME, FILE);
  assert.equal(readingLog.LOG_FILE_CACHE_KEY, CACHE_KEY);
});

test("creates the file with every entry when there is none", async () => {
  const drive = makeFakeDrive();
  const { readingLog, localStorage } = loadReadingLog({ transport: drive });
  await readingLog.putMany([B, A]);
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B] });
  const [createdId] = [...drive.files.keys()];
  assert.equal(localStorage.getItem(CACHE_KEY), createdId);
  assert.deepEqual(plain(result), { status: 200, createdId, uploaded: true });
});

test("takes the file's new entries and uploads the union", async () => {
  const drive = makeFakeDrive();
  drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const { readingLog } = loadReadingLog({ transport: drive });
  await readingLog.add(/** @type {any} */ (A));
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(await readingLog.all()), [A, B]);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B] });
  assert.equal(result.uploaded, true);
  assert.equal(result.status, 200);
  assert.equal(result.createdId, undefined);
});

test("a second sync with nothing new uploads nothing", async () => {
  const drive = makeFakeDrive();
  drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const clock = { now: T0 };
  const { readingLog } = loadReadingLog({ transport: drive, clock });
  await readingLog.add(/** @type {any} */ (A));
  await readingLog.syncFile("tok");
  const before = drive.uploads().length;
  clock.now += LOG_RESYNC_MS;   // past the hold-back, so the round reads the file again
  const result = await readingLog.syncFile("tok");
  assert.equal(drive.uploads().length, before);
  assert.deepEqual(plain(result), { status: 200, uploaded: false });
  // The id found the first time is cached: the second sync does not look again.
  assert.equal(drive.calls.filter((c) => c.op === "find").length, 1);
});

test("does not overwrite a file of another schema", async () => {
  const drive = makeFakeDrive();
  drive.put(FILE, { schemaVersion: 2, entries: [B] });
  const { readingLog } = loadReadingLog({ transport: drive });
  await readingLog.add(/** @type {any} */ (A));
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(await readingLog.all()), [A, B]);
  assert.equal(drive.uploads().length, 0);
  assert.equal(result.uploaded, false);
});

for (const doc of [{ entries: "x" }, null]) {
  test(`a file that is not a log document is left alone (${JSON.stringify(doc)})`, async () => {
    const drive = makeFakeDrive();
    drive.put(FILE, doc);
    const { readingLog } = loadReadingLog({ transport: drive });
    await readingLog.add(/** @type {any} */ (A));
    const result = await readingLog.syncFile("tok");
    assert.equal(drive.uploads().length, 0);
    assert.equal(result.uploaded, false);
    assert.deepEqual(plain(await readingLog.all()), [A]);
  });
}

test("a 404 clears the cached id", async () => {
  const drive = makeFakeDrive();
  const { readingLog, localStorage } = loadReadingLog({ transport: drive, initialStorage: { [CACHE_KEY]: "gone" } });
  const result = await readingLog.syncFile("tok");
  assert.equal(localStorage.getItem(CACHE_KEY), null);
  assert.equal(result.status, 404);
  assert.equal(result.uploaded, false);
  assert.equal(drive.uploads().length, 0);
});

test("a failed download ends the sync and keeps the cached id", async () => {
  const drive = makeFakeDrive();
  const id = drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const { readingLog, localStorage } = loadReadingLog({ transport: drive, initialStorage: { [CACHE_KEY]: id } });
  await readingLog.add(/** @type {any} */ (A));
  drive.failNext("download", 0);
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(result), { status: 0, uploaded: false });
  assert.equal(localStorage.getItem(CACHE_KEY), id);
  assert.equal(drive.uploads().length, 0);
});

test("a failed lookup creates nothing", async () => {
  const drive = makeFakeDrive();
  const { readingLog } = loadReadingLog({ transport: drive });
  await readingLog.add(/** @type {any} */ (A));
  drive.failNext("find", 500);
  const result = await readingLog.syncFile("tok");
  assert.equal(drive.uploads().length, 0);
  assert.deepEqual(plain(result), { status: 500, uploaded: false });
});

test("a failed create is returned and caches nothing", async () => {
  const drive = makeFakeDrive();
  const { readingLog, localStorage } = loadReadingLog({ transport: drive });
  await readingLog.add(/** @type {any} */ (A));
  drive.failNext("upload", 503);
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(result), { status: 503, uploaded: false });
  assert.equal(localStorage.getItem(CACHE_KEY), null);
});

test("entries in the legacy field reach the file", async () => {
  const drive = makeFakeDrive();
  const { readingLog } = loadReadingLog({ transport: drive, initialStorage: legacyStorage([A]) });
  await readingLog.syncFile("tok");
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A] });
});

test("syncFile does not reject when the DB cannot be read", async () => {
  const drive = makeFakeDrive();
  const { readingLog, logEntries } = loadReadingLog({ transport: drive, idb: "failing" });
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(result), { status: 0, uploaded: false });
  assert.equal(drive.uploads().length, 0);
  assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "readingLogSyncFile"));
});

test("syncFile does not reject when the transport throws", async () => {
  const { readingLog } = loadReadingLog();
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(result), { status: 0, uploaded: false });
});

test("clearFileCache removes the cached id", () => {
  const { readingLog, localStorage } = loadReadingLog({ initialStorage: { [CACHE_KEY]: "x" } });
  readingLog.clearFileCache();
  assert.equal(localStorage.getItem(CACHE_KEY), null);
});

test("a 404 on the upload clears the cached id", async () => {
  const drive = makeFakeDrive();
  const id = drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const { readingLog, localStorage } = loadReadingLog({ transport: drive, initialStorage: { [CACHE_KEY]: id } });
  await readingLog.add(/** @type {any} */ (A));
  drive.failNext("upload", 404);
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(result), { status: 404, uploaded: false });
  assert.equal(localStorage.getItem(CACHE_KEY), null);
});

// ── syncFile: holding back a round with nothing new ──────────────────────────
// A sync cycle runs 300 ms after every local change, and Drive sends no ETag, so a round that downloads every time
// doubles the requests. A round whose every local entry is already in the file, within 10 minutes of the last round
// that succeeded, sends nothing.

/** A machine-free setup: the file holds A, the DB holds A, one round has run. */
async function afterOneRound() {
  const drive = makeFakeDrive();
  drive.put(FILE, { schemaVersion: 1, entries: [A] });
  const clock = { now: T0 };
  const loaded = loadReadingLog({ transport: drive, clock });
  await loaded.readingLog.add(/** @type {any} */ (A));
  const first = await loaded.readingLog.syncFile("tok");
  assert.equal(first.skipped, undefined, "the first round after load runs");
  assert.ok(drive.calls.length > 0);
  return { ...loaded, drive, clock, sent: drive.calls.length };
}

test("a second round with nothing new within 10 minutes makes no request", async () => {
  const { readingLog, drive, clock, sent } = await afterOneRound();
  clock.now += LOG_RESYNC_MS - 1;
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(result), { status: 200, uploaded: false, skipped: true });
  assert.equal(drive.calls.length, sent, "no request");
});

test("a new local entry makes the round run", async () => {
  const { readingLog, drive, clock, sent } = await afterOneRound();
  clock.now += 1000;
  await readingLog.add(/** @type {any} */ (C));
  const result = await readingLog.syncFile("tok");
  assert.equal(result.skipped, undefined);
  assert.equal(result.uploaded, true);
  assert.ok(drive.calls.length > sent);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, C] });
  // What it uploaded is now known to be in the file: the next round holds back again.
  assert.equal((await readingLog.syncFile("tok")).skipped, true);
});

test("after 10 minutes the round runs", async () => {
  const { readingLog, drive, clock, sent } = await afterOneRound();
  clock.now += LOG_RESYNC_MS;
  const result = await readingLog.syncFile("tok");
  assert.equal(result.skipped, undefined);
  assert.ok(drive.calls.some((c, i) => i >= sent && c.op === "download"), "it reads the file again");
});

test("after clearFileCache the round runs", async () => {
  const { readingLog, drive, clock, sent } = await afterOneRound();
  clock.now += 1000;
  readingLog.clearFileCache();
  const result = await readingLog.syncFile("tok");
  assert.equal(result.skipped, undefined);
  assert.ok(drive.calls.length > sent);
});

test("a failed round does not hold back the next", async () => {
  const drive = makeFakeDrive();
  const id = drive.put(FILE, { schemaVersion: 1, entries: [A] });
  const clock = { now: T0 };
  const { readingLog } = loadReadingLog({ transport: drive, clock, initialStorage: { [CACHE_KEY]: id } });
  await readingLog.add(/** @type {any} */ (A));
  drive.failNext("download", 503);
  assert.equal((await readingLog.syncFile("tok")).status, 503);
  const sent = drive.calls.length;
  const result = await readingLog.syncFile("tok");
  assert.equal(result.skipped, undefined);
  assert.ok(drive.calls.length > sent);
});
