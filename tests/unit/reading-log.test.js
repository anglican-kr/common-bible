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

/** Counts the readwrite transactions on the user-data DB (each put of entries is one). @param {any} idb */
function countWrites(idb) {
  const counter = { writes: 0 };
  const withStore = idb.withStore;
  idb.withStore = (spec, name, mode, fn) => {
    if (mode === "readwrite") counter.writes++;
    return withStore(spec, name, mode, fn);
  };
  return counter;
}

test("importLegacy skips the put when the old slot is unchanged since the last import", async () => {
  const { readingLog, store, idb } = loadReadingLog({ initialStorage: legacyStorage([[10, "gen", 1, 30]]) });
  await settle();   // the import at load
  const counter = countWrites(idb);
  await readingLog.importLegacy();
  assert.equal(counter.writes, 0, "같은 옛 칸은 다시 넣지 않는다");

  // A 2.3.x device's entry arrives in the old slot (the sync merge), or a fallback write: imported.
  assert.equal(store.appendLegacyLog([20, "exo", 2, 40]), "saved");
  await readingLog.importLegacy();
  assert.equal(counter.writes, 1);
  assert.deepEqual(plain(await readingLog.all()), [[10, "gen", 1, 30], [20, "exo", 2, 40]]);
  await readingLog.importLegacy();
  assert.equal(counter.writes, 1);
});

test("importLegacy tries the same old slot again after a failed import", async () => {
  const { readingLog, idb } = loadReadingLog({ initialStorage: legacyStorage([[10, "gen", 1, 30]]) });
  const withStore = idb.withStore;
  let fail = true;
  idb.withStore = (...args) => (fail && args[2] === "readwrite"
    ? Promise.reject(new DOMException("full", "QuotaExceededError")) : withStore(...args));
  await settle();   // the import at load fails
  fail = false;
  await readingLog.importLegacy();
  assert.deepEqual(plain(await readingLog.all()), [[10, "gen", 1, 30]]);
});

test("add schedules a sync when the entry went into the old slot", async () => {
  let scheduled = 0;
  const driveSync = { scheduleUpload: () => { scheduled++; } };
  const { readingLog } = loadReadingLog({ idb: "failing", driveSync });
  assert.equal(await readingLog.add([10, "gen", 1, 30]), false);
  assert.equal(scheduled, 1, "옛 칸에 넣은 기록이 다음 동기화를 기다리지 않는다");
});

test("add schedules no sync when the old slot refused the entry, nor when the DB took it", async () => {
  let scheduled = 0;
  const driveSync = { scheduleUpload: () => { scheduled++; } };
  const failing = loadReadingLog({ idb: "failing", driveSync });
  failing.store.appendLegacyLog = () => "full";
  await failing.readingLog.add([10, "gen", 1, 30]);
  const ok = loadReadingLog({ driveSync });
  assert.equal(await ok.readingLog.add([10, "gen", 1, 30]), true);
  assert.equal(scheduled, 0);
});

test("cachedFileId reads the cached id of reading-log.json", () => {
  assert.equal(loadReadingLog().readingLog.cachedFileId(), null);
  const { readingLog } = loadReadingLog({ initialStorage: { "bible-drive-cache-log-file-id": "log-1" } });
  assert.equal(readingLog.cachedFileId(), "log-1");
  readingLog.clearFileCache();
  assert.equal(readingLog.cachedFileId(), null);
});

// ── syncFile: reading-log.json on Drive ──────────────────────────────────────

const FILE = "reading-log.json";
const CACHE_KEY = "bible-drive-cache-log-file-id";

/**
 * A Drive appDataFolder of named files. `calls` records every request; `failNext(op, status)` makes the next request
 * of that kind answer with that status. Each file gets a createdTime on the fake server's clock, one second after the
 * last, unless `put` is given one (null leaves it out of the listing). The listing is in the map's order.
 * `afterUpload(fn)` queues a step that runs right after the next upload that succeeds, before it answers: another device
 * writing the file between this device's upload and the download that checks it. One step per upload, in order.
 */
