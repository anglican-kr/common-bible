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


// ── syncFile: one Drive file per device ──────────────────────────────────────
// docs/design/verse-reading-progress.md §7. Each device writes only appDataFolder/reading-log-<deviceId>.json and reads
// every other device's file. A file with one writer cannot lose another device's writes, whatever Drive does without
// ETags.

const PREFIX = "reading-log-";
const META_KEY = "bible-sync-meta";

/**
 * A Drive appDataFolder of named files. `calls` records every request with the token that sent it (one token per
 * device in these tests). Each file has an id, a createdTime on the fake server's clock (one second after the last
 * unless `put` is given one) and a version that goes up on every write. `failNext(op, status)` makes the next request
 * of that kind answer with that status. The listing is in the map's order.
 */
function makeFakeDrive() {
  /** @type {Map<string, { name: string, doc: unknown, createdTime: string | null, version: number }>} */
  const files = new Map();
  /** @type {{ op: string, token: string, prefix?: string, name?: string, fileId?: string, body?: unknown }[]} */
  const calls = [];
  /** @type {Record<string, number>} */
  const failures = {};
  let nextId = 1;
  let nextVersion = 1;
  /** @param {string} op */
  const takeFailure = (op) => {
    const status = failures[op];
    delete failures[op];
    return status;
  };
  return {
    files,
    calls,
    /** The environment prefix every device on this Drive gets from transport.js _driveFilePrefix ("dev-" off production). */
    envPrefix: "",
    driveFilePrefix() { return this.envPrefix; },
    /** @param {"list" | "download" | "upload" | "delete"} op @param {number} status */
    failNext(op, status) { failures[op] = status; },
    /** @param {string} name @param {unknown} doc @param {{ id?: string, createdTime?: string | null }} [opts] */
    put(name, doc, { id = `id-${nextId}`, createdTime = new Date(Date.UTC(2026, 11, 12, 0, 0, nextId)).toISOString() } = {}) {
      nextId++;
      files.set(id, { name, doc: plain(doc), createdTime, version: nextVersion++ });
      return id;
    },
    /** Another writer (another tab of the same device, a restored backup) replaces a file's content. @param {string} id @param {unknown} doc */
    write(id, doc) {
      const file = /** @type {{ doc: unknown, version: number }} */ (files.get(id));
      file.doc = plain(doc);
      file.version = nextVersion++;
    },
    /** @param {string} name */
    docNamed(name) { return [...files.values()].find((f) => f.name === name)?.doc; },
    /** @param {string} name */
    idsNamed(name) { return [...files].filter(([, f]) => f.name === name).map(([id]) => id); },
    /** @param {string} [token] */
    ops(token) { return calls.filter((c) => !token || c.token === token).map((c) => c.op); },
    /** @param {string} [token] */
    uploads(token) { return calls.filter((c) => c.op === "upload" && (!token || c.token === token)); },
    /** @param {string} token @param {string} prefix */
    async listFiles(token, prefix) {
      calls.push({ op: "list", token, prefix });
      const failed = takeFailure("list");
      if (failed !== undefined) return { files: [], status: failed };
      const listed = [...files].filter(([, f]) => f.name.startsWith(prefix))
        .map(([id, f]) => ({ id, name: f.name, version: String(f.version), createdTime: f.createdTime }));
      return { files: listed, status: 200 };
    },
    /** @param {string} token @param {string} fileId */
    async downloadSyncFile(token, fileId) {
      calls.push({ op: "download", token, fileId });
      const failed = takeFailure("download");
      if (failed !== undefined) return { doc: null, etag: null, status: failed };
      const file = files.get(fileId);
      if (!file) return { doc: null, etag: null, status: 404 };
      return { doc: plain(file.doc), etag: null, status: 200 };
    },
    /** @param {string} token @param {unknown} body @param {{ fileId?: string, name?: string }} opts */
    async uploadSyncFile(token, body, { fileId, name } = {}) {
      calls.push({ op: "upload", token, fileId, name, body: plain(body) });
      const failed = takeFailure("upload");
      if (failed !== undefined) return { ok: false, status: failed, etag: null };
      if (fileId) {
        if (!files.has(fileId)) return { ok: false, status: 404, etag: null };
        this.write(fileId, body);
        return { ok: true, status: 200, etag: null };
      }
      const id = this.put(name ?? "", body);
      return { ok: true, status: 200, etag: null, fileId: id };
    },
    /** @param {string} token @param {string} fileId */
    async deleteSyncFile(token, fileId) {
      calls.push({ op: "delete", token, fileId });
      const failed = takeFailure("delete");
      if (failed !== undefined) return { ok: false, status: failed };
      return files.delete(fileId) ? { ok: true, status: 204 } : { ok: false, status: 404 };
    },
  };
}

