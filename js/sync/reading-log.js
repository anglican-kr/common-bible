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
// still carries it. This module only copies it into the DB (importLegacy, idempotent through the key), when it loads and
// at every sync round, all of it unless it is the same as at the last import on this page. There is no "moved" mark to
// go wrong (known-issues §34). A new entry goes into the old slot only when the DB cannot take it, so no read is lost
// where IndexedDB is out of reach; the next import brings it in.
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

// ── One Drive file per device ────────────────────────────────────────────────
// docs/design/verse-reading-progress.md §7 「드라이브의 기기마다의 파일」. Each device writes only its own appDataFolder file,
// reading-log-<deviceId>.json (the sync store's device id; dev-reading-log-<deviceId>.json off production, like
// dev-sync.json), and reads every other device's. Drive in production sends
// no ETag, so a file several devices write can lose writes; a file with one writer cannot. The sync state machine calls
// syncFile after each bookmark sync that succeeds. A failure ends this round only: the next round starts from the top.

const LOG_FILE_PREFIX = "reading-log-";
const _LOG_SCHEMA = 1;

// A sync cycle runs 300 ms after every local change (the reading position on every scroll stop among them). A round
// with nothing to add to the own file, within LOG_RESYNC_MS of the last round that went through, sends nothing; entries
// other devices added reach this one at the first round after that. Kept in memory: the first round after the page
// loads always lists.
const LOG_RESYNC_MS = 600_000;
let _listedAt = 0;
/** @type {Map<string, Set<string>>} another device's file id → the keys (JSON text) of its entries as last read */
const _others = new Map();
/** @type {ReadingLogEntry[] | null} the entries the own file holds, as last read or written */
let _ownEntries = null;
/** @type {string | null} the own file's "<id> <version>" as last read */
let _ownVersion = null;

// Files pile up with every new device and reinstall, so an app start does not download the unchanged ones again.
// LOG_VERSIONS_KEY keeps { versions: {fileId: version}, entries: digest }: the version of each other device's file whose
// entries the DB took, and a digest of the entries the DB held at the end of the last round that went through, when
// every one of them was in some file. An app start knows only the versions, not which entries each file holds, so it
// trusts them only when the DB holds those same entries: then every entry it holds is in some file already. Otherwise
// (a new entry not yet sent, a DB that lost entries) every file is read again.
const LOG_VERSIONS_KEY = "bible-drive-log-versions";
/** @type {Map<string, string>} another device's file id → the version whose entries the DB took */
const _versions = new Map();
/** @type {string | null} the stored digest, until the first round has compared it with the DB */
let _storedDigest = null;
/** @type {Set<string>} keys of the entries known, at the first round after load, to be in some file */
let _covered = new Set();

function _loadVersions() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOG_VERSIONS_KEY) ?? "null");
    const versions = saved?.versions;
    if (typeof versions !== "object" || versions === null || Array.isArray(versions)) return;
    for (const [id, v] of Object.entries(versions)) if (typeof v === "string") _versions.set(id, v);
    if (typeof saved.entries === "string") _storedDigest = saved.entries;
  } catch { /* unreadable: every file is read again */ }
}
_loadVersions();

/** @param {string} a @param {string} b */
const _byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The entry count and a 32-bit FNV-1a hash of the entries' keys in text order: the same set gives the same digest.
 * @param {Set<string>} keys
 */
function _digest(keys) {
  let h = 0x811c9dc5;
  for (const key of [...keys].sort(_byText)) {
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
    h = Math.imul(h ^ 10, 0x01000193);
  }
  return `${keys.size}:${(h >>> 0).toString(16)}`;
}

// A refused write is ignored: the next start reads every file again.
/** @param {string | null} entries */
function _saveVersions(entries) {
  try {
    localStorage.setItem(LOG_VERSIONS_KEY, JSON.stringify({ versions: Object.fromEntries(_versions), entries }));
  } catch { /* ignored */ }
}

/** Forgets every file and version this page knows (sign-out, another account, the files deleted). */
function clearFileCache() {
  _listedAt = 0;
  _versions.clear();
  _others.clear();
  _ownEntries = null;
  _ownVersion = null;
  _storedDigest = null;
  _covered = new Set();
  try {
    localStorage.removeItem(LOG_VERSIONS_KEY);
  } catch { /* ignored */ }
}

/** @param {unknown[]} entries */
const _keys = (entries) => new Set(entries.map((e) => JSON.stringify(e)));

