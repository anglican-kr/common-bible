// @ts-check
// ── Read log in the user-data DB ──────────────────────────────────────────────
// ADR-078 §4, docs/design/verse-reading-progress.md §7.
//
// Every counted read ("one entry", ReadingLogEntry) is a record of the user-data DB:
//   db    = "bible-user-data" (v1)
//   store = "reading-log": key = JSON.stringify(entry) → value = the entry
// The key is the entry's JSON text, so an entry put twice is kept once, the way the sync merge keeps one of an
// identical pair (store-v2 mergeLog). No auto keys, indexes or cursors.
//
// The old slot, `reading.log` in the sync store (and sync.json), stays: older builds still write it and the merge
// still carries it. This module only copies it into the DB, all of it every time (importLegacy, idempotent through the
// key), when it loads and after every sync merge. There is no "moved" mark to go wrong (known-issues §34). A new entry
// goes into the old slot only when the DB cannot take it, so no read is lost where IndexedDB is out of reach; the next
// import brings it in.
//
// Opened through globalThis.bibleIdb (js/idb.js, ADR-015 D3): each operation opens its own connection.

/** @typedef {import("../types.js").ReadingLogEntry} ReadingLogEntry */
/** @typedef {import("../types.js").IdbSpec} IdbSpec */

const _LOG_STORE = "reading-log";

/** @type {IdbSpec} */
const USER_DATA_DB = {
  name: "bible-user-data",
  version: 1,
  upgrade(db) {
    if (!db.objectStoreNames.contains(_LOG_STORE)) db.createObjectStore(_LOG_STORE);
  },
};

/** @param {string} event @param {unknown} err */
function _logError(event, err) {
  const e = /** @type {{ name?: string, message?: string } | null | undefined} */ (err);
  window.syncDebugLog?.log({ kind: "ERROR", event, name: e?.name, message: e?.message ?? String(err) });
}

/**
 * Puts the well-formed entries in one transaction; the rest are skipped. Rejects when the DB cannot be opened or the
 * transaction does not commit.
 * @param {unknown[]} entries
 * @returns {Promise<void>}
 */
async function putMany(entries) {
  const valid = Array.isArray(entries) ? entries.filter(window.syncStoreV2.isLogEntry) : [];
  if (!valid.length) return;
  await globalThis.bibleIdb.withStore(USER_DATA_DB, _LOG_STORE, "readwrite", async (store) => {
    for (const entry of valid) store.put(entry, JSON.stringify(entry));
  });
}

/**
 * Adds one entry. true when the DB has it; false for a malformed entry (not stored anywhere) and when the DB failed,
 * in which case the entry goes into the old slot. Never rejects.
 * @param {ReadingLogEntry} entry
 * @returns {Promise<boolean>}
 */
async function add(entry) {
  const S = window.syncStoreV2;
  if (!S.isLogEntry(entry)) return false;
  try {
    await putMany([entry]);
    return true;
  } catch (err) {
    _logError("readingLogAdd", err);
    const outcome = S.appendLegacyLog(entry);
    // The old slot travels in sync.json: a sync round takes the entry to Drive now, not at the next unrelated change.
    if (outcome === "saved") window.driveSync?.scheduleUpload();
    else window.syncDebugLog?.log({ kind: "ERROR", event: "readingLogLegacyFallback", outcome });
    return false;
  }
}

// The JSON text of the old slot at the last import that committed, on this page. Every sync round imports, and the old
// slot rarely changes (a 2.3.x device's entry through the merge, a fallback write), so an import of the same text again
// is skipped instead of putting every entry once more. Kept in memory only: each page load imports once in full.
/** @type {string | null} */
let _importedLegacy = null;

/**
 * Copies the old slot into the DB, unless it is the same as at the last import that committed on this page. The old
 * slot is left as it is. A failure is logged, not thrown: the next import tries again.
 * @returns {Promise<void>}
 */