/** @typedef {ReturnType<typeof makeFakeDrive>} FakeDrive */

/**
 * One device on the shared fake Drive: its own localStorage (with the sync store's device id), DB and page memory.
 * `token` is the token it syncs with, so the requests in `drive.calls` tell which device sent them.
 * @param {FakeDrive} drive @param {string} deviceId
 * @param {{ clock?: { now: number }, initialStorage?: Record<string, string>, idb?: "fake" | "failing", fakeDb?: object }} [opts]
 */
function device(drive, deviceId, { clock, initialStorage = {}, idb, fakeDb } = {}) {
  const loaded = loadReadingLog({
    transport: drive, clock, idb, fakeDb,
    initialStorage: { [META_KEY]: JSON.stringify({ schemaVersion: 2, deviceId }), ...initialStorage },
  });
  const token = `tok-${deviceId}`;
  return { ...loaded, token, sync: () => loaded.readingLog.syncFile(token) };
}

/** @param {string} deviceId */
const fileOf = (deviceId) => `${PREFIX}${deviceId}.json`;
/** @param {string} deviceId @param {unknown[]} entries */
const docOf = (deviceId, entries) => ({ schemaVersion: 1, deviceId, entries });

const A = [10, "gen", 1, 30];
const B = [20, "exo", 2, 40];
const C = [30, "lev", 3, 50];
const D = [40, "num", 4, 1];
const T0 = 1_800_000_000_000;
const LOG_RESYNC_MS = 600_000;

test("LOG_FILE_PREFIX", () => {
  assert.equal(loadReadingLog().readingLog.LOG_FILE_PREFIX, PREFIX);
});

test("creates this device's own file with every entry", async () => {
  const drive = makeFakeDrive();
  const a = device(drive, "dev-a");
  await a.readingLog.putMany([B, A]);
  const result = await a.sync();
  const [createdId] = drive.idsNamed(fileOf("dev-a"));
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, B]));
  assert.deepEqual(plain(result), { status: 200, createdId, uploaded: true });
  assert.deepEqual(drive.ops(), ["list", "upload"]);
  assert.equal(drive.calls[0].prefix, PREFIX);
});

test("a device with no entries creates no file", async () => {
  const drive = makeFakeDrive();
  const a = device(drive, "dev-a");
  const result = await a.sync();
  assert.deepEqual(plain(result), { status: 200, uploaded: false });
  assert.deepEqual(drive.ops(), ["list"], "the first round after load lists even with nothing to send");
  assert.equal(drive.files.size, 0);
});

test("two devices each write only their own file, and each ends with both devices' entries", async () => {
  const drive = makeFakeDrive();
  const clock = { now: T0 };
  const a = device(drive, "dev-a", { clock });
  const b = device(drive, "dev-b", { clock });
  await a.readingLog.add(/** @type {any} */ (A));
  await b.readingLog.add(/** @type {any} */ (B));
  await a.sync();
  await b.sync();
  clock.now += LOG_RESYNC_MS;
  await a.sync();
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A]));
  assert.deepEqual(drive.docNamed(fileOf("dev-b")), docOf("dev-b", [B]));
  assert.deepEqual(plain(await a.readingLog.all()), [A, B]);
  assert.deepEqual(plain(await b.readingLog.all()), [A, B]);

  // Every write of a device went to its own file.
  for (const dev of [a, b]) {
    const own = drive.idsNamed(fileOf(dev.token.slice(4)));
    for (const up of drive.uploads(dev.token)) {
      assert.ok(up.name === fileOf(dev.token.slice(4)) || own.includes(/** @type {string} */ (up.fileId)), JSON.stringify(up));
    }
  }
});

