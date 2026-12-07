// @ts-check
// ── IndexedDB plumbing shared by every module that keeps data in IndexedDB ────
// ADR-015 D3, known-issues §114. Classic script: sw.js loads it with importScripts
// before audio-cache.js, and the page loads it with <script defer> before the
// modules that use it (refresh-store, audio-cache, manifest-sync). They read
// globalThis.bibleIdb when they run an operation, not when they load.
//
// Rules every DB follows:
//   - Each operation opens its own connection and closes it when done
//     (withDB). Connections are cheap; one held open across async work keeps a
//     schema upgrade in another tab or the service worker waiting.
//   - A connection closes itself when a version change is requested elsewhere
//     (onversionchange), so an upgrade waits at most for the transactions already
//     running. An operation that starts another transaction on that connection
//     afterwards fails (InvalidStateError), as a failed operation. The upgrade
//     request itself waits (onblocked) until those close.
//     Apps before this module did not close on a version change, and the
//     manifest module never closed: a tab still running one can hold an upgrade
//     until that tab closes.
//   - The owner of a DB describes it once: name, version, and an upgrade
//     function that creates or migrates its stores from the old version, through
//     the version change transaction it is given.
//
// Public surface attached to globalThis.bibleIdb:
//   open(spec)          — open (and upgrade) the DB; the caller closes it
//   withDB(spec, fn)    — open, run fn(db), close even when fn throws
//   request(req)        — an IDBRequest as a promise
//   done(tx)            — resolves when the transaction commits, rejects on error or abort

(function () {
  /** @typedef {import("./types.js").IdbSpec} IdbSpec */

  /**
   * @param {IdbSpec} spec
   * @returns {Promise<IDBDatabase>}
   */
  function open(spec) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(spec.name, spec.version);
      req.onerror = () => reject(req.error);
      // An exception here aborts the upgrade; the request then fails with
      // onerror, so the caller sees the rejection. The upgrade gets the version
      // change transaction: db.transaction() throws while it runs, so a store
      // that already exists (createIndex, moving records) is reached through it.
      req.onupgradeneeded = (event) =>
        spec.upgrade(req.result, event.oldVersion || 0, /** @type {IDBTransaction} */ (req.transaction));
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
    });
  }

  /**
   * @template T
   * @param {IdbSpec} spec
   * @param {(db: IDBDatabase) => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async function withDB(spec, fn) {
    const db = await open(spec);
    try {
      return await fn(db);
    } finally {
      // Transactions already started still finish; close() only stops new ones.
      db.close();
    }
  }

  /**
   * @template T
   * @param {IDBRequest<T>} req
   * @returns {Promise<T>}
   */
  function request(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  /**
   * @param {IDBTransaction} tx
   * @returns {Promise<void>}
   */
  function done(tx) {
    const aborted = () => new DOMException("The transaction was aborted.", "AbortError");
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      // A failed request's error event reaches the transaction before the
      // transaction records the error (tx.error is still null then), so take it
      // from the request. tx.abort() aborts with no error at all.
      tx.onerror = (event) => reject(/** @type {IDBRequest | null} */ (event.target)?.error ?? tx.error ?? aborted());
      tx.onabort = () => reject(tx.error ?? aborted());
    });
  }

  // Attach to globalThis (works in window, ServiceWorkerGlobalScope, vm context).
  globalThis.bibleIdb = { open, withDB, request, done };
})();
