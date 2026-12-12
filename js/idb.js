// @ts-check
// ── IndexedDB plumbing shared by every module that keeps data in IndexedDB ────
// ADR-015 D3, known-issues §114. Classic script: sw.js loads it with importScripts
// before audio-cache.js, and the page loads it with <script defer> before the
// modules that use it (refresh-store, audio-cache, manifest-sync, reading-log).
// They read globalThis.bibleIdb when they run an operation, not when they load,
// except reading-log.js: it opens the user-data DB as it loads (the import of
// the old slot), so it relies on the script order, idb.js (defer) before the
// module scripts.
//
// Rules every DB follows:
//   - Each operation opens its own connection and closes it when done
//     (withDB). Connections are cheap; one held open across async work keeps a
//     schema upgrade in another tab or the service worker waiting.
//   - A connection closes itself when a version change is requested elsewhere
//     (onversionchange), so an upgrade waits at most for the transactions already
//     running. An operation that starts another transaction on that connection
//     afterwards fails (InvalidStateError), as a failed operation.
//   - An open that the browser has not answered (nor started upgrading) within
//     OPEN_WAIT_MS gives up: open() rejects, so the operation fails instead of
//     waiting with no end. Apps before this module did not close on a version
//     change, and the manifest module never closed: a tab still running one
//     holds an upgrade until that tab closes (onblocked). The browser serves
//     the opens of one DB in order, so every later open of that DB, in any tab
//     or the service worker, waits behind it with no blocked event: the wait
//     is timed from the call, not from onblocked. The browser keeps the request
//     that gave up; until it is served, later opens of that DB in the same
//     context fail at once. When it opens, the connection is closed at once.
//     Only time the page could run counts: when the page was hidden during the
//     wait (an app sent to the background, a hidden tab) or the timer ran more
//     than STALL_MS late (a suspended app, a busy main thread), the browser's
//     answer may be queued behind the timer, so open() waits another round.
//   - A write counts as saved when its transaction completes, not when its
//     request succeeds: a transaction can still abort while committing (the
//     disk is full). withStore() and done() wait for that.
//   - The owner of a DB describes it once: name, version, and an upgrade
//     function that creates or migrates its stores from the old version, through
//     the version change transaction it is given.
//
// Public surface attached to globalThis.bibleIdb:
//   open(spec)          — open (and upgrade) the DB; the caller closes it
//   withDB(spec, fn)    — open, run fn(db), close even when fn throws
//   withStore(spec, store, mode, fn)
//                       — one transaction on one store: fn(objectStore), then wait
//                         for the transaction to complete; resolves with fn's value.
//                         When fn rejects, the transaction is aborted if it is still
//                         running (fn that awaited non-IndexedDB work may find it committed).
//   request(req)        — an IDBRequest as a promise
//   done(tx)            — resolves when the transaction commits, rejects on error or abort