test("off production the files take the dev- prefix: a dev page lists, creates and reads only dev-reading-log-*.json", async () => {
  const drive = makeFakeDrive();
  drive.envPrefix = "dev-";
  const prodFile = drive.put(fileOf("phone"), docOf("phone", [C]));
  const clock = { now: T0 };
  const a = device(drive, "pc", { clock });
  const b = device(drive, "tablet", { clock });
  await a.readingLog.add(/** @type {any} */ (A));
  await a.sync();
  await b.sync();
  assert.deepEqual(drive.calls.filter((c) => c.op === "list").map((c) => c.prefix), ["dev-reading-log-", "dev-reading-log-"]);
  assert.deepEqual(drive.uploads().map((c) => c.name), ["dev-reading-log-pc.json"]);
  assert.deepEqual(plain(await b.readingLog.all()), [A], "another dev device reads it");
  assert.ok(!drive.calls.some((c) => c.fileId === prodFile), "production's file is neither read, written nor deleted");
  assert.deepEqual(drive.docNamed(fileOf("phone")), docOf("phone", [C]));
});

test("a device never uploads to another device's file, even when it holds entries that file lacks", async () => {
  const drive = makeFakeDrive();
  const bId = drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  const a = device(drive, "dev-a");
  await a.readingLog.putMany([A, C]);
  await a.sync();
  assert.ok(!drive.calls.some((c) => (c.op === "upload" || c.op === "delete") && c.fileId === bId));
  assert.deepEqual(drive.docNamed(fileOf("dev-b")), docOf("dev-b", [B]), "left as it was");
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, C]));
});

test("another device's file that has not changed (same version) is not downloaded again", async () => {
  const drive = makeFakeDrive();
  const clock = { now: T0 };
  const bId = drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  const a = device(drive, "dev-a", { clock });
  await a.sync();
  assert.deepEqual(plain(await a.readingLog.all()), [B]);
  const downloadsOfB = () => drive.calls.filter((c) => c.op === "download" && c.fileId === bId).length;
  assert.equal(downloadsOfB(), 1);

  clock.now += LOG_RESYNC_MS;
  await a.sync();
  assert.equal(downloadsOfB(), 1, "same version: not downloaded");

  drive.write(bId, docOf("dev-b", [B, D]));
  clock.now += LOG_RESYNC_MS;
  await a.sync();
  assert.equal(downloadsOfB(), 2, "a new version is downloaded");
  assert.deepEqual(plain(await a.readingLog.all()), [B, D]);
});

test("an entry another device's file holds is not copied into the own file; an entry no other file holds is", async () => {
  const drive = makeFakeDrive();
  drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  // B also reached this device another way (the old slot, through an older build's sync.json); C is only here.
  const a = device(drive, "dev-a", { initialStorage: legacyStorage([B, C]) });
  await a.sync();
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [C]));
  assert.deepEqual(plain(await a.readingLog.all()), [B, C]);
});

test("an entry whose other file is gone goes into the own file", async () => {
  const drive = makeFakeDrive();
  const clock = { now: T0 };
  const bId = drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  const a = device(drive, "dev-a", { clock });
  await a.readingLog.add(/** @type {any} */ (A));
  await a.sync();
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A]));
  drive.files.delete(bId);
  clock.now += LOG_RESYNC_MS;
  await a.sync();
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, B]), "every entry stays in some file");
});

test("the own file is append-only: what it holds stays, and comes into the DB", async () => {
  const drive = makeFakeDrive();
  // The own file holds D (another tab, a restored backup) and B, which dev-b's file holds too.
  drive.put(fileOf("dev-a"), docOf("dev-a", [B, D]));
  drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  const a = device(drive, "dev-a");
  await a.readingLog.add(/** @type {any} */ (A));
  const result = await a.sync();
  assert.equal(result.uploaded, true);
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, B, D]), "B is not removed");
  assert.deepEqual(plain(await a.readingLog.all()), [A, B, D]);
});

test("nothing to add to the own file: no upload", async () => {
  const drive = makeFakeDrive();
  drive.put(fileOf("dev-a"), docOf("dev-a", [A]));
  drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  const a = device(drive, "dev-a");
  await a.readingLog.putMany([A, B]);
  const result = await a.sync();
  assert.deepEqual(plain(result), { status: 200, uploaded: false });
  assert.equal(drive.uploads().length, 0);
});