async function importLegacy() {
  try {
    const log = window.syncStoreV2.loadReading().log ?? [];
    const text = JSON.stringify(log);
    if (text === _importedLegacy) return;
    await putMany(log);
    _importedLegacy = text;
  } catch (err) {
    _logError("readingLogImport", err);
  }
}

// The import this module starts when it loads. all() waits for it, so a read right after startup sees the old slot's
// entries (the DB does not order a read behind a write opened on another connection).
const _startupImport = importLegacy();

/**
 * Every entry, in the merge's order (time, then JSON text). Rejects when the DB cannot be read.
 * @returns {Promise<ReadingLogEntry[]>}
 */
async function all() {
  await _startupImport;
  const values = await globalThis.bibleIdb.withStore(USER_DATA_DB, _LOG_STORE, "readonly",
    (store) => globalThis.bibleIdb.request(store.getAll()));
  return window.syncStoreV2.mergeLog(values, []);
}

// ── reading-log.json on Drive ────────────────────────────────────────────────
// docs/design/verse-reading-progress.md §7 「드라이브의 따로 둔 파일」. The sync state machine calls syncFile after each
// bookmark sync that succeeds. A failure here ends this round only: the next sync tries again from the top.

const LOG_FILE_NAME = "reading-log.json";
const LOG_FILE_CACHE_KEY = "bible-drive-cache-log-file-id";
const _LOG_SCHEMA = 1;

// A sync cycle runs 300 ms after every local change (the reading position on every scroll stop among them), and Drive
// sends no ETag the app can read (state-machine.js), so a round that downloaded every time doubled the Drive requests.
// A round whose every local entry is already in the file, within LOG_RESYNC_MS of the last round that succeeded, sends
// nothing. Entries other devices added reach this one at the first round after that. Kept in memory only: the first
// round after the page loads always runs.
const LOG_RESYNC_MS = 600_000;
/** @type {Set<string> | null} keys (JSON text) of the entries the file held after the last round that succeeded */
let _fileKeys = null;
let _fileKeysAt = 0;

/** @param {unknown[]} entries */
function _rememberFile(entries) {
  _fileKeys = new Set(entries.map((e) => JSON.stringify(e)));
  _fileKeysAt = Date.now();
}

// Two devices' first syncs at the same moment can each create a reading-log.json, and each then keeps to the one it
// cached. Drive sends no ETag in production, so nothing stops or reports that. The first round after the page loads
// therefore looks the file up even with an id cached, and when the lookup lists more than one it merges them into the
// one Drive created first (canonicalFile: every device picks the same one) and deletes the rest. Until that has gone
// through, every round looks up again.
let _lookedUp = false;

/**
 * The cached id of reading-log.json; null when there is none or storage refuses.
 * @returns {string | null}
 */
function cachedFileId() {
  try {
    return localStorage.getItem(LOG_FILE_CACHE_KEY);
  } catch {
    return null;
  }
}

// A refused write is ignored: the next sync looks the file up again.
/** @param {string} fileId */
function _cacheFileId(fileId) {
  try {
    localStorage.setItem(LOG_FILE_CACHE_KEY, fileId);
  } catch { /* ignored */ }
}

/** Forgets the cached id of reading-log.json, and what the last round saw in it. */
function clearFileCache() {
  _fileKeys = null;
  _fileKeysAt = 0;
  _lookedUp = false;
  try {
    localStorage.removeItem(LOG_FILE_CACHE_KEY);
  } catch { /* ignored */ }
}

/**
 * One round of matching the DB with reading-log.json. Never rejects. `status` is the HTTP status of the last request
 * (0 for a network failure, and for a failure on this device: the DB, or an exception, which is logged); 200 when there
 * was nothing to do. `createdId` is the id of the file this round made. `skipped` is true when the round sent nothing
 * because the file already holds every local entry and the last round that succeeded was less than LOG_RESYNC_MS ago.
 * @param {string} token
 * @returns {Promise<{ status: number, createdId?: string, uploaded: boolean, skipped?: boolean }>}
 */
