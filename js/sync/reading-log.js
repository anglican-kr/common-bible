// @ts-check
// ── The read log in the user-data DB (5단계 계획 작업 2) ───────────────────────────────────────────────────────────
// ADR-078 §4, §6 1단계. Every counted read ("one entry", ReadingLogEntry) is a record of the user-data DB:
//
//   db "bible-user-data" v1
//     "reading-log"  key = JSON.stringify(entry) → value = the entry
//     "meta"         key "db" → this DB's id (해석 6)
//     "uploaded"     empty here; 3단계 writes it (해석 10)
//
// The key is the entry's JSON text, so an entry put twice is kept once, as the merge keeps one of an identical pair
// (store-v2 mergeLog), whichever tab put it (해석 11). No auto keys, indexes or cursors. Nothing here deletes the DB.
//
// The old field (`reading.log` in the sync doc) is not cleared (해석 1). A new entry is saved there first, with its
// chapter count, and moveEntry takes it out once the DB has it (해석 2). snapshot, at every sync cycle, puts the old
// field's entries the DB lacks in the same transaction that reads the DB id and every entry (해석 3); there is no
// "moved" mark. This module sends nothing to Drive: the cycle builds the read-log files from snapshot's entries.
//
// The DB id tells the cycle whether what it noted about the read-log files was noted against this DB: an emptied DB
// gets a new id at its next snapshot (해석 6).
//
// Opened through globalThis.bibleIdb (js/idb.js, ADR-015 D3): each operation opens its own connection.
//
// The body is a function scope: the unit harness loads this file next to store-v2.js in one vm context as a classic
// script, where top-level names would collide. The other modules are read at call time through window.

/** @typedef {import("../types.js").ReadingLogEntry} ReadingLogEntry */
/** @typedef {import("../types.js").IdbSpec} IdbSpec */

(function () {
  const LOG_STORE = "reading-log";
  const META_STORE = "meta";
  const UPLOADED_STORE = "uploaded";
  const DB_ID_KEY = "db";

  // Version 1 makes 3단계's store too: a later build that raised the version could not be rolled back to this one
  // (VersionError, 해석 10).
  /** @type {IdbSpec} */
  const USER_DATA_DB = {
    name: "bible-user-data",
    version: 1,
    upgrade(db) {
      for (const name of [LOG_STORE, META_STORE, UPLOADED_STORE]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    },
  };

  // Random from crypto, as every other id this app makes (drive-book.js, refresh-store.js). Not a secret; never logged.
  const newDbId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

  /** @param {unknown} err @returns {string} */
  const errorName = (err) => {
    const name = /** @type {{ name?: unknown } | null | undefined} */ (err)?.name;
    return typeof name === "string" && name ? name : "Error";
  };

  /** The page has IndexedDB at all (해석 7): without it the cycle and countVisit keep the log in the old field. */
  function hasIndexedDB() {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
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
    await globalThis.bibleIdb.withStore(USER_DATA_DB, LOG_STORE, "readwrite", async (store) => {
      for (const entry of valid) store.put(entry, JSON.stringify(entry));
    });
  }

  // LOG_DB_FAIL at "move" is logged once until a move goes through again: a failing DB fails at every chapter counted.
  let moveFailLogged = false;

  /**
   * Moves a new entry from the old field into the DB (해석 2): put, wait for the commit, then take it out of the old
   * field. true when the DB has it and the old field no longer does. When the DB fails the entry stays in the old field
   * and the next snapshot takes it. Never rejects. A page with no indexedDB does nothing.
   * @param {ReadingLogEntry} entry
   * @returns {Promise<boolean>}
   */
  async function moveEntry(entry) {
    if (!hasIndexedDB()) return false;
    const S = window.syncStoreV2;
    if (!S.isLogEntry(entry)) return false;
    try {
      await putMany([entry]);
    } catch (err) {
      if (!moveFailLogged) {
        moveFailLogged = true;
        // The error's name only: never the entry, the device id or the DB id (ADR-077 §5).
        window.syncDebugLog?.log({ kind: "ERROR", event: "LOG_DB_FAIL", at: "move", reason: errorName(err) });
      }
      return false;
    }
    moveFailLogged = false;
    // null: not in the old field (another tab took it out already). A refused save leaves it in both; the key keeps
    // the DB at one copy, and the next move or snapshot changes nothing.
    const outcome = S.dropLogEntry(entry);
    return outcome === null || outcome === "saved";
  }

  /**
   * One read-write transaction on "reading-log" and "meta" (해석 3, 6): reads the DB id (made when there is none), puts
   * the well-formed entries of `legacy` (the old field) the DB lacks, and reads every entry. Entries are in the merge's
   * order; a record that is no entry is left out. Rejects when the DB cannot be opened or the transaction does not
   * commit.
   * @param {unknown} legacy
   * @returns {Promise<{ id: string, entries: ReadingLogEntry[] }>}
   */
  function snapshot(legacy) {
    return snapshotIn(USER_DATA_DB, legacy);
  }

  /**
   * snapshot's body on the DB `spec` names. Only the dev 「드라이브 확인」 (js/app/drive-check.js) passes another spec: a
   * scratch DB of USER_DATA_DB's schema, to time this very code on a device (5단계 계획 「먼저 확인할 것」 1).
   * @param {IdbSpec} spec
   * @param {unknown} legacy
   * @returns {Promise<{ id: string, entries: ReadingLogEntry[] }>}
   */
  function snapshotIn(spec, legacy) {
    const I = globalThis.bibleIdb, S = window.syncStoreV2;
    return I.withDB(spec, async (db) => {
      const tx = db.transaction([LOG_STORE, META_STORE], "readwrite");
      const committed = I.done(tx);
      // A request's own error is the one to report; a commit failure after them is still thrown below.
      committed.catch(() => {});
      /** @type {{ id: string, entries: ReadingLogEntry[] }} */
      let result;
      try {
        const meta = tx.objectStore(META_STORE);
        const log = tx.objectStore(LOG_STORE);
        // Read and made in this one transaction: two tabs' first snapshots get one id (해석 11).
        const [stored, values] = await Promise.all([I.request(meta.get(DB_ID_KEY)), I.request(log.getAll())]);
        let id = typeof stored === "string" && stored ? stored : null;
        if (!id) {
          id = newDbId();
          meta.put(id, DB_ID_KEY);
        }
        const held = new Set((Array.isArray(values) ? values : []).filter(S.isLogEntry).map((e) => JSON.stringify(e)));
        const missing = S.mergeLog(legacy, []).filter((e) => !held.has(JSON.stringify(e)));
        for (const entry of missing) log.put(entry, JSON.stringify(entry));
        result = { id, entries: S.mergeLog(values, missing) };
      } catch (err) {
        // Do not commit a new id or entries when a request failed. Throws when the transaction has already finished.
        try { tx.abort(); } catch { /* already finished */ }
        throw err;
      }
      await committed;
      return result;
    });
  }

  /**
   * Every entry, read-only, in the merge's order; a record that is no entry is left out. Rejects when the DB cannot be
   * read. For the tests and ADR-078 2단계.
   * @returns {Promise<ReadingLogEntry[]>}
   */
  async function all() {
    const I = globalThis.bibleIdb;
    const values = await I.withStore(USER_DATA_DB, LOG_STORE, "readonly", (store) => I.request(store.getAll()));
    return window.syncStoreV2.mergeLog(values, []);
  }

  window.readingLog = { USER_DATA_DB, putMany, moveEntry, snapshot, all, hasIndexedDB, _snapshotIn: snapshotIn };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