test("the own file changed by another tab is downloaded and unioned before the upload", async () => {
  const drive = makeFakeDrive();
  const clock = { now: T0 };
  const ownId = drive.put(fileOf("dev-a"), docOf("dev-a", [A]));
  const a = device(drive, "dev-a", { clock });
  await a.readingLog.add(/** @type {any} */ (A));
  await a.sync();
  assert.deepEqual(drive.ops(), ["list", "download"], "read once, nothing to add");
  // The other tab of this device writes D into the file.
  drive.write(ownId, docOf("dev-a", [A, D]));
  clock.now += 1000;
  await a.readingLog.add(/** @type {any} */ (C));
  await a.sync();
  assert.deepEqual(drive.ops(), ["list", "download", "list", "download", "upload"]);
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, C, D]), "the other tab's D is kept");
  assert.deepEqual(plain(await a.readingLog.all()), [A, C, D]);
});

test("after an upload the own file's new version is not known: the next listing reads it once", async () => {
  const drive = makeFakeDrive();
  const clock = { now: T0 };
  const a = device(drive, "dev-a", { clock });
  await a.readingLog.add(/** @type {any} */ (A));
  await a.sync();
  assert.deepEqual(drive.ops(), ["list", "upload"]);
  clock.now += LOG_RESYNC_MS;
  await a.sync();
  clock.now += LOG_RESYNC_MS;
  await a.sync();
  assert.deepEqual(drive.ops(), ["list", "upload", "list", "download", "list"]);
});

test("the own file this page last read is not downloaded again while its version is the same", async () => {
  const drive = makeFakeDrive();
  const clock = { now: T0 };
  const ownId = drive.put(fileOf("dev-a"), docOf("dev-a", [A]));
  const a = device(drive, "dev-a", { clock });
  await a.readingLog.add(/** @type {any} */ (A));
  await a.sync();
  assert.deepEqual(drive.ops(), ["list", "download"]);
  clock.now += LOG_RESYNC_MS;
  await a.sync();
  assert.deepEqual(drive.ops(), ["list", "download", "list"]);
  assert.ok(drive.files.has(ownId));
});

test("two files of the own name: merged into the one created first, the other deleted after the upload", async () => {
  const drive = makeFakeDrive();
  const later = drive.put(fileOf("dev-a"), docOf("dev-a", [A]), { id: "a-later", createdTime: "2026-12-12T00:00:02.000Z" });
  const earlier = drive.put(fileOf("dev-a"), docOf("dev-a", [B]), { id: "z-earlier", createdTime: "2026-12-12T00:00:01.500Z" });
  const a = device(drive, "dev-a");
  await a.readingLog.add(/** @type {any} */ (C));
  const result = await a.sync();
  assert.equal(result.uploaded, true);
  assert.deepEqual([...drive.files.keys()], [earlier]);
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, B, C]));
  assert.deepEqual(plain(await a.readingLog.all()), [A, B, C]);
  const ops = drive.calls.map((c) => `${c.op}:${c.fileId ?? ""}`);
  assert.ok(ops.indexOf(`upload:${earlier}`) < ops.indexOf(`delete:${later}`), ops.join(" "));
});

test("two files of the own name: same createdTime or none, the smallest id is kept", async () => {
  for (const createdTime of ["2026-12-12T00:00:01.000Z", null]) {
    const drive = makeFakeDrive();
    drive.put(fileOf("dev-a"), docOf("dev-a", [A]), { id: "id-9", createdTime });
    drive.put(fileOf("dev-a"), docOf("dev-a", [B]), { id: "id-10", createdTime });
    const a = device(drive, "dev-a");
    await a.sync();
    assert.deepEqual([...drive.files.keys()], ["id-10"], "plain string order");
    assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, B]));
  }
});

