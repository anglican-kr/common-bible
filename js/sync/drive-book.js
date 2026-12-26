// @ts-check
// ── What this device noted about the account's Drive files (2단계 계획 작업 4) ─────────────────────────────────────────
// One record, "bible-drive-files" (해석 3), read and written by the sync cycle inside the sync lock:
//
//   {v: 2, gen, account, deviceId, firstConnected,
//    logDbId: string | null   the user-data DB the read-log notes below were taken against (5단계 계획 해석 6)
//    own:    {[name]: {id, version, md5, sent?, sending?, deleteRequested?, placeOff?, writtenAt?}}  this device's files
//    others: {[file id]: {name, md5, skipped?, deleteRequested?}}                        other files read (해석 9, 4단계 해석 4)
//    base:   {[name]: dataHash of what was last merged or sent}                          (해석 1)
//    forced: [name]   this device's files to upload whatever the hashes say                (해석 1)
//    listed: [file id]}
//
// - v 2 from the 5단계 on (해석 8). An earlier build reads only v 1, so it takes this record for an empty book and reads
//   every file again, its own too: its files are built from the legacy field and must not trust notes on files built
//   from the DB. A v 1 record (an earlier build's) still reads, with logDbId null; the cycle then drops its read-log
//   notes (해석 6). A logDbId that is neither a string nor null makes the record damaged.
// - A record of another account or device id reads as an empty book: switching accounts or renewing the device id
//   needs no clearing. An empty book forces nothing; a file with no own[name] uploads anyway (해석 1, the cycle's rule).
// - gen is drawn when a book is made. save writes only over the record the book was loaded with (the same gen, or none
//   when there was none), so a cycle cannot write back a record another tab's load dropped (해석 2).
// - Disconnecting keeps the record (ADR-081 §5).
//
// At load, once, before any app code saves: the record is dropped when the doc is not the one saveLocal last wrote
// (store-v2.js docHashMatches, 해석 2; it takes the "s2:" of 2.3.20 on and this build's "s5:", 5단계 계획 해석 9), and the stage-1 keys the per-device files replace are removed (전체 제약).
//
// The body is a function scope: the unit harness loads this file next to store-v2.js in one vm context as a classic
// script, where top-level names of the files would collide. accounts.js loads after this file: syncAccounts is read
// when saving.

/** @typedef {import("../types.js").FilesBook} FilesBook */

(function () {
  const KEY = "bible-drive-files";
  const RETIRED_KEYS = [
    "bible-drive-cache-file-id", "bible-drive-cache-file-name", "bible-drive-cache-etag",
    "bible-drive-cache-synced-hash", "bible-drive-cache-synced-u", "bible-drive-base-ids", "bible-drive-sync-updated",
  ];

  /** @param {unknown} x @returns {x is Record<string, unknown>} */
  const isRecord = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  /** @param {unknown} x @returns {x is string[]} */
  const isStrings = (x) => Array.isArray(x) && x.every((s) => typeof s === "string");
  /** @param {unknown} x @param {(v: unknown) => boolean} ok */
  const isMapOf = (x, ok) => isRecord(x) && Object.values(x).every(ok);

  // Random enough to tell two records apart; not a secret.
  // Random from crypto, as every other id this app makes (refresh-store.js, transport.js).
  const newGen = () => Date.now().toString(36) + "-"
    + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");

  /** @returns {string | null} */
  function readRaw() {
    try { return localStorage.getItem(KEY); } catch { return null; }
  }

  /** @param {string | null} raw @returns {unknown} */
  function parse(raw) {
    if (raw === null) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }

  // The gen of a stored value; null when there is none or it is not a record's.
  /** @param {unknown} v @returns {string | null} */
  function genOf(v) {
    return isRecord(v) && typeof v.gen === "string" && v.gen !== "" ? v.gen : null;
  }

  // v 1 (an earlier build's; its logDbId is not read) or v 2 with a logDbId string or null (해석 8).
  /** @param {unknown} v @returns {boolean} */
  function wellFormed(v) {
    return isRecord(v) && (v.v === 1 || (v.v === 2 && (v.logDbId === null || typeof v.logDbId === "string"))) &&
      genOf(v) !== null &&
      typeof v.account === "string" && typeof v.deviceId === "string" &&
      (v.firstConnected === null || v.firstConnected === undefined || typeof v.firstConnected === "string") &&
      isMapOf(v.own, isRecord) && isMapOf(v.others, isRecord) &&
      isMapOf(v.base, (h) => typeof h === "string") &&
      isStrings(v.forced) && isStrings(v.listed);
  }

  /**
   * The record of `account` and `deviceId`; an empty book when the key is missing or damaged, or holds another
   * account's or device id's record.
   * @param {string} account @param {string} deviceId @returns {FilesBook}
   */
  function load(account, deviceId) {
    const stored = parse(readRaw());
    const loadedGen = genOf(stored);
    if (wellFormed(stored) && isRecord(stored) && stored.account === account && stored.deviceId === deviceId) {
      const r = /** @type {any} */ (stored);
      return {
        v: 2, gen: r.gen, account, deviceId,
        firstConnected: typeof r.firstConnected === "string" ? r.firstConnected : null,
        logDbId: r.v === 2 ? r.logDbId : null,
        own: r.own, others: r.others, base: r.base, forced: r.forced, listed: r.listed,
        loadedGen,
      };
    }
    return {
      v: 2, gen: newGen(), account, deviceId, firstConnected: null, logDbId: null,
      own: {}, others: {}, base: {}, forced: [], listed: [],
      loadedGen,
    };
  }

  /**
   * Writes `book` over the record it was loaded with. "failed" on a page that may not write the account's data, when the
   * stored record is no longer that one, or when storage refuses for another reason than its quota; "full" when the
   * browser refused it for its quota (QuotaExceededError, as store-v2.js saveLocal), so the cycle can say so.
   * @param {FilesBook} book @returns {import("../types.js").SaveOutcome}
   */
  function saveOutcome(book) {
    const accounts = window.syncAccounts;
    if (accounts && !accounts.writable()) return "failed";
    if (genOf(parse(readRaw())) !== book.loadedGen) return "failed";
    const { v, gen, account, deviceId, firstConnected, logDbId, own, others, base, forced, listed } = book;
    try {
      localStorage.setItem(KEY, JSON.stringify({ v, gen, account, deviceId, firstConnected, logDbId, own, others, base, forced, listed }));
    } catch (err) {
      return /** @type {{ name?: unknown } | null} */ (err)?.name === "QuotaExceededError" ? "full" : "failed";
    }
    book.loadedGen = gen;
    return "saved";
  }

  /** saveOutcome as true when saved. @param {FilesBook} book @returns {boolean} */
  const save = (book) => saveOutcome(book) === "saved";

  // ── At load ─────────────────────────────────────────────────────────────────
  // Any error in the check drops the record too: kept, it could name files the doc no longer matches (the safe side is
  // to read every file again).
  let docMatches = false;
  try { docMatches = window.syncStoreV2.docHashMatches(); } catch {}
  if (!docMatches) {
    try { localStorage.removeItem(KEY); } catch {}
  }
  for (const k of RETIRED_KEYS) {
    try { localStorage.removeItem(k); } catch {}
  }

  window.syncDriveBook = { KEY, load, save, saveOutcome };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
