// @ts-check
// ── One sync cycle over the per-device files (2단계 계획 작업 5) ──────────────────────────────────────────────────
// The state machine holds the sync lock, settles the account and calls run(). run() dispatches nothing: it returns what
// happened (CycleOutcome) and the state machine turns that into its events (작업 6). The order (설계 「동기화 한 번의
// 차례」 2-8, 해석 1, 5-10):
//
//   1. List appDataFolder, every page. A failed listing ends the cycle; nothing is created or deleted (해석 9).
//      Then read the user-data DB (readingLog.snapshot, 5단계 계획 해석 3, 6): the old field's entries the DB lacks go
//      in, and the DB's id and every entry come out, in one transaction. A record noted against another DB id (or none)
//      drops what it noted about the read-log files and sync.json, so they are read again (LOG_DB_RESET).
//   2. Check this device's own files against what was noted (해석 6, 설계 「복원한 기기」).
//   3. Download, four at a time, the other files whose checksum changed since they were merged or skipped, and the own
//      files that need checking. A failed download skips that file and notes no checksum; a 401 is the cycle's 401.
//      Then put the read log entries received (every source's reading.log, splitLog) in the DB and wait for the commit
//      (5단계 해석 4, 5). Only the rest of each source is merged: the old field never grows from a merge.
//   4. Read this device's doc and merge. Nothing awaits between that read and the save (deps.apply), so an edit saved
//      while the requests ran is in the doc merged. A refused save uploads nothing and notes nothing.
//   5. Note the checksums, the base hashes (해석 1), what sync.json changed (해석 8) and what vanished (설계 6). This
//      device's read-log files are built from the DB's entries read in step 1 and those received, in memory: a read
//      counted meanwhile (this tab or another) is no merge result, and goes up next cycle (5단계 해석 4).
//   6. Upload every own file that needs it, `sending` saved first (해석 5); the device info file last (해석 10).
//   7. Clean up (4단계 계획 작업 4): a normal cycle that read the DB, put the entries received in it (5단계 해석 12),
//      saved the merge and the record picks another device asked for
//      deletion or unwritten for 90 days, and sync.json files unwritten for 90 days (cleanup.js pick). Before step 6 it
//      forces every own file of the features they hold; after it, when all of those went up, it lists again and deletes
//      what still stands (stillHolds), a device's info file last. Deleted ids leave the record (4단계 해석 1-14).
//
// A file goes up when its data on this device differs from its base hash (what was last merged into it or sent), when
// it is forced, or when nothing is noted about it (해석 1). Merging another device's change alone uploads nothing.
//
// A cycle that could not read the DB, or whose put of the entries received was refused (5단계 해석 5, 7), syncs the
// other features as usual but notes no read-log file and no sync.json, reads no read-log file when the DB could not be
// read, uploads none of this device's read-log files (they count as unconfirmed: `pending`, and no page token is kept)
// and cleans nothing. A page with no indexedDB at all works as stage 4: the read log stays in the old field, received
// entries merge into it, and the read-log files are built from it.
//
// The log names a file by its feature, whether it is this device's, and its masked id: never the file name, which
// holds the device id (전체 제약).
//
// The body is a function scope: the unit harness loads this file next to store-v2.js in one vm context as a classic
// script, where top-level names would collide. The other sync modules are read at call time through window.

/** @typedef {import("../types.js").SyncDoc} SyncDoc */
/** @typedef {import("../types.js").FileKind} FileKind */
/** @typedef {import("../types.js").ParsedName} ParsedName */
/** @typedef {import("../types.js").DriveListedFile} DriveListedFile */
/** @typedef {import("../types.js").FilesBook} FilesBook */
/** @typedef {import("../types.js").OwnFileEntry} OwnFileEntry */
/** @typedef {import("../types.js").OtherFileEntry} OtherFileEntry */
/** @typedef {import("../types.js").CycleDeps} CycleDeps */
/** @typedef {import("../types.js").CycleOutcome} CycleOutcome */
/** @typedef {import("../types.js").CleanupTarget} CleanupTarget */
/** @typedef {import("../types.js").ReadingLogEntry} ReadingLogEntry */
/** @typedef {import("../types.js").ReadingLogApi} ReadingLogApi */

/**
 * A file to download.
 * @typedef {object} Job
 * @property {DriveListedFile} file
 * @property {ParsedName | null} parsed  null for sync.json
 * @property {boolean} own
 * @property {"ok" | "invalid" | "failed" | null} got  null until downloaded
 * @property {unknown} data  the feature's data (sync.json: the doc) when `got` is "ok"
 * @property {unknown} [raw]  the body's data as downloaded, before unwrap's lenient read, when `got` is "ok"
 */

/**
 * One name this build writes for this device, as listed (해석 6).
 * @typedef {object} OwnName
 * @property {string} name
 * @property {ParsedName} parsed
 * @property {DriveListedFile[]} files  earliest first: the one to keep
 * @property {OwnFileEntry | null} noted
 * @property {DriveListedFile | undefined} notedFile  the listed file the record names
 * @property {DriveListedFile | null} check  the file whose content tells this device's write from another device's
 * @property {Map<string, Job>} jobs  by file id
 * @property {{ file: DriveListedFile, hash: string } | null} ownWrite  a write of this device whose answer was lost
 * @property {boolean} adopt  the file to keep becomes the noted one
 * @property {DriveListedFile[]} extra  the other files of the name, deleted once the kept one is written
 */

/**
 * An upload of one own file.
 * @typedef {object} Upload
 * @property {string} name
 * @property {FileKind} kind
 * @property {unknown} data
 * @property {string} hash  dataHash(data)
 * @property {DriveListedFile[]} extra
 */