test("two files of the own name: a failed upload deletes nothing", async () => {
  const drive = makeFakeDrive();
  const first = drive.put(fileOf("dev-a"), docOf("dev-a", [A]));
  const second = drive.put(fileOf("dev-a"), docOf("dev-a", [B]));
  const a = device(drive, "dev-a");
  drive.failNext("upload", 503);
  const result = await a.sync();
  assert.deepEqual(plain(result), { status: 503, uploaded: false });
  assert.deepEqual([...drive.files.keys()], [first, second]);
  assert.ok(!drive.calls.some((c) => c.op === "delete"));
});

test("two files of the own name: a failed delete is tried again by the next round", async () => {
  const drive = makeFakeDrive();
  const clock = { now: T0 };
  const first = drive.put(fileOf("dev-a"), docOf("dev-a", [A]));
  drive.put(fileOf("dev-a"), docOf("dev-a", [B]));
  const a = device(drive, "dev-a", { clock });
  drive.failNext("delete", 503);
  const result = await a.sync();
  assert.equal(result.status, 503);
  assert.equal(result.uploaded, true);
  clock.now += 1000;
  const next = await a.sync();
  assert.equal(next.skipped, undefined, "not held back while a file is left behind");
  assert.deepEqual([...drive.files.keys()], [first]);
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, B]));
});

for (const [label, doc] of /** @type {const} */ ([
  ["another schema", { schemaVersion: 2, deviceId: "dev-b", entries: [C] }],
  ["not a log document", { entries: "x" }],
  ["null", null],
])) {
  test(`another device's file of ${label}: nothing imported, never written`, async () => {
    const drive = makeFakeDrive();
    const bId = drive.put(fileOf("dev-b"), doc);
    const a = device(drive, "dev-a");
    await a.readingLog.add(/** @type {any} */ (A));
    const result = await a.sync();
    assert.equal(result.uploaded, true);
    assert.deepEqual(plain(await a.readingLog.all()), [A], "nothing from it comes into the DB");
    assert.ok(!drive.calls.some((c) => (c.op === "upload" || c.op === "delete") && c.fileId === bId));
    assert.deepEqual(drive.files.get(bId)?.doc, plain(doc));
    assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A]));
    assert.ok(a.logEntries.some((e) => e.kind === "ERROR" && e.event === "readingLogForeignFile"));
    // Read once per version, like any other device's file.
    await a.readingLog.add(/** @type {any} */ (C));
    await a.sync();
    assert.equal(drive.calls.filter((c) => c.op === "download" && c.fileId === bId).length, 1);
  });
}

test("an own-name file of another schema is never written", async () => {
  const drive = makeFakeDrive();
  const ownId = drive.put(fileOf("dev-a"), { schemaVersion: 2, deviceId: "dev-a", entries: [B] });
  const a = device(drive, "dev-a");
  await a.readingLog.add(/** @type {any} */ (A));
  const result = await a.sync();
  assert.equal(result.uploaded, false);
  assert.equal(drive.uploads().length, 0);
  assert.ok(!drive.calls.some((c) => c.op === "delete"));
  assert.deepEqual(drive.files.get(ownId)?.doc, { schemaVersion: 2, deviceId: "dev-a", entries: [B] });
  assert.deepEqual(plain(await a.readingLog.all()), [A]);
});

test("a listed file whose name is not reading-log-<id>.json is left alone", async () => {
  const drive = makeFakeDrive();
  const odd = drive.put("reading-log-dev-b.json.bak", docOf("dev-b", [B]));
  const a = device(drive, "dev-a");
  await a.readingLog.add(/** @type {any} */ (A));
  await a.sync();
  assert.ok(!drive.calls.some((c) => c.fileId === odd));
  assert.deepEqual(plain(await a.readingLog.all()), [A]);
});

// ── syncFile: the versions of other devices' files across app starts ─────────
// Files pile up with every new device and reinstall, so an app start does not download the unchanged ones again: the
// version of each other device's file whose entries the DB took is kept in localStorage.

const VERSIONS_KEY = "bible-drive-log-versions";

