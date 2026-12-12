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
    S.appendLegacyLog(entry);
    return false;
  }
}

/**
 * Copies the old slot into the DB. The old slot is left as it is. A failure is logged, not thrown: the next import
 * tries again.
 * @returns {Promise<void>}
 */
async function importLegacy() {
  try {
    await putMany(window.syncStoreV2.loadReading().log ?? []);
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

window.readingLog = { USER_DATA_DB, add, putMany, all, importLegacy };

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