function makeFakeDrive() {
  /** @type {Map<string, { name: string, doc: unknown, createdTime?: string | null }>} */
  const files = new Map();
  /** @type {{ op: string, name?: string, fileId?: string, body?: unknown }[]} */
  const calls = [];
  /** @type {Record<string, number>} */
  const failures = {};
  /** @type {((fileId: string) => void)[]} */
  const afterUploads = [];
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
    /** @param {"find" | "download" | "upload" | "delete"} op @param {number} status */
    failNext(op, status) { failures[op] = status; },
    /** @param {(fileId: string) => void} fn */
    afterUpload(fn) { afterUploads.push(fn); },
    /** @param {string} name @param {unknown} doc @param {{ id?: string, createdTime?: string | null }} [opts] */
    put(name, doc, { id = `id-${nextId}`, createdTime = new Date(Date.UTC(2026, 11, 12, 0, 0, nextId)).toISOString() } = {}) {
      nextId++;
      files.set(id, { name, doc, createdTime });
      return id;
    },
    /** @param {string} name */
    docNamed(name) { return [...files.values()].find((f) => f.name === name)?.doc; },
    uploads() { return calls.filter((c) => c.op === "upload"); },
    /** @param {string} _token @param {string} name */
    async findSyncFileId(_token, name) {
      calls.push({ op: "find", name });
      const failed = takeFailure("find");
      if (failed !== undefined) return { fileId: null, fileIds: [], files: [], status: failed };
      const listed = [...files].filter(([, f]) => f.name === name)
        .map(([id, f]) => ({ id, createdTime: f.createdTime ?? null }));
      const ids = listed.map((f) => f.id);
      return { fileId: ids[0] ?? null, fileIds: ids, files: listed, status: 200 };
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
        afterUploads.shift()?.(fileId);
        return { ok: true, status: 200, etag: null };
      }
      const id = this.put(name ?? "", plain(body));
      afterUploads.shift()?.(id);
      return { ok: true, status: 200, etag: null, fileId: id };
    },
    /** @param {string} _token @param {string} fileId */
    async deleteSyncFile(_token, fileId) {
      calls.push({ op: "delete", fileId });
      const failed = takeFailure("delete");
      if (failed !== undefined) return { ok: false, status: failed };
      return files.delete(fileId) ? { ok: true, status: 204 } : { ok: false, status: 404 };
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

// ── syncFile: two reading-log.json files ─────────────────────────────────────
// Two devices' first syncs at the same moment can each create one. The first round after the page loads looks the file
// up even with an id cached; when it lists more than one, their entries go into the one Drive created first (createdTime,
// the server's clock) and the others are deleted.

/** Two files of the log, as two devices' first syncs make them: the first holds A, the second B. */
function twoFiles() {
  const drive = makeFakeDrive();
  const first = drive.put(FILE, { schemaVersion: 1, entries: [A] });
  const second = drive.put(FILE, { schemaVersion: 1, entries: [B] });
  return { drive, first, second };
}

test("two files are merged into the one Drive created first, and the other is deleted", async () => {
  const { drive, first, second } = twoFiles();
  // This device cached the second one (its own first sync made it).
  const { readingLog, localStorage } = loadReadingLog({ transport: drive, initialStorage: { [CACHE_KEY]: second } });
  await readingLog.add(/** @type {any} */ (C));
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(result), { status: 200, uploaded: true });
  assert.deepEqual([...drive.files.keys()], [first]);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B, C] });
  assert.deepEqual(plain(await readingLog.all()), [A, B, C]);
  assert.equal(localStorage.getItem(CACHE_KEY), first);
  // Healed: the next round (a new entry, so not held back) uses the cached id without a lookup.
  const finds = drive.calls.filter((c) => c.op === "find").length;
  await readingLog.add(/** @type {any} */ ([40, "num", 4, 1]));
  await readingLog.syncFile("tok");
  assert.equal(drive.calls.filter((c) => c.op === "find").length, finds);
});