/** dev-a has read dev-b's file (B) and dev-c's (C) once; then the page reloads, keeping its storage and DB. */
async function reloaded() {
  const drive = makeFakeDrive();
  const bId = drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  const cId = drive.put(fileOf("dev-c"), docOf("dev-c", [C]));
  const first = device(drive, "dev-a");
  await first.sync();
  assert.deepEqual(plain(await first.readingLog.all()), [B, C]);
  const stored = JSON.parse(first.localStorage.getItem(VERSIONS_KEY) ?? "null");
  assert.deepEqual(stored, {
    versions: { [bId]: String(drive.files.get(bId)?.version), [cId]: String(drive.files.get(cId)?.version) },
    entries: stored.entries,
  });
  assert.match(stored.entries, /^2:[0-9a-f]+$/, "a digest of the 2 entries the DB held, both in some file");
  const again = device(drive, "dev-a", { initialStorage: { ...first.localStorage._raw }, fakeDb: first.fakeDb });
  return { drive, bId, cId, a: again, mark: drive.calls.length };
}

test("after a reload, other devices' unchanged files are not downloaded", async () => {
  const { drive, a, mark } = await reloaded();
  await a.sync();
  assert.deepEqual(drive.calls.slice(mark).map((c) => c.op), ["list"], "the listing only");
});

test("after a reload, another device's file with a new version is downloaded", async () => {
  const { drive, bId, cId, a, mark } = await reloaded();
  drive.write(bId, docOf("dev-b", [B, D]));
  await a.sync();
  const downloads = drive.calls.slice(mark).filter((c) => c.op === "download").map((c) => c.fileId);
  assert.deepEqual(downloads, [bId]);
  assert.ok(!downloads.includes(cId));
  assert.deepEqual(plain(await a.readingLog.all()), [B, C, D]);
});

test("a version is not recorded when the DB did not take the file's entries", async () => {
  const drive = makeFakeDrive();
  drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  const a = device(drive, "dev-a");
  await settle();
  const withStore = a.idb.withStore;
  a.idb.withStore = (...args) => (args[2] === "readwrite"
    ? Promise.reject(new DOMException("full", "QuotaExceededError")) : withStore(...args));
  await a.sync();
  assert.deepEqual(JSON.parse(a.localStorage.getItem(VERSIONS_KEY) ?? "null")?.versions, {});
  assert.ok(a.logEntries.some((e) => e.kind === "ERROR" && e.event === "readingLogSyncFilePut"));
});

test("an unreadable stored map is read as empty", async () => {
  const drive = makeFakeDrive();
  const bId = drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  for (const raw of ["not json", "[1]", "null", '{"x": 1}']) {
    const a = device(drive, "dev-a", { initialStorage: { [VERSIONS_KEY]: raw } });
    const mark = drive.calls.length;
    await a.sync();
    assert.ok(drive.calls.slice(mark).some((c) => c.op === "download" && c.fileId === bId), raw);
  }
});

test("clearFileCache forgets the stored versions", async () => {
  const { drive, a, mark } = await reloaded();
  a.readingLog.clearFileCache();
  assert.equal(a.localStorage.getItem(VERSIONS_KEY), null);
  await a.sync();
  assert.equal(drive.calls.slice(mark).filter((c) => c.op === "download").length, 2);
});

test("after a reload, clearFileCache then another account's empty Drive: every entry goes into the own file", async () => {
  const { a } = await reloaded();
  await a.sync();   // trusts the stored versions: B and C are known to be in some file
  a.readingLog.clearFileCache();
  const other = makeFakeDrive();
  a.transport.listFiles = other.listFiles.bind(other);
  a.transport.uploadSyncFile = other.uploadSyncFile.bind(other);
  await a.sync();
  assert.deepEqual(other.docNamed(fileOf("dev-a")), docOf("dev-a", [B, C]));
});

test("after a reload, a file no longer listed: every file is read again and its entries go into the own file", async () => {
  const { drive, bId, cId, a, mark } = await reloaded();
  drive.files.delete(bId);
  await a.sync();
  assert.deepEqual(drive.calls.slice(mark).filter((c) => c.op === "download").map((c) => c.fileId), [cId]);
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [B]), "B stays in some file; C is in dev-c's");
  assert.deepEqual(Object.keys(JSON.parse(a.localStorage.getItem(VERSIONS_KEY) ?? "{}").versions), [cId]);
});

test("after a reload with an entry not yet sent, every file is read again and only that entry goes up", async () => {
  const { drive, a, mark } = await reloaded();
  await a.readingLog.add(/** @type {any} */ (A));
  await a.sync();
  assert.equal(drive.calls.slice(mark).filter((c) => c.op === "download").length, 2);
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A]));
});