/**
 * The entries the own file lacks: those of `local` that are neither in it nor in another device's file as last read
 * (nor, after an app start, known then to be in some file).
 * @param {ReadingLogEntry[]} local
 * @param {Set<string>} own
 */
function _missing(local, own) {
  return local.filter((e) => {
    const key = JSON.stringify(e);
    return !own.has(key) && !_covered.has(key) && ![..._others.values()].some((keys) => keys.has(key));
  });
}

/**
 * One round of matching the DB with the Drive files. Never rejects. `status` is the HTTP status of the first request
 * that failed (0 for a network failure, and for a failure on this device: the DB, or an exception, which is logged),
 * else 200. `createdId` is the id of the file this round made. `skipped` is
 * true when the round sent nothing (LOG_RESYNC_MS).
 * @param {string} token
 * @returns {Promise<{ status: number, createdId?: string, uploaded: boolean, skipped?: boolean }>}
 */
async function syncFile(token) {
  try {
    const result = await _syncFile(token);
    // A round that did not go through does not hold back the next.
    if (result.status < 200 || result.status >= 300) _listedAt = 0;
    return result;
  } catch (err) {
    _logError("readingLogSyncFile", err);
    _listedAt = 0;
    return { status: 0, uploaded: false };
  }
}

/**
 * The log entries of a downloaded document of this schema; null for another schema or a document that is not a log.
 * @param {unknown} doc
 * @returns {ReadingLogEntry[] | null}
 */
function _readDoc(doc) {
  const file = /** @type {{ schemaVersion?: unknown, entries?: unknown } | null} */ (
    typeof doc === "object" && doc !== null && !Array.isArray(doc) ? doc : null);
  if (file?.schemaVersion !== _LOG_SCHEMA || !Array.isArray(file.entries)) return null;
  return file.entries.filter(window.syncStoreV2.isLogEntry);
}

/**
 * Of several files of the own name, the one to keep: the one Drive created first, by its createdTime (the server's
 * clock, never this device's); the smallest id in plain string order when a time is missing or two are the same.
 * @param {import("../types.js").DriveListedFile[]} files
 */
function _keepFirst(files) {
  const at = (/** @type {import("../types.js").DriveListedFile} */ f) => (f.createdTime ? Date.parse(f.createdTime) : NaN);
  const timed = files.every((f) => !Number.isNaN(at(f)));
  return [...files].sort((a, b) => (timed ? at(a) - at(b) : 0) || _byText(a.id, b.id));
}

/**
 * Downloads a file and puts its entries in the DB. `entries` is null for a failed download (`status`) or a file of
 * another schema (status 2xx, logged once per version); such a file is never written. `stored` is false when the DB did
 * not take the entries (logged): the caller then does not remember the version, so a later round reads the file again.
 * @param {string} token
 * @param {import("../types.js").DriveListedFile} file
 * @returns {Promise<{ status: number, entries: ReadingLogEntry[] | null, stored: boolean }>}
 */
async function _read(token, file) {
  const got = await window.syncTransport.downloadSyncFile(token, file.id);
  const status = got.status ?? 0;
  if (status < 200 || status >= 300) return { status, entries: null, stored: false };
  const entries = _readDoc(got.doc);
  if (!entries) {
    window.syncDebugLog?.log({ kind: "ERROR", event: "readingLogForeignFile", status });
    return { status, entries: null, stored: true };
  }
  try {
    await putMany(entries);
    return { status, entries, stored: true };
  } catch (err) {
    _logError("readingLogSyncFilePut", err);
    return { status, entries, stored: false };
  }
}