async function syncFile(token) {
  try {
    return await _syncFile(token);
  } catch (err) {
    _logError("readingLogSyncFile", err);
    return { status: 0, uploaded: false };
  }
}

/** @param {string} token @returns {Promise<{ status: number, createdId?: string, uploaded: boolean, skipped?: boolean }>} */
async function _syncFile(token) {
  const T = window.syncTransport;
  const S = window.syncStoreV2;
  await importLegacy();
  const local = await all();

  const known = _fileKeys;
  if (known && Date.now() - _fileKeysAt < LOG_RESYNC_MS && local.every((e) => known.has(JSON.stringify(e)))) {
    return { status: 200, uploaded: false, skipped: true };
  }

  let fileId = cachedFileId();
  if (!fileId || !_lookedUp) {
    const found = await T.findSyncFileId(token, LOG_FILE_NAME);
    if (found.status < 200 || found.status >= 300) return { status: found.status, uploaded: false };
    if (found.fileIds.length > 1) return _mergeFiles(token, local, found.files);
    // An empty listing with an id cached: the download below tells whether the file is still there.
    fileId = found.fileId ?? fileId;
    _lookedUp = true;
  }

  if (!fileId) {
    const res = await T.uploadSyncFile(token, { schemaVersion: _LOG_SCHEMA, entries: local }, { name: LOG_FILE_NAME });
    if (!res.ok) return { status: res.status, uploaded: false };
    _rememberFile(local);
    if (!res.fileId) return { status: res.status, uploaded: true };
    _cacheFileId(res.fileId);
    return { status: res.status, createdId: res.fileId, uploaded: true };
  }

  const { doc, status = 0 } = await T.downloadSyncFile(token, fileId);
  if (status === 404) {
    clearFileCache();
    return { status, uploaded: false };
  }
  if (status < 200 || status >= 300) return { status, uploaded: false };
  // A file found by lookup is cached only once it has been read.
  _cacheFileId(fileId);

  const file = /** @type {{ schemaVersion?: unknown, entries?: unknown } | null} */ (
    typeof doc === "object" && doc !== null && !Array.isArray(doc) ? doc : null);
  const entries = Array.isArray(file?.entries) ? file.entries.filter(S.isLogEntry) : null;
  if (entries) {
    const have = new Set(local.map((e) => JSON.stringify(e)));
    const fresh = entries.filter((e) => !have.has(JSON.stringify(e)));
    // A DB that cannot take them now takes them at a later sync; what this device holds still goes up.
    try {
      await putMany(fresh);
    } catch (err) {
      _logError("readingLogSyncFilePut", err);
    }
  }
  // What the file holds now: another schema's entries are counted too, so local entries missing from it keep the
  // rounds running.
  _rememberFile(entries ?? []);
  // Another schema, or not a log document: left as it is.
  if (!entries || file?.schemaVersion !== _LOG_SCHEMA) return { status, uploaded: false };

  const remote = new Set(entries.map((e) => JSON.stringify(e)));
  if (local.every((e) => remote.has(JSON.stringify(e)))) return { status, uploaded: false };

  const merged = S.mergeLog(local, entries);
  const res = await T.uploadSyncFile(token, { schemaVersion: _LOG_SCHEMA, entries: merged }, { fileId });
  if (res.status === 404) clearFileCache();
  if (res.ok) _rememberFile(merged);
  return { status: res.status, uploaded: res.ok };
}