test("after a reload whose DB holds other entries, as many as before, every file is read again", async () => {
  const { drive, a: kept } = await reloaded();
  // A new, empty DB that took two new entries before the first round: the same count, not the same entries.
  const a = device(drive, "dev-a", { initialStorage: { ...kept.localStorage._raw } });
  await a.readingLog.putMany([A, D]);
  const mark = drive.calls.length;
  await a.sync();
  assert.equal(drive.calls.slice(mark).filter((c) => c.op === "download").length, 2);
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, D]));
});

test("after a reload whose DB lost entries, every file is read again", async () => {
  const { drive, a: kept } = await reloaded();
  const a = device(drive, "dev-a", { initialStorage: { ...kept.localStorage._raw } });   // a new, empty DB
  const mark = drive.calls.length;
  await a.sync();
  assert.equal(drive.calls.slice(mark).filter((c) => c.op === "download").length, 2);
  assert.deepEqual(plain(await a.readingLog.all()), [B, C]);
  assert.equal(drive.files.size, 2, "nothing of theirs goes into an own file");
});

test("entries put from the files are counted: the next start trusts the versions", async () => {
  const { drive, bId, a } = await reloaded();
  drive.write(bId, docOf("dev-b", [B, D]));
  await a.sync();
  assert.match(JSON.parse(a.localStorage.getItem(VERSIONS_KEY) ?? "null").entries, /^3:/);
  const again = device(drive, "dev-a", { initialStorage: { ...a.localStorage._raw }, fakeDb: a.fakeDb });
  const mark = drive.calls.length;
  await again.sync();
  assert.deepEqual(drive.calls.slice(mark).map((c) => c.op), ["list"]);
});

// ── syncFile: holding back a round with nothing new ──────────────────────────
// A sync cycle runs 300 ms after every local change, so a round that lists every time doubles the requests. A round with
// nothing to add to the own file, within 10 minutes of the last listing that succeeded, sends nothing.

/** dev-b's file holds B, the own file and the DB hold A; one round has run (it read both files and uploaded nothing). */
async function afterOneRound() {
  const drive = makeFakeDrive();
  drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  drive.put(fileOf("dev-a"), docOf("dev-a", [A]));
  const clock = { now: T0 };
  const a = device(drive, "dev-a", { clock });
  await a.readingLog.add(/** @type {any} */ (A));
  const first = await a.sync();
  assert.equal(first.skipped, undefined, "the first round after load runs");
  assert.deepEqual(drive.ops(), ["list", "download", "download"]);
  return { ...a, drive, clock, sent: drive.calls.length };
}

test("a round with nothing new within 10 minutes makes no request", async () => {
  const { drive, clock, sent, sync } = await afterOneRound();
  clock.now += LOG_RESYNC_MS - 1;
  const result = await sync();
  assert.deepEqual(plain(result), { status: 200, uploaded: false, skipped: true });
  assert.equal(drive.calls.length, sent, "no request");
});

test("after 10 minutes the round lists again", async () => {
  const { drive, clock, sent, sync } = await afterOneRound();
  clock.now += LOG_RESYNC_MS;
  const result = await sync();
  assert.equal(result.skipped, undefined);
  assert.deepEqual(drive.calls.slice(sent).map((c) => c.op), ["list"]);
});

test("a new local entry makes the round run, and then it is held back again", async () => {
  const { readingLog, drive, clock, sent, sync } = await afterOneRound();
  clock.now += 1000;
  await readingLog.add(/** @type {any} */ (C));
  const result = await sync();
  assert.equal(result.skipped, undefined);
  assert.equal(result.uploaded, true);
  assert.ok(drive.calls.length > sent);
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, C]));
  assert.equal((await sync()).skipped, true);
});

test("clearFileCache forgets the files and their versions: the next round lists and downloads again", async () => {
  const { readingLog, drive, clock, sent, sync } = await afterOneRound();
  clock.now += 1000;
  readingLog.clearFileCache();
  const result = await sync();
  assert.equal(result.skipped, undefined);
  assert.deepEqual(drive.calls.slice(sent).map((c) => c.op), ["list", "download", "download"],
    "dev-b's file and the own file are read again");
});