test("the file created first is kept even when its id is the larger one and it is listed second", async () => {
  const drive = makeFakeDrive();
  const later = drive.put(FILE, { schemaVersion: 1, entries: [A] }, { id: "a-later", createdTime: "2026-12-12T00:00:02.000Z" });
  const earlier = drive.put(FILE, { schemaVersion: 1, entries: [B] }, { id: "z-earlier", createdTime: "2026-12-12T00:00:01.500Z" });
  const { readingLog, localStorage } = loadReadingLog({ transport: drive });
  await readingLog.syncFile("tok");
  assert.deepEqual([...drive.files.keys()], [earlier]);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B] });
  assert.equal(localStorage.getItem(CACHE_KEY), earlier);
  assert.ok(!drive.files.has(later));
});

test("canonicalFile: earliest createdTime; the smallest id when times are equal or one is missing", () => {
  const { readingLog } = loadReadingLog();
  const pick = (/** @type {any[]} */ files) => readingLog.canonicalFile(files);
  assert.equal(pick([{ id: "b", createdTime: "2026-12-12T00:00:02Z" }, { id: "c", createdTime: "2026-12-12T00:00:01Z" }]), "c");
  // Another offset for the same moment: compared as times, not as text.
  assert.equal(pick([{ id: "b", createdTime: "2026-12-12T09:00:00+09:00" }, { id: "a", createdTime: "2026-12-12T00:00:01Z" }]), "b");
  assert.equal(pick([{ id: "b", createdTime: "2026-12-12T00:00:01Z" }, { id: "a", createdTime: "2026-12-12T00:00:01.000Z" }]), "a");
  assert.equal(pick([{ id: "b", createdTime: "2026-12-12T00:00:01Z" }, { id: "c", createdTime: null }, { id: "a", createdTime: "2026-12-12T00:00:09Z" }]), "a");
  assert.equal(pick([{ id: "b", createdTime: "not a time" }, { id: "a", createdTime: "2026-12-12T00:00:09Z" }]), "a");
  assert.equal(pick([{ id: "id-10", createdTime: null }, { id: "id-9", createdTime: null }]), "id-10", "plain string order");
});

for (const [label, doc] of /** @type {const} */ ([["another schema", { schemaVersion: 2, entries: [C] }], ["not a log document", { entries: "x" }]])) {
  test(`a second file of ${label} stops the merge and deletes nothing`, async () => {
    const drive = makeFakeDrive();
    const first = drive.put(FILE, { schemaVersion: 1, entries: [A] });
    const second = drive.put(FILE, doc);
    const { readingLog, logEntries } = loadReadingLog({ transport: drive });
    await readingLog.add(/** @type {any} */ (B));
    const result = await readingLog.syncFile("tok");
    assert.equal(result.uploaded, false);
    assert.deepEqual([...drive.files.keys()], [first, second]);
    assert.equal(drive.uploads().length, 0);
    assert.ok(!drive.calls.some((c) => c.op === "delete"));
    assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A] }, "the first file is left as it was");
    const readable = Array.isArray(doc.entries) ? [A, B, C] : [A, B];
    assert.deepEqual(plain(await readingLog.all()), readable, "what can be read comes into the DB");
    assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "readingLogMergeBlocked"));
  });
}

test("a failed delete still uploads the merged file, and a later round deletes again", async () => {
  const { drive, first, second } = twoFiles();
  const clock = { now: T0 };
  const { readingLog, logEntries } = loadReadingLog({ transport: drive, clock });
  drive.failNext("delete", 503);
  const result = await readingLog.syncFile("tok");
  assert.equal(result.uploaded, true);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B] });
  assert.deepEqual([...drive.files.keys()], [first, second], "the delete failed");
  assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "readingLogDeleteExtraFile" && e.status === 503));

  clock.now += 1000;   // within the 10 minutes, nothing new: the round still runs, because a file was left behind
  const again = await readingLog.syncFile("tok");
  assert.equal(again.skipped, undefined);
  assert.deepEqual([...drive.files.keys()], [first]);
  assert.equal(drive.uploads().length, 1, "the merged file already holds everything: no second upload");
  assert.equal((await readingLog.syncFile("tok")).skipped, true, "healed: rounds are held back again");
});