/** @param {string} a @param {string} b */
const _byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The file every device keeps of several: the one Drive created first, by its createdTime (the server's clock, never
 * this device's). When a file has no readable createdTime, or two were created at the same time, the smallest id in
 * plain string order decides (among them all when one lacks the time).
 * @param {{ id: string, createdTime: string | null }[]} files
 * @returns {string}
 */
function canonicalFile(files) {
  const timed = files.map((f) => ({ id: f.id, at: f.createdTime ? Date.parse(f.createdTime) : NaN }));
  if (timed.some((f) => Number.isNaN(f.at))) return [...files.map((f) => f.id)].sort(_byText)[0];
  timed.sort((a, b) => a.at - b.at || _byText(a.id, b.id));
  return timed[0].id;
}

/**
 * Several reading-log.json files: their entries and this device's go into the one Drive created first, and only once
 * that file holds them all are the others deleted. A file that is not a log document of this schema stops the merge:
 * what can be read goes into the DB, and nothing is uploaded or deleted.
 * @param {string} token
 * @param {ReadingLogEntry[]} local
 * @param {{ id: string, createdTime: string | null }[]} files
 * @returns {Promise<{ status: number, uploaded: boolean }>}
 */
async function _mergeFiles(token, local, files) {
  const T = window.syncTransport;
  const S = window.syncStoreV2;
  const canonical = canonicalFile(files);
  const sorted = [canonical, ...files.map((f) => f.id).filter((id) => id !== canonical).sort(_byText)];
  /** @type {unknown[]} */
  let remote = [];
  /** @type {unknown[]} */
  let canonicalEntries = [];
  /** @type {string[]} */
  const others = [];
  let blocked = false;
  let status = 200;
  for (const id of sorted) {
    const got = await T.downloadSyncFile(token, id);
    status = got.status ?? 0;
    if (status === 404 && id !== canonical) continue;   // already deleted, by another device
    if (status === 404) {
      clearFileCache();
      return { status, uploaded: false };
    }
    if (status < 200 || status >= 300) return { status, uploaded: false };
    if (id !== canonical) others.push(id);
    const doc = got.doc;
    const file = /** @type {{ schemaVersion?: unknown, entries?: unknown } | null} */ (
      typeof doc === "object" && doc !== null && !Array.isArray(doc) ? doc : null);
    const entries = Array.isArray(file?.entries) ? file.entries.filter(S.isLogEntry) : [];
    if (!Array.isArray(file?.entries) || file?.schemaVersion !== _LOG_SCHEMA) blocked = true;
    if (id === canonical) canonicalEntries = entries;
    remote = remote.concat(entries);
  }
  window.syncDebugLog?.log({ kind: "ACTION", event: "readingLogMergeFiles", files: sorted.length, blocked });

  const have = new Set(local.map((e) => JSON.stringify(e)));
  try {
    await putMany(remote.filter((e) => !have.has(JSON.stringify(e))));
  } catch (err) {
    _logError("readingLogSyncFilePut", err);
  }
  if (blocked) {
    window.syncDebugLog?.log({ kind: "ERROR", event: "readingLogMergeBlocked", files: sorted.length });
    return { status, uploaded: false };
  }

  const merged = S.mergeLog(local, remote);
  const inCanonical = new Set(canonicalEntries.map((e) => JSON.stringify(e)));
  let uploaded = false;
  if (!merged.every((e) => inCanonical.has(JSON.stringify(e)))) {
    const res = await T.uploadSyncFile(token, { schemaVersion: _LOG_SCHEMA, entries: merged }, { fileId: canonical });
    if (!res.ok) return { status: res.status, uploaded: false };
    uploaded = true;
    status = res.status;
  }
  _cacheFileId(canonical);

  let deletedAll = true;
  for (const id of others) {
    const res = await T.deleteSyncFile(token, id);
    if (!res.ok && res.status !== 404) {
      deletedAll = false;
      window.syncDebugLog?.log({ kind: "ERROR", event: "readingLogDeleteExtraFile", status: res.status });
    }
  }
  // A file left behind is found again by the next round's lookup; that round must not be skipped.
  if (deletedAll) {
    _lookedUp = true;
    _rememberFile(merged);
  }
  return { status, uploaded };
}

window.readingLog = {
  USER_DATA_DB, LOG_FILE_NAME, LOG_FILE_CACHE_KEY,
  add, putMany, all, importLegacy, syncFile, cachedFileId, clearFileCache, canonicalFile,
};

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