(function () {
  const DOWNLOADS_AT_ONCE = 4;
  const DEVICE_FILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  // A receive-only cycle lists when its last listing is this old, the change list empty or not (ADR-081 §2): the way back
  // when the listing and the confirming listing both lagged, short of the next ordinary cycle.
  const PULL_RELIST_MS = 10 * 60_000;
  // The confirming listing (`relist`) comes from the first pull this long after the listing it confirms: pulls may come
  // 3 s apart (ADR-079 §1), and a listing so soon after one that lagged could lag the same way. Pulls before it are plain
  // change-list checks that keep the flag.
  const RELIST_AFTER_MS = 30_000;
  // A cleanup target that changed in the second listing, whose second listing failed or whose delete failed is not picked
  // again for this long, on this device's clock, in this page: every pick uploads this device's files again (4단계 해석 13).
  const CLEANUP_RETRY_MS = 60 * 60 * 1000;
  /** @type {readonly FileKind[]} what sync.json holds: every feature but the device info */
  const LEGACY_KINDS = ["bookmarks", "settings", "position", "progress", "reading-log"];
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

  /** @param {unknown} x @returns {x is Record<string, unknown>} */
  const isRecord = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  /** @param {number} s */
  const is2xx = (s) => s >= 200 && s < 300;
  /** @returns {CycleOutcome} */
  const ended = () => ({ type: "ended" });
  /** @param {"401" | "book_save" | "book_full" | `http_${number}`} reason @returns {CycleOutcome} */
  const fail = (reason) => ({ type: "fail", reason });

  /**
   * An own entry as the cycle reads it; null when a field it relies on is ill-typed (drive-book.js checks only that it
   * is a record).
   * @param {unknown} x @returns {OwnFileEntry | null}
   */
  function ownEntry(x) {
    if (!isRecord(x) || typeof x.id !== "string" || typeof x.version !== "string" || typeof x.md5 !== "string") return null;
    /** @type {OwnFileEntry} */
    const e = { id: x.id, version: x.version, md5: x.md5 };
    if (typeof x.sent === "string") e.sent = x.sent;
    if (typeof x.sending === "string") e.sending = x.sending;
    if (x.deleteRequested === true) e.deleteRequested = true;
    if (x.placeOff === true) e.placeOff = true;
    if (typeof x.writtenAt === "number" && Number.isFinite(x.writtenAt)) e.writtenAt = x.writtenAt;
    return e;
  }

  /** @param {unknown} x @returns {OtherFileEntry | null} */
  function otherEntry(x) {
    if (!isRecord(x) || typeof x.name !== "string" || typeof x.md5 !== "string") return null;
    if (x.skipped === true) return { name: x.name, md5: x.md5, skipped: true };
    // Another device's info file read at `md5` held the delete request (4단계 해석 4).
    return x.deleteRequested === true ? { name: x.name, md5: x.md5, deleteRequested: true } : { name: x.name, md5: x.md5 };
  }

  // The book with every own and other entry the cycle can read; the rest count as nothing noted.
  /** @param {FilesBook} book @returns {FilesBook} */
  function tidy(book) {
    /** @type {FilesBook["own"]} */
    const own = {};
    for (const [name, x] of Object.entries(book.own)) {
      const e = name === "__proto__" ? null : ownEntry(x);
      if (e) own[name] = e;
    }
    /** @type {FilesBook["others"]} */
    const others = {};
    for (const [id, x] of Object.entries(book.others)) {
      const e = id === "__proto__" ? null : otherEntry(x);
      if (e) others[id] = e;
    }
    book.own = own;
    book.others = others;
    return book;
  }

  /** What drive-book.js stores of `book`, to tell whether it changed. @param {FilesBook} book */
  function storedText(book) {
    const { v, gen, account, deviceId, firstConnected, logDbId, own, others, base, forced, listed } = book;
    return JSON.stringify({ v, gen, account, deviceId, firstConnected, logDbId, own, others, base, forced, listed });
  }

  /** @template T @param {{ [key: string]: T }} map @param {string} key @returns {T | undefined} */
  const entryOf = (map, key) => (Object.hasOwn(map, key) ? map[key] : undefined);

  // A listed file as it was when `md5` was noted. A file Drive lists with no checksum is read again.
  /** @param {DriveListedFile} f @param {string} md5 */
  const unchanged = (f, md5) => f.md5 !== null && f.md5 === md5;

  // Whether this build writes the file: a feature's file, the read log's file of a year, the device info file. The other
  // names of this device (a later build's -delta) are read and merged only.
  /** @param {ParsedName} p */
  const written = (p) => (p.kind === "reading-log" ? /^-\d{4}$/.test(p.suffix) : p.suffix === "");

  // The earliest createdTime first, then the smaller id (해석 6). A file Drive gives no createdTime goes last.
  /** @param {DriveListedFile} a @param {DriveListedFile} b */
  function byCreated(a, b) {
    const ta = a.createdTime ?? "￿", tb = b.createdTime ?? "￿";
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }

  // Today on this device's clock, UTC (해석 10).
  const today = () => new Date(Date.now()).toISOString().slice(0, 10);

  // Whether this page runs as the home-screen app.
  function standalone() {
    try {
      return window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
        /** @type {{ standalone?: unknown }} */ (navigator).standalone === true;
    } catch { return false; }
  }

  /** @param {Job} job */
  const label = (job) => job.parsed?.kind ?? "sync.json";

  // This device's info file (해석 10); `firstConnected` is set in `book` when it has none yet.
  /** @param {CycleDeps} deps @param {FilesBook} book @param {boolean} deleteRequested */
  function deviceInfoOf(deps, book, deleteRequested) {
    if (book.firstConnected === null) book.firstConnected = today();
    return window.syncDriveFiles.deviceInfo({
      ua: typeof navigator === "undefined" ? "" : navigator.userAgent,
      standalone: standalone(),
      appVersion: deps.appVersion,
      firstConnected: book.firstConnected,
      ...(deleteRequested ? { deleteRequested: true } : {}),
    });
  }

  // A refused save of the record is logged once until a save goes through: while storage is full every cycle meets it,
  // and an error line each time would push the others out of the diagnostics (해석 9, as _pullMergeFailLogged).
  let bookSaveFailLogged = false;
  /** @param {FilesBook} book @param {string} at @returns {import("../types.js").SaveOutcome} */
  function saveBook(book, at) {
    const outcome = window.syncDriveBook.saveOutcome(book);
    if (outcome === "saved") bookSaveFailLogged = false;
    else if (!bookSaveFailLogged) {
      window.syncDebugLog.log({ kind: "ERROR", event: "BOOK_SAVE_FAIL", at, reason: outcome });
      bookSaveFailLogged = true;
    }
    return outcome;
  }

  // The user-data DB refusing to open, read or put is logged once until a cycle reads it and puts what it received
  // (5단계 계획 전체 제약): while it fails every cycle meets it. The error's name only, never an entry or an id.
  let logDbFailLogged = false;
  /** @param {"snapshot" | "put"} at @param {unknown} err */
  function logDbFail(at, err) {
    if (logDbFailLogged) return;
    logDbFailLogged = true;
    const name = /** @type {{ name?: unknown } | null | undefined} */ (err)?.name;
    window.syncDebugLog.log({ kind: "ERROR", event: "LOG_DB_FAIL", at, reason: typeof name === "string" && name ? name : "Error" });
  }

  // A 2xx body that is no JSON (transport `unreadable`) stays a failed download: a body cut on the way may look the same,
  // and noting it skipped would hide that file's changes until its device writes again. It is read again every cycle and
  // logged as an error once a file and checksum, so a damaged file shows in the diagnostics (작업 5 리뷰). By file id: the
  // checksum it was listed with. Kept for the page load.
  /** @type {Map<string, string>} */
  const unreadableLogged = new Map();
  // Logs FILE_UNREADABLE for `file` unless it was logged at the checksum listed now: the download of step 3 and the
  // progress file the cleanup reads for unknown fields (pickCleanup) share it.
  /** @param {DriveListedFile} file @param {string} reason @param {boolean} own */
  function logUnreadable(file, reason, own) {
    const md5 = file.md5 ?? "";
    if (unreadableLogged.get(file.id) === md5) return;
    unreadableLogged.set(file.id, md5);
    const L = window.syncDebugLog;
    L.log({ kind: "ERROR", event: "FILE_UNREADABLE", reason, own, fileId: L.mask("fileId", file.id) });
  }

  // A settings or position file noted skipped is read once more in a page (4단계 해석 19): unwrap reads a non-numeric _u
  // as 0 since 4단계, so a file an earlier build skipped may merge now. One still skipped is kept here, by file id and the
  // checksum it was read at, and not read again while the page lives.
  /** @type {Set<string>} */
  const skippedThisPage = new Set();
  /** @param {DriveListedFile} f @param {ParsedName | null} parsed whether a skipped note of `f` stands */
  const staysSkipped = (f, parsed) =>
    !(parsed && (parsed.kind === "settings" || parsed.kind === "position")) || skippedThisPage.has(`${f.id}:${f.md5}`);

  // Whether another device's progress file holds a field this build does not know, by file id and checksum (4단계 해석
  // 6): read once a page, logged once (CLEANUP_HELD).
  /** @type {Map<string, boolean>} */
  const unknownFieldsSeen = new Map();
  // When a cleanup target last failed, on this device's clock: "device:<id>" or "legacy:<file id>" (해석 13).
  /** @type {Map<string, number>} */
  const cleanupFailedAt = new Map();
  // The state of a changed target's files in the second listing when CLEANUP_HELD (changed) was last logged, by retryKey:
  // a target seen in the same state at its next pick is not logged again.
  /** @type {Map<string, string>} */
  const changedLogged = new Map();
  /** @param {CleanupTarget} t */
  const retryKey = (t) => (t.deviceId === null ? `legacy:${t.files[0]?.id}` : `device:${t.deviceId}`);
  /** @param {string} key */
  function waitsRetry(key) {
    const at = cleanupFailedAt.get(key);
    const now = Date.now();
    return at !== undefined && now >= at && now - at < CLEANUP_RETRY_MS;
  }

  /**
   * @param {CycleDeps} deps
   * @returns {Promise<CycleOutcome>}
   */
  async function run(deps) {
    const V2 = window.syncStoreV2, DF = window.syncDriveFiles, Book = window.syncDriveBook;
    const T = window.syncTransport, L = window.syncDebugLog;

    // Read once, inside the lock: a cycle that renews it ends there (해석 6).
    const deviceId = V2.getDeviceId();
    const book = tidy(Book.load(deps.account, deviceId));
    const bookAtStart = storedText(book);
    /** @param {string} name */
    const force = (name) => { if (!book.forced.includes(name)) book.forced.push(name); };
    const settingsName = DF.ownName("settings", deviceId);
    /** Whether the settings say 「해 질 때 저녁기도」 is off (ADR-112 §1). @param {unknown} s */
    const placeOffIn = (s) => isRecord(s) && isRecord(s.sunsetPlace) && s.sunsetPlace.v === false;

    // ── 0. A receive-only cycle asks the change list first (ADR-081 §2) ──
    // With a page token from an earlier pull and nothing changed since, the cycle ends here: no listing. Otherwise it
    // takes a fresh start page token before it lists, so a change made after the token rings the next pull even when
    // this listing already holds it (or does not yet). That token is kept for the next pull only when this cycle merged
    // and saved everything it read (the end of step 5); the holder is emptied now, so no early return leaves a new token.
    // The one exception is an answer asking to wait (below): it puts the held token back and lists nothing. A refusal
    // that waiting would not change (400, 404, 410, another 403, a malformed answer) means listing, as before; a 401 is
    // the cycle's 401.
    //
    // A write made just before the start page token may not be in this listing yet (a listing that lags), and being
    // before the token it never rings the change list. So the first pull RELIST_AFTER_MS after a clean listing lists
    // once more (`relist`), the change list empty or not; the pulls before it only ask the change list and keep the flag
    // (and the listing's time). It still asks the change list first: when nothing changed it keeps the reply's
    // newStartPageToken, and its listing, at least RELIST_AFTER_MS after the earlier token, holds every write before that
    // token; the flag is then cleared. When something changed it takes a fresh token, and the first pull
    // RELIST_AFTER_MS after its listing confirms again. Taking a fresh token without asking would put a write made just
    // before it out of every later answer.
    //
    // When Drive asks to wait (no answer, 429, a 5xx, a 403 rate limit: transport.js asksToWait), the pull ends there with
    // that failure and lists nothing (ADR-079 §1: a pull piles up no requests; PULL_FAIL, the next pull is the retry). The
    // held page token is put back as it was, since Drive took it. A refusal that waiting would not change (400, 404, 410,
    // another 403, a malformed answer) drops it and lists, as above.
    //
    // The token goes with the generation (`gen`) of the record of the Drive files it was kept with. A record no longer
    // stored, or of another generation (another tab's load dropped it: the doc did not match its hash), means every file
    // is to be read again, which Drive's change list cannot tell: the token and the flag are dropped and the pull lists.
    // A pull whose last listing is PULL_RELIST_MS old lists too, as a confirming pull does.
    const changes = deps.pull && deps.changes ? deps.changes : null;
    /** @type {string | null} */
    let freshToken = null;
    // This listing only confirms the one before it: nothing changed since the held token.
    let confirming = false;
    if (changes) {
      const was = { token: changes.token, relist: changes.relist === true, gen: changes.gen ?? null, listedAt: changes.listedAt ?? null };
      changes.token = null;
      changes.relist = false;
      // The stored record's generation now; null with none of this account and device id (Book.load made a new book).
      const storedGen = book.loadedGen === book.gen ? book.gen : null;
      const sameRecord = was.gen !== null && was.gen === storedGen;
      const held = sameRecord ? was.token : null;
      const relist = was.relist || (was.listedAt !== null && Date.now() - was.listedAt >= PULL_RELIST_MS);
      if (was.token !== null && !sameRecord) L.log({ kind: "ACTION", event: "CHANGES_DROPPED", reason: "book" });
      // Put back as they were: Drive only asked to wait.
      const putBack = () => { Object.assign(changes, was); };
      // Drive answered the held token (changed or not), so it is still good to ask with.
      let heldTaken = false;
      if (held !== null) {
        const asked = await T.checkChanges(deps.token, held);
        if (!deps.isLive("changes")) return ended();
        // Never the token itself (ADR-077 §5).
        L.log({ kind: "NETWORK", event: "CHANGES", status: asked.status, changed: asked.changed, pages: asked.pages,
          ...(asked.reason ? { reason: asked.reason } : {}) });
        if (asked.status === 401) return fail("401");
        if (T.asksToWait(asked.status, asked.reason)) { putBack(); return fail(`http_${asked.status}`); }
        heldTaken = asked.changed !== null;
        if (asked.changed === false && asked.next !== null) {
          // Too soon to confirm: a plain check that keeps `relist` and `listedAt` as they were.
          const early = was.relist && was.listedAt !== null && Date.now() - was.listedAt < RELIST_AFTER_MS;
          if (!relist || early) {
            Object.assign(changes, was, { token: asked.next });
            // Nothing listed: the arrays are empty (finishDelete never follows a receive-only cycle).
            return { type: "done", hasOthers: false, ownIds: [], legacyIds: [], legacyUnmerged: false, pending: [], rerun: false };
          }
          confirming = true;
          freshToken = asked.next;
        }
      }
      if (!confirming) {
        const start = await T.getStartPageToken(deps.token);
        if (!deps.isLive("start_token")) return ended();
        L.log({ kind: "NETWORK", event: "START_TOKEN", status: start.status, ...(start.reason ? { reason: start.reason } : {}) });
        if (start.status === 401) return fail("401");
        if (T.asksToWait(start.status, start.reason)) {
          if (heldTaken) putBack();
          return fail(`http_${start.status}`);
        }
        freshToken = start.token;
      }
    }

    // ── 1. List ──
    const listing = await T.listAppFiles(deps.token);
    if (!deps.isLive("list")) return ended();
    L.log({ kind: "NETWORK", event: "LIST", status: listing.status, files: listing.files.length });
    if (listing.status === 401) return fail("401");
    if (!is2xx(listing.status)) return fail(`http_${listing.status}`);

    // ── 1b. Read the DB (5단계 계획 해석 3, 7) ──
    // window.readingLog is missing only when its script did not load: the DB cannot be read then, as when it fails.
    const RL = /** @type {ReadingLogApi | undefined} */ (window.readingLog);
    // A page with no indexedDB: stage 4's read log in the old field (해석 7).
    const legacyLog = RL !== undefined && !RL.hasIndexedDB();
    /** @type {{ id: string, entries: ReadingLogEntry[] } | null} the DB's id and entries; null when not read */
    let snap = null;
    if (!legacyLog) {
      if (!RL) logDbFail("snapshot", { name: "NoModule" });
      else {
        try {
          snap = await RL.snapshot(V2.loadReading().log);
        } catch (err) {
          logDbFail("snapshot", err);
        }
        if (!deps.isLive("snapshot")) return ended();
      }
    }
    // The DB could not be read: no read-log file is read, noted or written this cycle (해석 7).
    const noDb = !legacyLog && snap === null;
    // What the cycle notes about the read-log files and sync.json stands: stage 4's page, or the DB read and (step 3)
    // the entries received put in it.
    let logOk = !noDb;

    // ── 2. Sort the listing ──
    const legacy = DF.legacyName();
    /** @param {string} name */
    const isLogFile = (name) => name === legacy || DF.parseName(name)?.kind === "reading-log";
    // What was noted before the DB id check below: a file gone since the last listing is told by it (step 5).
    const notedOthers = book.others;
    // The notes on the read-log files (this device's too, any suffix) and sync.json were taken against the DB `logDbId`
    // names. Another DB (emptied, restored, or none noted: an earlier build's v 1 record) may lack what they say was
    // merged: they are dropped, so every such file is read again before any of this device's is written (해석 6). This
    // device's file with nothing noted is read, merged and forced (설계 「복원한 기기」).
    if (snap && book.logDbId !== snap.id) {
      let dropped = false;
      for (const map of [book.own, book.base]) {
        for (const name of Object.keys(map)) if (isLogFile(name)) { delete map[name]; dropped = true; }
      }
      /** @type {FilesBook["others"]} */
      const kept = {};
      for (const [id, e] of Object.entries(book.others)) {
        if (isLogFile(e.name)) dropped = true;
        else kept[id] = e;
      }
      book.others = kept;
      // A new record has nothing to drop.
      if (dropped || book.logDbId !== null) L.log({ kind: "ACTION", event: "LOG_DB_RESET" });
      book.logDbId = snap.id;
    }
    const listedIds = new Set(listing.files.map((f) => f.id));
    /** @type {Map<string, OwnName>} */
    const ownNames = new Map();
    /** @type {DriveListedFile[]} other devices' files, sync.json and own names this build does not write */
    const tracked = [];
    /** @type {Job[]} */
    const jobs = [];
    /** @type {Map<string, Job>} */
    const jobById = new Map();
    /** @type {string[]} */
    const ownIds = [];
    /** @type {string[]} every sync.json of this host: 「파일도 삭제」 deletes them when no other device's file is listed */
    const legacyIds = [];
    // Another device's file of this host is listed. sync.json does not count: every device updated from 2.3.19 has one.
    let hasOthers = false;
    // Another device's file of this host, of any kind: a later build's counts too (ADR-081 §6). Another host's file and
    // any other name do not.
    /** @param {string} name */
    const ofOther = (name) => {
      const parsed = DF.parseName(name);
      const owner = parsed ? parsed.deviceId : DF.ownerOf(name);
      return owner !== null && owner !== deviceId;
    };

    /** @param {DriveListedFile} file @param {ParsedName | null} parsed @param {boolean} own */
    const addJob = (file, parsed, own) => {
      /** @type {Job} */
      const job = { file, parsed, own, got: null, data: undefined };
      jobs.push(job);
      jobById.set(file.id, job);
      return job;
    };
    // Read when it changed since it was merged or skipped (해석 9).
    /** @param {DriveListedFile} file @param {ParsedName | null} parsed @param {boolean} own */
    const track = (file, parsed, own) => {
      tracked.push(file);
      // Nowhere to put what it holds: listed, not read, its note kept (해석 7).
      if (noDb && parsed?.kind === "reading-log") return;
      const prev = entryOf(book.others, file.id);
      if (!(prev && prev.name === file.name && unchanged(file, prev.md5) && (!prev.skipped || staysSkipped(file, parsed)))) {
        addJob(file, parsed, own);
      }
    };

    for (const file of listing.files) {
      if (file.name === legacy) { legacyIds.push(file.id); track(file, null, false); continue; }
      const parsed = DF.parseName(file.name);
      if (!parsed) {
        // Another device's file of a kind this build does not know (a later build's) counts too (ADR-081 §6). It is
        // never read, written or deleted. Another host's file and any other name do not count.
        const owner = DF.ownerOf(file.name);
        if (owner !== null && owner !== deviceId) hasOthers = true;
        continue;
      }
      if (parsed.deviceId !== deviceId) {
        hasOthers = true;
        // Another device's info file holds nothing to merge, but its delete request (4단계 해석 4): read as the others.
        track(file, parsed, false);
        continue;
      }
      ownIds.push(file.id);
      if (!written(parsed)) {
        if (parsed.kind !== "device") track(file, parsed, true);
        continue;
      }
      let o = ownNames.get(file.name);
      if (!o) {
        o = { name: file.name, parsed, files: [], noted: null, notedFile: undefined, check: null, jobs: new Map(), ownWrite: null, adopt: false, extra: [] };
        ownNames.set(file.name, o);
      }
      o.files.push(file);
    }

    // This device's files (해석 6). The noted file as noted needs nothing. When its checksum changed, its content tells
    // a write of this device whose answer was lost from another device using this device id; with the noted file gone,
    // the file to keep tells it. Every other file of the name is read and merged.
    for (const o of ownNames.values()) {
      o.files.sort(byCreated);
      const noted = entryOf(book.own, o.name) ?? null;
      o.noted = noted;
      o.notedFile = noted ? o.files.find((f) => f.id === noted.id) : undefined;
      o.check = o.notedFile && noted ? (unchanged(o.notedFile, noted.md5) ? null : o.notedFile) : (noted ? o.files[0] : null);
      // Not read with no DB to put it in: unconfirmed below.
      if (noDb && o.parsed.kind === "reading-log") continue;
      for (const f of o.files) {
        if (f === o.notedFile && o.check !== f) continue;
        const prev = entryOf(book.others, f.id);
        /** @type {Job} */
        let job;
        if (prev?.skipped && prev.name === f.name && unchanged(f, prev.md5) && staysSkipped(f, o.parsed)) {
          // Skipped before and not changed since: not read again (해석 9).
          job = { file: f, parsed: o.parsed, own: true, got: "invalid", data: undefined };
        } else job = addJob(f, o.parsed, true);
        o.jobs.set(f.id, job);
      }
    }

    // ── 3. Download, four at a time ──
    if (jobs.length) {
      /** @type {null | "ended" | "401"} */
      let stop = null;
      let next = 0;
      const worker = async () => {
        while (stop === null && next < jobs.length) {
          const job = jobs[next++];
          const res = await T.downloadFile(deps.token, job.file.id);
          if (stop === "ended" || !deps.isLive("download")) { stop = "ended"; return; }
          L.log({ kind: "NETWORK", event: "DOWNLOAD", file: label(job), own: job.own, fileId: L.mask("fileId", job.file.id), status: res.status });
          if (res.status === 401) { stop = "401"; return; }
          if (!is2xx(res.status)) {
            job.got = "failed";
            if (res.unreadable) logUnreadable(job.file, label(job), job.own);
            continue;
          }
          const data = job.parsed ? DF.unwrap(job.parsed, res.body) : (V2.validateRemote(res.body) ? res.body : null);
          if (data === null) {
            // Logged when read, and read again only once its checksum changes: once a checksum (해석 9).
            job.got = "invalid";
            skippedThisPage.add(`${job.file.id}:${job.file.md5}`);
            L.log({ kind: "ERROR", event: "FILE_SKIPPED", reason: label(job), own: job.own, fileId: L.mask("fileId", job.file.id) });
          } else {
            job.got = "ok";
            job.data = data;
            job.raw = job.parsed && isRecord(res.body) ? res.body.data : data;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(DOWNLOADS_AT_ONCE, jobs.length) }, worker));
      if (stop === "ended" || !deps.isLive("download")) return ended();
      if (stop === "401") return fail("401");
    }
    // A sync.json this cycle could not merge: its download failed, or its body was no JSON (FILE_UNREADABLE, perhaps
    // cut on the way). What it holds is not on this device, so 「파일도 삭제」 must not delete it. A file stored broken
    // keeps the delete unconfirmed; removing the app's hidden data in Drive is the way out (privacy.html 5). One whose
    // JSON is no sync doc (FILE_SKIPPED) holds nothing this build can merge and may go.
    let legacyUnmerged = jobs.some((job) => !job.parsed && job.got !== "ok" && job.got !== "invalid");

    // What the own files came to (해석 6).
    let otherDevice = false;
    /** @type {Set<string>} own files not confirmed: not written over this cycle */
    const unconfirmed = new Set();
    for (const o of ownNames.values()) {
      const keep = o.files[0];
      if (o.check && o.noted) {
        const job = o.jobs.get(o.check.id);
        if (job?.got !== "ok") unconfirmed.add(o.name);
        else {
          // The data as unwrap reads it, then as downloaded: unwrap reads a non-numeric _u as 0 (4단계 해석 19), so a
          // body 2.3.20 sent with one matches its noted hash only as downloaded. The hash that matched is noted as sent
          // (and base), so this device's data, written with a finite _u, differs from it and goes up again.
          const noted = o.noted;
          const hash = [V2.dataHash(job.data), V2.dataHash(job.raw)].find((h) => h === noted.sent || h === noted.sending);
          if (hash !== undefined) o.ownWrite = { file: o.check, hash };
          else otherDevice = true;
        }
      }
      o.adopt = keep !== o.notedFile && keep !== o.check;
      if (o.adopt && o.jobs.get(keep.id)?.got !== "ok") unconfirmed.add(o.name);
      o.extra = o.files.slice(1).filter((f) => (f === o.notedFile && o.check !== f) || o.jobs.get(f.id)?.got === "ok");
    }

    // ── 4. Merge ──
    /** @type {SyncDoc[]} */
    const sources = [];
    /** @type {ReadingLogEntry[]} the read log entries of every source (5단계 해석 4) */
    const received = [];
    let fromLegacy = false;
    for (const job of jobs) {
      if (job.got !== "ok") continue;
      /** @type {SyncDoc | null} */
      let src = null;
      if (!job.parsed) { src = /** @type {SyncDoc} */ (job.data); fromLegacy = true; }
      else if (job.parsed.kind !== "device") src = DF.docFrom(job.parsed.kind, job.data);
      else if (job.own && book.firstConnected === null) {
        const first = isRecord(job.data) ? job.data.firstConnected : undefined;
        if (typeof first === "string" && DATE_RE.test(first)) book.firstConnected = first;
      }
      if (!src) continue;
      if (legacyLog) { sources.push(src); continue; }
      // The log goes to the DB, the rest to the merge. With no DB read, the log stays on Drive: its file is not noted.
      const split = V2.splitLog(src);
      sources.push(split.doc);
      received.push(...split.log);
    }

    // The received entries the DB lacks, put before the doc is merged and saved (5단계 해석 5): whether they went in
    // decides which files are noted. The read log this device's files are built from, before and after the merge: the
    // DB's entries read in step 1 and, after, those received (해석 4). null: no read-log file (해석 7).
    /** @type {ReadingLogEntry[] | null} */
    let logBefore = null;
    /** @type {ReadingLogEntry[] | null} */
    let logAfter = null;
    if (snap && RL) {
      const held = new Set(snap.entries.map((e) => JSON.stringify(e)));
      const fresh = V2.mergeLog(received, []).filter((e) => !held.has(JSON.stringify(e)));
      let put = true;
      if (fresh.length) {
        try {
          await RL.putMany(fresh);
        } catch (err) {
          put = false;
          logDbFail("put", err);
        }
        if (!deps.isLive("put")) return ended();
      }
      if (put) {
        logDbFailLogged = false;
        logBefore = snap.entries;
        logAfter = V2.mergeLog(snap.entries, fresh);
      } else logOk = false;
    }
    if (!logOk) {
      // No read-log file of this device is confirmed, so none is written over: the names noted, the names listed and
      // this year's (해석 7). A sync.json listed counts as not merged: 「파일도 삭제」 must not delete what the DB lacks.
      const year = new Date(Date.now()).getUTCFullYear();
      for (const name of [...Object.keys(book.own), ...ownNames.keys(), DF.ownName("reading-log", deviceId, year)]) {
        if (DF.parseName(name)?.kind === "reading-log") unconfirmed.add(name);
      }
      for (const o of ownNames.values()) {
        if (o.parsed.kind !== "reading-log") continue;
        o.ownWrite = null;
        o.adopt = false;
        o.extra = [];
      }
      if (legacyIds.length) legacyUnmerged = true;
    }
    // This device's files of `d`: the read log from `log`, or on a page with no indexedDB from the old field (해석 7).
    /** @param {SyncDoc} d @param {ReadingLogEntry[] | null} log */
    const filesOf = (d, log) => DF.ownFiles(d, deviceId, legacyLog ? (d.reading?.log ?? null) : log);

    /** @param {string} name @param {string | undefined} hash */
    const needsFeature = (name, hash) => {
      const o = ownNames.get(name);
      return !entryOf(book.own, name) || book.forced.includes(name) || hash !== entryOf(book.base, name) ||
        !o || o.adopt || o.extra.length > 0;
    };
    /** @param {string} name */
    const needsDevice = (name) => {
      const e = entryOf(book.own, name);
      const o = ownNames.get(name);
      // Noted at a time ahead of this device's clock: written while the clock ran fast (4단계 해석 16).
      return !e || !o || o.adopt || o.extra.length > 0 || e.deleteRequested === true || e.writtenAt === undefined ||
        Date.now() - e.writtenAt > DEVICE_FILE_MAX_AGE_MS || e.writtenAt > Date.now();
    };
    const deviceName = DF.ownName("device", deviceId);

    // Read now, not before the requests: an edit saved while they ran must reach the merge, as deps.apply writes the
    // whole doc. No await separates this read from that write. A choice a full storage kept out of the doc goes in first:
    // the merge writes the doc's older value over its key (ADR-112 §2).
    V2.takeKeyChoices();
    const local = V2.loadLocal();
    /** @type {SyncDoc} */
    let doc = local;
    /** @type {Map<string, string>} the data hashes of this device's files before the merge */
    const before = new Map();
    if (sources.length) {
      for (const f of filesOf(local, logBefore)) before.set(f.name, V2.dataHash(f.data));
      const merged = V2.mergeAll(local, sources);
      const hadRemoteChanges = V2.remoteChanges(local, merged);
      const outcome = deps.apply(merged, hadRemoteChanges, local.settings);
      L.log({ kind: "ACTION", event: "MERGE", sources: sources.length, hadRemoteChanges, ...(outcome === "saved" ? {} : { reason: outcome }) });
      if (outcome !== "saved") {
        // Nothing is noted: the next cycle reads the same files again. What this device would have uploaded waits.
        const pending = new Set(unconfirmed);
        for (const [name, hash] of before) if (needsFeature(name, hash)) pending.add(name);
        if (needsDevice(deviceName)) pending.add(deviceName);
        if (fromLegacy) legacyUnmerged = true;
        return { type: "done", hasOthers, ownIds, legacyIds, legacyUnmerged, pending: [...pending], rerun: false };
      }
      doc = merged;
    }

    // ── 5. Note what the cycle read ──
    // A write of this device whose answer was lost: what it sent is on Drive (해석 5).
    for (const o of ownNames.values()) {
      if (!o.ownWrite || !o.noted) continue;
      const { file, hash } = o.ownWrite;
      // What was sent is known by its hash alone: whether it held the place is not (placeOff).
      const { sending: _sending, placeOff: _placeOff, ...rest } = o.noted;
      book.own[o.name] = { ...rest, id: file.id, version: file.version ?? "", md5: file.md5 ?? "", sent: hash };
      if (o.parsed.kind !== "device") book.base[o.name] = hash;
      book.forced = book.forced.filter((n) => n !== o.name);
      L.log({ kind: "ACTION", event: "OWN_WRITE_FOUND", file: o.parsed.kind, fileId: L.mask("fileId", file.id) });
    }

    if (sources.length) {
      // Base hashes (해석 1), from the merged doc as saved (deps.apply moves old verse ranges in it): a file with no edit
      // here before the merge takes the merge's hash, so another device's change alone does not go up.
      for (const f of filesOf(doc, logAfter)) {
        const hash = V2.dataHash(f.data);
        if (before.get(f.name) === entryOf(book.base, f.name)) book.base[f.name] = hash;
        // sync.json has no other place on Drive in this version: what it changed goes up (해석 8).
        if (fromLegacy && hash !== before.get(f.name)) force(f.name);
      }
    }

    // A file listed with nothing noted, or the earliest of a name: it becomes the noted one, written this cycle.
    for (const o of ownNames.values()) {
      const keep = o.files[0];
      if (!o.adopt || o.jobs.get(keep.id)?.got !== "ok") continue;
      book.own[o.name] = { ...(entryOf(book.own, o.name) ?? {}), id: keep.id, version: keep.version ?? "", md5: keep.md5 ?? "" };
      force(o.name);
    }

    // The checksums of the files read, and the skipped ones (해석 9). A file not read again, or whose download failed,
    // keeps what was noted.
    /** @type {FilesBook["others"]} */
    const others = {};
    /** @param {DriveListedFile} file @param {Job | undefined} job */
    const note = (file, job) => {
      // What it holds of the read log is not in the DB: read again next cycle (5단계 해석 5, 7).
      if (job?.got === "ok" && !logOk && (job.parsed === null || job.parsed.kind === "reading-log")) job = undefined;
      if (job?.got === "ok") {
        others[file.id] = { name: file.name, md5: file.md5 ?? "" };
        // Another device's delete request, read at this checksum (4단계 해석 4).
        if (job.parsed?.kind === "device" && !job.own && isRecord(job.data) && job.data.deleteRequested === true) {
          others[file.id].deleteRequested = true;
        }
      } else if (job?.got === "invalid") others[file.id] = { name: file.name, md5: file.md5 ?? "", skipped: true };
      else {
        const prev = entryOf(book.others, file.id);
        if (prev) others[file.id] = prev;
      }
    };
    for (const file of tracked) note(file, jobById.get(file.id));
    for (const o of ownNames.values()) {
      for (const f of o.files) if (o.jobs.get(f.id)?.got === "invalid") note(f, o.jobs.get(f.id));
    }

    // Another device's file or sync.json gone since the last listing: what it held must be in this device's files (설계 6).
    /** @type {Set<FileKind>} */
    const gone = new Set();
    for (const id of book.listed) {
      const prev = listedIds.has(id) ? undefined : entryOf(notedOthers, id);
      if (!prev || prev.skipped) continue;
      const parsed = prev.name === legacy ? null : DF.parseName(prev.name);
      if (prev.name === legacy) LEGACY_KINDS.forEach((k) => gone.add(k));
      else if (parsed && parsed.kind !== "device") gone.add(parsed.kind);
      else continue;
      L.log({ kind: "ACTION", event: "FILE_GONE", reason: parsed?.kind ?? "sync.json", fileId: L.mask("fileId", id) });
    }
    book.others = others;
    book.listed = [...listedIds];
    const docFiles = filesOf(doc, logAfter);
    for (const f of docFiles) if (gone.has(f.kind)) force(f.name);
    // With no read-log file built, the record keeps it: the next cycle that puts the read log writes them (해석 7).
    if (!logOk && gone.has("reading-log")) {
      for (const name of Object.keys(book.own)) if (DF.parseName(name)?.kind === "reading-log") force(name);
    }

    // Another device uses this device id (a restored backup): its file is merged above. Uploading under this id would
    // write over its files, so this cycle uploads nothing, and the next one writes everything under a new id (해석 6).
    if (otherDevice) {
      const renewed = V2.renewDeviceId();
      L.log({ kind: "ACTION", event: "DEVICE_ID_RENEWED" });
      // The device is the same one: its info file under the new id still says when it first connected (해석 10).
      const renewedBook = Book.load(deps.account, renewed);
      renewedBook.firstConnected = book.firstConnected;
      saveBook(renewedBook, "renew");
      return { type: "done", hasOthers: true, ownIds: [], legacyIds: [], legacyUnmerged: false, pending: [], rerun: true };
    }

    // A refused save is logged and the cycle goes on: the next one reads these files again (해석 9).
    const bookSaved = storedText(book) === bookAtStart || saveBook(book, "merge") === "saved";

    if (deps.pull) {
      // Clean: every file read was merged or noted skipped, the merge saved (a refused one returned above), the record
      // saved, nothing left unconfirmed. Otherwise the next pull lists again and reads what this one could not.
      const clean = bookSaved && unconfirmed.size === 0 && jobs.every((job) => job.got === "ok" || job.got === "invalid");
      if (changes && clean && freshToken !== null) {
        changes.token = freshToken;
        // The record as this cycle leaves it (saved, or as loaded); null when none is stored, so the next pull lists.
        changes.gen = book.loadedGen === book.gen ? book.gen : null;
        changes.listedAt = Date.now();
        // A listing that only confirmed the one before it needs no confirming of its own.
        changes.relist = !confirming;
      }
      return { type: "done", hasOthers, ownIds, legacyIds, legacyUnmerged, pending: [...unconfirmed], rerun: false };
    }

    // ── 6a. What to clean up (4단계 해석 1, 5-7, 11, 13) ──
    // Only when the merge and the record were saved (a refused merge returned above, a new device id too): the others'
    // checksums noted now are what this device's doc holds (조건 1, 3). The entries passed to pick are the ones saved.
    /** @type {{ target: CleanupTarget, needs: string[] }[]} */
    const targets = [];
    // And only when the read log is in the DB: a target's read-log files noted merged are in it (5단계 해석 12).
    if (bookSaved && logOk) {
      // A target that needs an own file not confirmed this cycle cannot have it written over (조건 5).
      /** @param {CleanupTarget} t */
      const waitsOwn = (t) => docFiles.some((f) => t.kinds.includes(f.kind) && unconfirmed.has(f.name));
      const picked = await pickCleanup(deps, book, listing.files, deviceId, jobById, waitsOwn);
      if (picked === "ended") return ended();
      if (picked === "401") return fail("401");
      for (const target of picked) {
        // Every own file of the features it holds goes up this cycle, whatever the hashes say (해석 7). pickCleanup
        // passed over a device that needs an own file not confirmed; a sync.json needs every feature, so it waits.
        if (waitsOwn(target)) continue;
        const needs = docFiles.filter((f) => target.kinds.includes(f.kind)).map((f) => f.name);
        needs.forEach(force);
        targets.push({ target, needs });
      }
    }

    // 위치를 껐으면 끈 뒤에 올린 적이 없는 이 기기의 설정 파일을 다시 올린다. 합친 것만으로는 올리지 않아, 두면 전에 올린 파일에 위치가
    // 남는다(ADR-112 §3). Told by the file's note, not by this merge: 2.4.x merges the off without sending its file again, and
    // the app may be updated after that.
    if (placeOffIn(doc.settings) && entryOf(book.own, settingsName)?.placeOff !== true) force(settingsName);

    // ── 6. Upload ──
    /** @type {Set<string>} own files this cycle wrote and Drive answered with their id */
    const sent = new Set();
    /** @type {Upload[]} */
    const queue = [];
    for (const f of docFiles) {
      const hash = V2.dataHash(f.data);
      if (unconfirmed.has(f.name) || !needsFeature(f.name, hash)) continue;
      queue.push({ name: f.name, kind: f.kind, data: f.data, hash, extra: ownNames.get(f.name)?.extra ?? [] });
    }
    if (!unconfirmed.has(deviceName) && needsDevice(deviceName)) {
      const data = deviceInfoOf(deps, book, false);
      queue.push({ name: deviceName, kind: "device", data, hash: V2.dataHash(data), extra: ownNames.get(deviceName)?.extra ?? [] });
    }

    for (const u of queue) {
      if (deps.accountMoved("upload")) return ended();
      // What is about to be sent, saved first: an answer lost on the way still reads as this device's write next
      // cycle. Unsaved, that write would read as another device's, and a new id would follow (해석 5).
      const prev = entryOf(book.own, u.name);
      book.own[u.name] = { ...(prev ?? { id: "", version: "", md5: "" }), sending: u.hash };
      // Refused for a full storage, the state machine tells the user (book_full): no edit goes up until room is freed.
      const sending = saveBook(book, "sending");
      if (sending !== "saved") return fail(sending === "full" ? "book_full" : "book_save");
      const text = DF.wrap(deviceId, u.data);
      let id = prev?.id || undefined;
      let res = await T.uploadFile(deps.token, { id, name: u.name, text });
      if (!deps.isLive("upload")) return ended();
      L.log({ kind: "NETWORK", event: "UPLOAD", file: u.kind, ok: res.ok, status: res.status, fileId: L.mask("fileId", id ?? res.file?.id) });
      if (res.status === 404 && id) {
        // Gone from Drive since: made anew (해석 6).
        if (deps.accountMoved("upload_new")) return ended();
        id = undefined;
        res = await T.uploadFile(deps.token, { name: u.name, text });
        if (!deps.isLive("upload_new")) return ended();
        L.log({ kind: "NETWORK", event: "UPLOAD_NEW", file: u.kind, ok: res.ok, status: res.status, fileId: L.mask("fileId", res.file?.id) });
      }
      // The first failure ends the cycle; the files left keep their base hash and go up next time (해석 9).
      if (res.status === 401) return fail("401");
      if (!res.ok) return fail(`http_${res.status}`);

      // An edit saved during the upload differs from what was sent, and goes up next cycle (해석 1).
      /** @type {OwnFileEntry} */
      const entry = { id: res.file?.id ?? id ?? "", version: res.file?.version ?? "", md5: res.file?.md5 ?? "", sent: u.hash };
      if (u.kind === "device") entry.writtenAt = Date.now();
      else book.base[u.name] = u.hash;
      if (u.name === settingsName && placeOffIn(u.data)) entry.placeOff = true;
      book.own[u.name] = entry;
      book.forced = book.forced.filter((n) => n !== u.name);
      if (entry.id !== "" && !ownIds.includes(entry.id)) ownIds.push(entry.id);
      // A file made this cycle whose answer could not be read: its id is unknown, so 「파일도 삭제」 right after could not
      // delete it. It stays pending until a listing names it (OWN_WRITE_FOUND).
      else if (entry.id === "") unconfirmed.add(u.name);
      if (entry.id !== "") sent.add(u.name);
      saveBook(book, "upload");

      // The other files of the name, merged above, go once the kept one holds what they held (해석 6).
      for (const f of u.extra) {
        if (deps.accountMoved("delete_duplicate")) return ended();
        const del = await T.deleteFile(deps.token, f.id);
        if (!deps.isLive("delete_duplicate")) return ended();
        L.log({ kind: "NETWORK", event: "DELETE_DUPLICATE", file: u.kind, ok: del.ok, status: del.status, fileId: L.mask("fileId", f.id) });
        if (del.status === 401) return fail("401");
        // Any other failure leaves the file to the next cycle.
        const at = ownIds.indexOf(f.id);
        if ((del.ok || del.status === 404) && at >= 0) ownIds.splice(at, 1);
      }
    }

    // ── 7. Clean up (4단계 해석 8-10, 13, 14) ──
    // Only the targets whose own files all went up this cycle (조건 5). The listing is taken again and a target is
    // deleted only when it still stands there (조건 6). sync.json first, as 「파일도 삭제」 does; a device's info file
    // last (pick's order). A 404 counts as deleted; a 401 is the cycle's; any other failure stops the cleanup and the
    // cycle ends done: the uploads are over, so it is no sync failure. Deleted ids leave the record's listing and other
    // entries, so the next cycle does not take them for vanished (해석 10).
    const ready = targets.filter((t) => t.needs.every((name) => sent.has(name))).map((t) => t.target)
      .sort((a, b) => (a.deviceId === null ? 0 : 1) - (b.deviceId === null ? 0 : 1));
    if (ready.length) {
      const second = await T.listAppFiles(deps.token);
      if (!deps.isLive("relist")) return ended();
      L.log({ kind: "NETWORK", event: "RELIST", status: second.status, files: second.files.length });
      if (second.status === 401) return fail("401");
      // Not listed again, nothing is deleted. Each target waits as a changed one does: picked next cycle, it would
      // force this device's files up again before the second listing could answer (해석 13).
      if (!is2xx(second.status)) for (const target of ready) cleanupFailedAt.set(retryKey(target), Date.now());
      else {
        /** @type {Set<string>} */
        const deleted = new Set();
        let stopped = false;
        for (const target of ready) {
          const legacyFile = target.deviceId === null;
          const what = legacyFile ? "sync.json" : "device";
          if (!window.syncCleanup.stillHolds(listing.files, second.files, target)) {
            const key = retryKey(target);
            cleanupFailedAt.set(key, Date.now());
            const state = JSON.stringify(window.syncCleanup.ofTarget(second.files, target)
              .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((f) => [f.id, f.md5, f.version, f.modifiedTime]));
            if (changedLogged.get(key) !== state) {
              changedLogged.set(key, state);
              L.log({ kind: "ACTION", event: "CLEANUP_HELD", what, reason: "changed" });
            }
            continue;
          }
          const at = legacyFile ? "delete_legacy" : "delete_stale";
          for (const f of target.files) {
            if (deps.accountMoved(at)) return ended();
            const del = await T.deleteFile(deps.token, f.id);
            if (!deps.isLive(at)) return ended();
            L.log({ kind: "NETWORK", event: legacyFile ? "DELETE_LEGACY" : "DELETE_STALE",
              ...(legacyFile ? {} : { file: DF.parseName(f.name)?.kind }), ok: del.ok, status: del.status,
              fileId: L.mask("fileId", f.id) });
            if (del.status === 401) return fail("401");
            if (!del.ok && del.status !== 404) {
              cleanupFailedAt.set(retryKey(target), Date.now());
              stopped = true;
              break;
            }
            deleted.add(f.id);
            book.listed = book.listed.filter((id) => id !== f.id);
            if (Object.hasOwn(book.others, f.id)) delete book.others[f.id];
            saveBook(book, "cleanup");
          }
          if (stopped) break;
          L.log({ kind: "ACTION", event: "CLEANUP", what, reason: target.why, files: target.files.length });
        }
        // What is left on Drive after the cleanup, by the second listing: 「파일도 삭제」 goes by it (해석 14).
        hasOthers = second.files.some((f) => !deleted.has(f.id) && ofOther(f.name));
        legacyIds.splice(0, legacyIds.length, ...legacyIds.filter((id) => !deleted.has(id)));
      }
    }

    return { type: "done", hasOthers, ownIds, legacyIds, legacyUnmerged, pending: [...unconfirmed], rerun: false };
  }

  // The targets to clean up this cycle (4단계 해석 5, 6, 11, 13): pick's choice over the listing and the saved entries,
  // less those that failed within CLEANUP_RETRY_MS, the devices that need an own file not confirmed this cycle
  // (`waitsOwn`) and the devices whose progress file holds a field this build does not know. Such a device is left out
  // and pick asked again, so it does not keep the next one waiting. The progress file is the one this cycle downloaded,
  // or is downloaded now; the result is kept by file id and checksum for the page. A download that fails leaves the
  // device out of this cycle only; a body that is no JSON is logged as step 3 logs it.
  /**
   * @param {CycleDeps} deps @param {FilesBook} book @param {DriveListedFile[]} files @param {string} deviceId
   * @param {Map<string, Job>} jobById @param {(target: CleanupTarget) => boolean} waitsOwn
   * @returns {Promise<CleanupTarget[] | "ended" | "401">}
   */
  async function pickCleanup(deps, book, files, deviceId, jobById, waitsOwn) {
    const DF = window.syncDriveFiles, V2 = window.syncStoreV2, T = window.syncTransport, L = window.syncDebugLog;
    /** @type {Set<string>} device ids left out */
    const out = new Set();
    for (;;) {
      // A file left out has no entry: pick reads its device as not merged, and a sync.json as not to delete.
      const others = Object.fromEntries(Object.entries(book.others).filter(([id, e]) => {
        if (e.name === DF.legacyName()) return !waitsRetry(`legacy:${id}`);
        const owner = DF.ownerOf(e.name);
        return owner === null || (!out.has(owner) && !waitsRetry(`device:${owner}`));
      }));
      const picked = window.syncCleanup.pick({ files, others, deviceId });
      const device = picked.devices[0];
      // A device left out and picked again (pick reading entries otherwise than this filter) ends the loop.
      if (!device || out.has(/** @type {string} */ (device.deviceId))) return picked.legacy;
      if (waitsOwn(device)) { out.add(/** @type {string} */ (device.deviceId)); continue; }
      let held = false;
      for (const f of device.files) {
        const parsed = DF.parseName(f.name);
        if (parsed?.kind !== "progress") continue;
        const key = `${f.id}:${f.md5}`;
        let unknown = unknownFieldsSeen.get(key);
        if (unknown === undefined) {
          const job = jobById.get(f.id);
          let data = job?.got === "ok" ? job.data : null;
          if (data === null) {
            const res = await T.downloadFile(deps.token, f.id);
            if (!deps.isLive("cleanup_check")) return "ended";
            L.log({ kind: "NETWORK", event: "DOWNLOAD", file: "progress", own: false, fileId: L.mask("fileId", f.id), status: res.status });
            if (res.status === 401) return "401";
            if (res.unreadable) logUnreadable(f, "progress", false);
            data = is2xx(res.status) ? DF.unwrap(parsed, res.body) : null;
          }
          if (data === null) { held = true; continue; }
          unknown = V2.unknownReadingFields(data).length > 0;
          unknownFieldsSeen.set(key, unknown);
          if (unknown) L.log({ kind: "ACTION", event: "CLEANUP_HELD", what: "device", reason: "unknown_field", fileId: L.mask("fileId", f.id) });
        }
        if (unknown) held = true;
      }
      if (!held) return [...picked.legacy, device];
      out.add(/** @type {string} */ (device.deviceId));
    }
  }

  // 「파일도 삭제」 after a cycle (해석 11의 4-5). The state machine runs it under the sync lock right after run(), with
  // the same deps, so nothing changed on Drive in between that this device would write.
  //   - Nothing is confirmed unless the cycle is done with nothing pending and no rerun: a file not uploaded (its download
  //     failed, the merge was not saved) would leave the bookmarks just deleted here without their tombstones on Drive.
  //   - Another device's file of this host (any kind, any suffix, an old device's too: `hasOthers`): the other devices
  //     still merge this device's files, so they and sync.json stay, and this device's info file says
  //     `deleteRequested: true` (설계 「범위 밖과 남은 일」 2단계 첫째). The record notes it, so connecting again writes
  //     the file without it (해석 10). Written as an upload: `sending` saved first (해석 5).
  //   - None: unconfirmed when the cycle could not merge a sync.json here (`legacyUnmerged`: its download failed, or
  //     the merge was not saved): deleting it would lose what only it holds. Otherwise
  //     every sync.json of this host goes (`legacyIds`), then every file of this device, any suffix (`ownIds`),
  //     as 2.3.19 deleted sync.json (ADR-081 §6, 사용자 결정 2026-12-15). sync.json first: a failure part-way never
  //     leaves the stale shared copy without this device's files, which hold its tombstones. An older build that still
  //     syncs writes sync.json again from its own data. One already gone (404) counts as deleted.
  // Another device's files are never written or deleted (전체 제약). sync.json is never written, and deleted only here.
  /**
   * @param {CycleDeps} deps
   * @param {CycleOutcome} done
   * @returns {Promise<{ ok: boolean, reason?: string }>}
   */
  async function finishDelete(deps, done) {
    const V2 = window.syncStoreV2, DF = window.syncDriveFiles, Book = window.syncDriveBook;
    const T = window.syncTransport, L = window.syncDebugLog;
    if (done.type !== "done") return { ok: false, reason: done.type === "fail" ? `cycle_${done.reason}` : "cycle_ended" };
    if (done.rerun) return { ok: false, reason: "rerun" };
    if (done.pending.length) return { ok: false, reason: "pending" };

    if (!done.hasOthers) {
      if (done.legacyUnmerged) return { ok: false, reason: "legacy_unmerged" };
      for (const [ids, at, event] of /** @type {const} */ ([
        [done.legacyIds, "delete_legacy", "DELETE_LEGACY"],
        [done.ownIds, "delete_own", "DELETE_OWN"],
      ])) {
        for (const id of ids) {
          if (deps.accountMoved(at)) return { ok: false, reason: "ended" };
          const del = await T.deleteFile(deps.token, id);
          if (!deps.isLive(at)) return { ok: false, reason: "ended" };
          L.log({ kind: "NETWORK", event, ok: del.ok, status: del.status, fileId: L.mask("fileId", id) });
          if (del.status === 401) return { ok: false, reason: "401" };
          if (!del.ok && del.status !== 404) return { ok: false, reason: `delete_http_${del.status}` };
        }
      }
      return { ok: true };
    }

    const deviceId = V2.getDeviceId();
    const book = tidy(Book.load(deps.account, deviceId));
    const name = DF.ownName("device", deviceId);
    const data = deviceInfoOf(deps, book, true);
    const hash = V2.dataHash(data);
    const prev = entryOf(book.own, name);
    if (deps.accountMoved("delete_request")) return { ok: false, reason: "ended" };
    // Noted with the request from the start: when the answer is lost or the entry below is refused, the next cycle
    // reads the file as this device's write and keeps the rest of this entry, so connecting again still writes the
    // file without the request (해석 10).
    book.own[name] = { ...(prev ?? { id: "", version: "", md5: "" }), sending: hash, deleteRequested: true };
    if (saveBook(book, "sending") !== "saved") return { ok: false, reason: "book_save" };
    const text = DF.wrap(deviceId, data);
    let id = prev?.id || undefined;
    let res = await T.uploadFile(deps.token, { id, name, text });
    if (!deps.isLive("delete_request")) return { ok: false, reason: "ended" };
    L.log({ kind: "NETWORK", event: "DELETE_REQUEST", ok: res.ok, status: res.status, fileId: L.mask("fileId", id ?? res.file?.id) });
    if (res.status === 404 && id) {
      if (deps.accountMoved("delete_request_new")) return { ok: false, reason: "ended" };
      id = undefined;
      res = await T.uploadFile(deps.token, { name, text });
      if (!deps.isLive("delete_request_new")) return { ok: false, reason: "ended" };
      L.log({ kind: "NETWORK", event: "DELETE_REQUEST_NEW", ok: res.ok, status: res.status, fileId: L.mask("fileId", res.file?.id) });
    }
    if (res.status === 401) return { ok: false, reason: "401" };
    if (!res.ok) return { ok: false, reason: `request_http_${res.status}` };
    book.own[name] = {
      id: res.file?.id ?? id ?? "", version: res.file?.version ?? "", md5: res.file?.md5 ?? "", sent: hash,
      writtenAt: Date.now(), deleteRequested: true,
    };
    // Refused, the `sending` entry stays: the next cycle reads the file as its own write and, the request noted, writes
    // the device file again.
    saveBook(book, "delete_request");
    return { ok: true };
  }

  window.syncCycle = { run, finishDelete, PULL_RELIST_MS, RELIST_AFTER_MS, CLEANUP_RETRY_MS };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