test("a device that still has the deleted id cached finds the merged file on its next round", async () => {
  const { drive, first, second } = twoFiles();
  // Device X merges (it loads first and has no cache).
  const x = loadReadingLog({ transport: drive });
  await x.readingLog.syncFile("tok");
  assert.deepEqual([...drive.files.keys()], [first]);

  // Device Y has run since before the merge: it looked up then, when only its own file was listed, and cached it.
  drive.files.set(second, { name: FILE, doc: { schemaVersion: 1, entries: [B] } });
  const savedFirst = drive.files.get(first);
  drive.files.delete(first);
  const clock = { now: T0 };
  const y = loadReadingLog({ transport: drive, clock, initialStorage: { [CACHE_KEY]: second } });
  await y.readingLog.add(/** @type {any} */ (C));
  await y.readingLog.syncFile("tok");
  assert.equal(y.localStorage.getItem(CACHE_KEY), second);
  // Now the merge on X happens: the second file is gone, the first holds A and B.
  drive.files.delete(second);
  drive.files.set(first, savedFirst);
  clock.now += LOG_RESYNC_MS;   // Y's next round that is not held back

  const gone = await y.readingLog.syncFile("tok");
  assert.equal(gone.status, 404);
  assert.equal(y.localStorage.getItem(CACHE_KEY), null);
  await y.readingLog.syncFile("tok");
  assert.equal(y.localStorage.getItem(CACHE_KEY), first);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B, C] });
  assert.deepEqual(plain(await y.readingLog.all()), [A, B, C]);
});

test("one file: the first round looks it up once even with an id cached, later rounds do not", async () => {
  const drive = makeFakeDrive();
  const id = drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const clock = { now: T0 };
  const { readingLog } = loadReadingLog({ transport: drive, clock, initialStorage: { [CACHE_KEY]: id } });
  await readingLog.add(/** @type {any} */ (A));
  await readingLog.syncFile("tok");
  assert.deepEqual(drive.calls.map((c) => c.op), ["find", "download", "upload", "download"]);
  clock.now += LOG_RESYNC_MS;
  await readingLog.syncFile("tok");
  assert.deepEqual(drive.calls.map((c) => c.op), ["find", "download", "upload", "download", "download"]);
  assert.ok(!drive.calls.some((c) => c.op === "delete"));
});

// ── syncFile: checking the file after an upload ──────────────────────────────
// Drive sends no ETag in production, so two devices' uploads at nearly the same time are last-writer-wins: the later can
// replace the file with a version that lacks the other's new entries. After every upload the round downloads the file
// again and checks that it holds every entry it sent. Only then does it remember the file (the 10-minute hold-back) or,
// in the merge of several files, delete the others. Otherwise it takes what the file holds now and uploads the union
// once more (2 uploads per round at most); still not there, it stops, and the next round runs.

const D = [40, "num", 4, 1];
const E = [50, "deu", 5, 2];

/** Another device's stale upload: what the file held before this device's upload, plus its own entries. */
const overwrite = (/** @type {ReturnType<typeof makeFakeDrive>} */ drive, /** @type {unknown[]} */ entries) =>
  (/** @type {string} */ id) => { drive.files.get(id).doc = { schemaVersion: 1, entries }; };

test("one round: the upload is checked with one download, and a round that uploads nothing sends no check", async () => {
  const drive = makeFakeDrive();
  const id = drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const clock = { now: T0 };
  const { readingLog } = loadReadingLog({ transport: drive, clock, initialStorage: { [CACHE_KEY]: id } });
  await readingLog.add(/** @type {any} */ (A));
  await readingLog.syncFile("tok");
  assert.deepEqual(drive.calls.map((c) => c.op), ["find", "download", "upload", "download"]);
  clock.now += LOG_RESYNC_MS;
  await readingLog.syncFile("tok");
  assert.deepEqual(drive.calls.map((c) => c.op).slice(4), ["download"], "nothing to upload: nothing to check");
});