/** @param {string} token @returns {Promise<{ status: number, createdId?: string, uploaded: boolean, skipped?: boolean }>} */
async function _syncFile(token) {
  const T = window.syncTransport;
  const S = window.syncStoreV2;
  await importLegacy();
  const local = await all();

  if (_listedAt && Date.now() - _listedAt < LOG_RESYNC_MS && _ownEntries && !_missing(local, _keys(_ownEntries)).length) {
    return { status: 200, uploaded: false, skipped: true };
  }

  // "dev-reading-log-" off production (transport.js _driveFilePrefix): a dev page leaves production's files alone.
  const prefix = T.driveFilePrefix() + LOG_FILE_PREFIX;
  const listed = await T.listFiles(token, prefix);
  if (listed.status < 200 || listed.status >= 300) return { status: listed.status, uploaded: false };
  const ownName = `${prefix}${S.getDeviceId()}.json`;
  const files = listed.files.filter((f) => f.name.endsWith(".json"));
  /** @type {number | null} the first failure of this round */
  let failed = null;
  const others = files.filter((f) => f.name !== ownName);
  // The keys of the entries the DB holds once this round is through: `local` and what it put from the files.
  const held = _keys(local);
  /** @param {ReadingLogEntry[] | null} entries @param {boolean} stored */
  const took = (entries, stored) => { if (stored) for (const e of entries ?? []) held.add(JSON.stringify(e)); };

  // The first round after load: the stored versions hold only if the DB still holds every entry it held then.
  if (_storedDigest !== null) _covered = _storedDigest === _digest(_keys(local)) ? _keys(local) : new Set();
  if (_storedDigest !== null && !_covered.size) _versions.clear();
  _storedDigest = null;
  // A file no longer listed is forgotten, so its entries go into the own file. Which entries a file known only by its
  // stored version held is not known, so then every file is read again.
  const gone = [..._versions.keys(), ..._others.keys()].filter((id) => !others.some((f) => f.id === id));
  if (gone.length) {
    for (const id of gone) _others.delete(id);
    for (const id of _versions.keys()) if (!_others.has(id)) _versions.delete(id);
    _covered = new Set();
    _saveVersions(null);
  }

  // Other devices' files: read when their version is new. One that cannot be read now keeps what was read of it before
  // (files only grow).
  for (const file of others) {
    if (file.version !== null && _versions.get(file.id) === file.version) continue;
    const { status, entries, stored } = await _read(token, file);
    if (status < 200 || status >= 300) {
      failed ??= status;
      continue;
    }
    _others.set(file.id, _keys(entries ?? []));
    took(entries, stored);
    if (stored && file.version !== null) {
      _versions.set(file.id, file.version);
      _saveVersions(null);
    }
  }

  // The own file: read first unless this page knows its version (another tab of this device or a restored backup may
  // have written it). Of several with the own name (two tabs' first rounds) the first created is kept.
  const [keep, ...extra] = _keepFirst(files.filter((f) => f.name === ownName));
  if (!keep || _ownVersion !== `${keep.id} ${keep.version}` || keep.version === null) _ownEntries = keep ? null : [];
  /** @type {ReadingLogEntry[]} */
  let ownFiles = [];
  for (const file of keep ? [keep, ...extra] : []) {
    if (file === keep && _ownEntries) {
      ownFiles = ownFiles.concat(_ownEntries);
      continue;
    }
    const { status, entries, stored } = await _read(token, file);
    if (status < 200 || status >= 300) return { status: failed ?? status, uploaded: false };
    // Another schema: nothing of this device's goes into it, and no other file is made under its name.
    if (!entries) return { status: failed ?? status, uploaded: false };
    ownFiles = ownFiles.concat(entries);
    took(entries, stored);
    if (file !== keep) continue;
    _ownEntries = entries;
    _ownVersion = stored ? `${file.id} ${file.version}` : null;
  }

  // The own file is only added to: what the own-name files hold, and the DB's entries that no file holds.
  const body = S.mergeLog(ownFiles, _missing(local, _keys(ownFiles)));
  const inKeep = _keys(_ownEntries ?? []);
  let uploaded = false;
  /** @type {string | undefined} */
  let createdId;
  if (body.some((e) => !inKeep.has(JSON.stringify(e)))) {
    const doc = { schemaVersion: _LOG_SCHEMA, deviceId: S.getDeviceId(), entries: body };
    // The upload's new version is not known here: the next listing shows a version this page has not read, and the round
    // after reads the file once.
    const put = await T.uploadSyncFile(token, doc, keep ? { fileId: keep.id } : { name: ownName });
    if (!put.ok) return { status: failed ?? put.status, uploaded: false };
    uploaded = true;
    if (!keep) createdId = put.fileId;
    _ownEntries = body;
  }

  // The other own-name files, once the kept one holds their entries. Only own-name files are ever deleted.
  for (const file of extra) {
    const res = await T.deleteSyncFile(token, file.id);
    if (!res.ok && res.status !== 404) {
      window.syncDebugLog?.log({ kind: "ERROR", event: "readingLogDeleteExtraFile", status: res.status });
      failed ??= res.status;
    }
  }
  if (failed === null) _saveVersions(_digest(held));   // every entry the DB holds is in some file now
  _listedAt = Date.now();   // a failure (status) clears it again in syncFile
  return { status: failed ?? 200, ...(createdId ? { createdId } : {}), uploaded };
}

window.readingLog = {
  USER_DATA_DB, LOG_FILE_PREFIX, LOG_VERSIONS_KEY,
  add, putMany, all, importLegacy, syncFile, clearFileCache,
};

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