test("a failed round does not hold back the next", async () => {
  const { drive, clock, sync } = await afterOneRound();
  const bId = drive.idsNamed(fileOf("dev-b"))[0];
  drive.write(bId, docOf("dev-b", [B, D]));
  clock.now += LOG_RESYNC_MS;
  drive.failNext("download", 503);
  assert.equal((await sync()).status, 503);
  clock.now += 1000;
  const sent = drive.calls.length;
  const result = await sync();
  assert.equal(result.skipped, undefined);
  assert.ok(drive.calls.length > sent);
});

// ── syncFile: failures ───────────────────────────────────────────────────────

test("a failed listing creates nothing", async () => {
  const drive = makeFakeDrive();
  const a = device(drive, "dev-a");
  await a.readingLog.add(/** @type {any} */ (A));
  drive.failNext("list", 500);
  const result = await a.sync();
  assert.deepEqual(plain(result), { status: 500, uploaded: false });
  assert.equal(drive.uploads().length, 0);
});

test("a failed download of the own file uploads nothing", async () => {
  const drive = makeFakeDrive();
  drive.put(fileOf("dev-a"), docOf("dev-a", [B]));
  const a = device(drive, "dev-a");
  await a.readingLog.add(/** @type {any} */ (A));
  drive.failNext("download", 0);
  const result = await a.sync();
  assert.deepEqual(plain(result), { status: 0, uploaded: false });
  assert.equal(drive.uploads().length, 0);
});

test("a failed download of another device's file still lets the own file go up", async () => {
  const drive = makeFakeDrive();
  drive.put(fileOf("dev-b"), docOf("dev-b", [B]));
  const a = device(drive, "dev-a");
  await a.readingLog.add(/** @type {any} */ (A));
  drive.failNext("download", 503);
  const result = await a.sync();
  assert.equal(result.status, 503, "the failure is reported");
  assert.equal(result.uploaded, true, "the own file still goes up");
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A]));
});

test("a failed create is returned", async () => {
  const drive = makeFakeDrive();
  const a = device(drive, "dev-a");
  await a.readingLog.add(/** @type {any} */ (A));
  drive.failNext("upload", 503);
  const result = await a.sync();
  assert.deepEqual(plain(result), { status: 503, uploaded: false });
  assert.equal(drive.files.size, 0);
});

test("the own file gone before the upload (404): the next round creates it", async () => {
  const drive = makeFakeDrive();
  const clock = { now: T0 };
  const a = device(drive, "dev-a", { clock });
  await a.readingLog.add(/** @type {any} */ (A));
  await a.sync();
  const [ownId] = drive.idsNamed(fileOf("dev-a"));
  await a.readingLog.add(/** @type {any} */ (C));
  // The listing still shows the file, but it is deleted before the upload.
  const listFiles = drive.listFiles.bind(drive);
  drive.listFiles = async (t, p) => { const r = await listFiles(t, p); drive.files.delete(ownId); return r; };
  clock.now += 1000;
  const result = await a.sync();
  assert.equal(result.status, 404);
  drive.listFiles = listFiles;
  await a.sync();
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A, C]));
});

test("entries in the legacy field reach the own file", async () => {
  const drive = makeFakeDrive();
  const a = device(drive, "dev-a", { initialStorage: legacyStorage([A]) });
  await a.sync();
  assert.deepEqual(drive.docNamed(fileOf("dev-a")), docOf("dev-a", [A]));
});

test("syncFile does not reject when the DB cannot be read", async () => {
  const drive = makeFakeDrive();
  const a = device(drive, "dev-a", { idb: "failing" });
  const result = await a.sync();
  assert.deepEqual(plain(result), { status: 0, uploaded: false });
  assert.equal(drive.uploads().length, 0);
  assert.ok(a.logEntries.some((e) => e.kind === "ERROR" && e.event === "readingLogSyncFile"));
});

test("syncFile does not reject when the transport throws", async () => {
  const { readingLog } = loadReadingLog();
  const result = await readingLog.syncFile("tok");
  assert.deepEqual(plain(result), { status: 0, uploaded: false });
});