test("the created file is checked too, and remembered only then", async () => {
  const drive = makeFakeDrive();
  const clock = { now: T0 };
  const { readingLog } = loadReadingLog({ transport: drive, clock });
  await readingLog.add(/** @type {any} */ (A));
  await readingLog.syncFile("tok");
  assert.deepEqual(drive.calls.map((c) => c.op), ["find", "upload", "download"]);
  clock.now += 1000;
  assert.equal((await readingLog.syncFile("tok")).skipped, true);
});

test("a file replaced between the upload and the check: this round takes it in, uploads the union again and checks it", async () => {
  const drive = makeFakeDrive();
  const id = drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const clock = { now: T0 };
  const { readingLog, logEntries } = loadReadingLog({ transport: drive, clock, initialStorage: { [CACHE_KEY]: id } });
  await readingLog.add(/** @type {any} */ (A));
  drive.afterUpload(overwrite(drive, [B, D]));   // the other device read [B] and added D
  const result = await readingLog.syncFile("tok");
  assert.equal(result.uploaded, true);
  assert.equal(drive.uploads().length, 2);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B, D] }, "both devices' entries");
  assert.deepEqual(plain(await readingLog.all()), [A, B, D]);
  assert.ok(logEntries.some((e) => e.event === "readingLogVerifyFailed"));
  clock.now += 1000;
  assert.equal((await readingLog.syncFile("tok")).skipped, true, "checked the second time: remembered");
});

test("a newly created file replaced before the check is repaired in the same round", async () => {
  const drive = makeFakeDrive();
  const { readingLog, localStorage } = loadReadingLog({ transport: drive });
  await readingLog.add(/** @type {any} */ (A));
  drive.afterUpload(overwrite(drive, [D]));
  const result = await readingLog.syncFile("tok");
  const [createdId] = [...drive.files.keys()];
  assert.equal(result.createdId, createdId);
  assert.equal(localStorage.getItem(CACHE_KEY), createdId);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, D] });
  assert.deepEqual(drive.uploads().map((c) => c.fileId ?? null), [null, createdId], "the second upload updates it");
});

test("replaced twice: the round stops after 2 uploads, remembers nothing, and the next round repairs it", async () => {
  const drive = makeFakeDrive();
  const id = drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const clock = { now: T0 };
  const { readingLog } = loadReadingLog({ transport: drive, clock, initialStorage: { [CACHE_KEY]: id } });
  await readingLog.add(/** @type {any} */ (A));
  drive.afterUpload(overwrite(drive, [B, D]));
  drive.afterUpload(overwrite(drive, [B, D, E]));
  await readingLog.syncFile("tok");
  assert.equal(drive.uploads().length, 2, "at most 2 uploads in a round");
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [B, D, E] });

  clock.now += 1000;   // within the 10 minutes: not held back, because nothing was remembered
  const next = await readingLog.syncFile("tok");
  assert.equal(next.skipped, undefined);
  assert.equal(next.uploaded, true);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B, D, E] });
  assert.deepEqual(plain(await readingLog.all()), [A, B, D, E]);
  assert.equal((await readingLog.syncFile("tok")).skipped, true);
});

test("a file of another schema found at the check is not overwritten again", async () => {
  const drive = makeFakeDrive();
  const id = drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const { readingLog } = loadReadingLog({ transport: drive, initialStorage: { [CACHE_KEY]: id } });
  await readingLog.add(/** @type {any} */ (A));
  drive.afterUpload((fileId) => { drive.files.get(fileId).doc = { schemaVersion: 2, entries: [B, D] }; });
  await readingLog.syncFile("tok");
  assert.equal(drive.uploads().length, 1);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 2, entries: [B, D] });
  assert.deepEqual(plain(await readingLog.all()), [A, B, D], "its entries still come into the DB");
});