(function () {
  /** @typedef {import("./types.js").IdbSpec} IdbSpec */

  // How long open() waits for the browser to answer or to start the upgrade.
  // A plain open answers within milliseconds; only an open held by a
  // connection that does not close (an older app's manifest module), or queued
  // behind one, waits longer. Generous: when the sign-in module cannot open its
  // DB, sync stops until the user connects to Google again.
  const OPEN_WAIT_MS = 10000;

  // A timer that runs this much after its time means the page did not run in
  // between. Chromium runs such a timer before an IndexedDB answer that
  // arrived meanwhile (2026-12-07, a main thread held past the limit).
  const STALL_MS = 1000;

  /** @type {Set<string>} DBs whose open gave up here and is still queued in the browser */
  const stuck = new Set();

  /** @param {IdbSpec} spec @param {string} why */
  const timeoutError = (spec, why) => new DOMException(`${spec.name} v${spec.version}: ${why}`, "TimeoutError");

  /**
   * @param {IdbSpec} spec
   * @returns {Promise<IDBDatabase>}
   */
  function open(spec) {
    // A new open would queue behind the one that gave up.
    if (stuck.has(spec.name)) return Promise.reject(timeoutError(spec, "an earlier open is still waiting"));
    return new Promise((resolve, reject) => {
      let settled = false;
      let gaveUp = false;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      // The page's document; the service worker has none and keeps time by the clock alone.
      const doc = globalThis.document;
      let armedAt = 0;
      let hiddenMeanwhile = false;
      const onVisibility = () => { if (doc?.visibilityState === "hidden") hiddenMeanwhile = true; };
      /** @param {() => void} fn @returns {boolean} false when already settled */
      const settle = (fn) => {
        if (settled) return false;
        settled = true;
        clearTimeout(timer);
        doc?.removeEventListener("visibilitychange", onVisibility);
        fn();
        return true;
      };
      const served = () => { if (gaveUp) stuck.delete(spec.name); };
      const expire = () => {
        // The page did not run for part of the wait: another round. A page
        // that stays hidden keeps waiting until it is shown.
        if (hiddenMeanwhile || Date.now() - armedAt > OPEN_WAIT_MS + STALL_MS) {
          arm();
          return;
        }
        settle(() => {
          gaveUp = true;
          stuck.add(spec.name);
          reject(timeoutError(spec, `no answer in ${OPEN_WAIT_MS} ms (a connection did not close for an upgrade)`));
        });
      };
      const arm = () => {
        armedAt = Date.now();
        hiddenMeanwhile = doc?.visibilityState === "hidden";
        timer = setTimeout(expire, OPEN_WAIT_MS);
      };
      // Created before the timer and the listener: if open() throws, nothing is left waiting.
      const req = indexedDB.open(spec.name, spec.version);
      doc?.addEventListener("visibilitychange", onVisibility);
      arm();
      req.onerror = () => { served(); settle(() => reject(req.error)); };
      // An exception here aborts the upgrade; the request then fails with
      // onerror, so the caller sees the rejection. The upgrade gets the version
      // change transaction: db.transaction() throws while it runs, so a store
      // that already exists (createIndex, moving records) is reached through it.
      req.onupgradeneeded = (event) => {
        // No connection holds the DB any more; a long migration is not a wait.
        clearTimeout(timer);
        spec.upgrade(req.result, event.oldVersion || 0, /** @type {IDBTransaction} */ (req.transaction));
      };
      req.onsuccess = () => {
        served();
        const db = req.result;
        db.onversionchange = () => db.close();
        // Opened after open() gave up waiting: nobody will use or close it.
        if (!settle(() => resolve(db))) db.close();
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
   * @param {IdbSpec} spec
   * @param {string} storeName
   * @param {IDBTransactionMode} mode
   * @param {(store: IDBObjectStore) => Promise<T>} fn
   * @returns {Promise<T>}
   */
  function withStore(spec, storeName, mode, fn) {
    return withDB(spec, async (db) => {
      const tx = db.transaction(storeName, mode);
      const committed = done(tx);
      // fn's own error is the one to report; a commit failure after fn
      // succeeded is still thrown below.
      committed.catch(() => {});
      let result;
      try {
        result = await fn(tx.objectStore(storeName));
      } catch (err) {
        // Do not commit the writes fn made before it failed. Throws when the
        // transaction has already finished (a failed request aborted it).
        try { tx.abort(); } catch { /* already finished */ }
        throw err;
      }
      await committed;
      return result;
    });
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
      // from the request. tx.abort() aborts with no error at all. A request
      // error its own handler cancelled (preventDefault) does not abort the
      // transaction, so it does not fail it either.
      tx.onerror = (event) => {
        if (event.defaultPrevented) return;
        reject(/** @type {IDBRequest | null} */ (event.target)?.error ?? tx.error ?? aborted());
      };
      tx.onabort = () => reject(tx.error ?? aborted());
    });
  }

  // Attach to globalThis (works in window, ServiceWorkerGlobalScope, vm context).
  globalThis.bibleIdb = { open, withDB, withStore, request, done };
})();