test("a failed check download: nothing remembered, and the next round runs", async () => {
  const drive = makeFakeDrive();
  const id = drive.put(FILE, { schemaVersion: 1, entries: [B] });
  const clock = { now: T0 };
  const { readingLog, logEntries } = loadReadingLog({ transport: drive, clock, initialStorage: { [CACHE_KEY]: id } });
  await readingLog.add(/** @type {any} */ (A));
  drive.afterUpload(() => drive.failNext("download", 503));
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(result), { status: 503, uploaded: true });
  assert.equal(drive.uploads().length, 1, "no second upload without knowing what the file holds");
  assert.ok(logEntries.some((e) => e.event === "readingLogVerifyFailed" && e.status === 503));
  clock.now += 1000;
  const next = await readingLog.syncFile("tok");
  assert.equal(next.skipped, undefined);
  assert.ok(drive.calls.at(-1)?.op === "download");
  assert.equal((await readingLog.syncFile("tok")).skipped, true, "the file did hold it: remembered now");
});

test("merge: a failed check download deletes nothing and remembers nothing", async () => {
  const { drive, first, second } = twoFiles();
  const clock = { now: T0 };
  const { readingLog } = loadReadingLog({ transport: drive, clock });
  await readingLog.add(/** @type {any} */ (C));
  drive.afterUpload(() => drive.failNext("download", 503));
  await readingLog.syncFile("tok");
  assert.deepEqual([...drive.files.keys()], [first, second]);
  assert.ok(!drive.calls.some((c) => c.op === "delete"));
  clock.now += 1000;
  const next = await readingLog.syncFile("tok");
  assert.equal(next.skipped, undefined);
  assert.deepEqual([...drive.files.keys()], [first], "the next round completes the merge");
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B, C] });
});

test("merge: when the DB does not take the other file's entries, nothing is deleted", async () => {
  const { drive, first, second } = twoFiles();
  const clock = { now: T0 };
  const { readingLog, idb } = loadReadingLog({ transport: drive, clock });
  await settle();
  const withStore = idb.withStore;
  let fail = true;
  idb.withStore = (...args) => (fail && args[2] === "readwrite"
    ? Promise.reject(new DOMException("full", "QuotaExceededError")) : withStore(...args));
  const result = await readingLog.syncFile("tok");
  assert.equal(result.uploaded, true, "the union still goes up");
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B] });
  assert.deepEqual([...drive.files.keys()], [first, second], "not deleted: this device's DB lacks B");
  assert.ok(!drive.calls.some((c) => c.op === "delete"));

  fail = false;
  clock.now += 1000;
  const next = await readingLog.syncFile("tok");
  assert.equal(next.skipped, undefined);
  assert.deepEqual([...drive.files.keys()], [first]);
  assert.deepEqual(plain(await readingLog.all()), [A, B]);
});

test("merge: the kept file replaced before each check deletes nothing, and the next round completes the merge", async () => {
  const { drive, first, second } = twoFiles();
  const clock = { now: T0 };
  const { readingLog } = loadReadingLog({ transport: drive, clock });
  await readingLog.add(/** @type {any} */ (C));
  // A device that read the kept file before the merge uploads it again, without B (only the second file held B).
  drive.afterUpload(overwrite(drive, [A, D]));
  drive.afterUpload(overwrite(drive, [A, D, E]));
  await readingLog.syncFile("tok");
  assert.equal(drive.uploads().length, 2);
  assert.deepEqual([...drive.files.keys()], [first, second], "B is still in the second file");
  assert.ok(!drive.calls.some((c) => c.op === "delete"));

  clock.now += 1000;
  const next = await readingLog.syncFile("tok");
  assert.equal(next.skipped, undefined);
  assert.deepEqual([...drive.files.keys()], [first]);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B, C, D, E] });
  assert.deepEqual(plain(await readingLog.all()), [A, B, C, D, E]);
});

test("merge: the kept file replaced once is repaired in the same round, and then the other is deleted", async () => {
  const { drive, first } = twoFiles();
  const { readingLog } = loadReadingLog({ transport: drive });
  await readingLog.add(/** @type {any} */ (C));
  drive.afterUpload(overwrite(drive, [A, D]));
  await readingLog.syncFile("tok");
  assert.equal(drive.uploads().length, 2);
  assert.deepEqual([...drive.files.keys()], [first]);
  assert.deepEqual(drive.docNamed(FILE), { schemaVersion: 1, entries: [A, B, C, D] });
});
