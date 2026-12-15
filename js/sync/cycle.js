// @ts-check
// ── One sync cycle over the per-device files (2단계 계획 작업 5) ──────────────────────────────────────────────────
// The state machine holds the sync lock, settles the account and calls run(). run() dispatches nothing: it returns what
// happened (CycleOutcome) and the state machine turns that into its events (작업 6). The order (설계 「동기화 한 번의
// 차례」 2-8, 해석 1, 5-10):
//
//   1. List appDataFolder, every page. A failed listing ends the cycle; nothing is created or deleted (해석 9).
//   2. Check this device's own files against what was noted (해석 6, 설계 「복원한 기기」).
//   3. Download, four at a time, the other files whose checksum changed since they were merged or skipped, and the own
//      files that need checking. A failed download skips that file and notes no checksum; a 401 is the cycle's 401.
//   4. Read this device's doc and merge. Nothing awaits between that read and the save (deps.apply), so an edit saved
//      while the requests ran is in the doc merged. A refused save uploads nothing and notes nothing.
//   5. Note the checksums, the base hashes (해석 1), what sync.json changed (해석 8) and what vanished (설계 6).
//   6. Upload every own file that needs it, `sending` saved first (해석 5); the device info file last (해석 10).
//
// A file goes up when its data on this device differs from its base hash (what was last merged into it or sent), when
// it is forced, or when nothing is noted about it (해석 1). Merging another device's change alone uploads nothing.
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

/**
 * A file to download.
 * @typedef {object} Job
 * @property {DriveListedFile} file
 * @property {ParsedName | null} parsed  null for sync.json
 * @property {boolean} own
 * @property {"ok" | "invalid" | "failed" | null} got  null until downloaded
 * @property {unknown} data  the feature's data (sync.json: the doc) when `got` is "ok"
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
    if (typeof x.writtenAt === "number" && Number.isFinite(x.writtenAt)) e.writtenAt = x.writtenAt;
    return e;
  }

  /** @param {unknown} x @returns {OtherFileEntry | null} */
  function otherEntry(x) {
    if (!isRecord(x) || typeof x.name !== "string" || typeof x.md5 !== "string") return null;
    return x.skipped === true ? { name: x.name, md5: x.md5, skipped: true } : { name: x.name, md5: x.md5 };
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
    const { v, gen, account, deviceId, firstConnected, own, others, base, forced, listed } = book;
    return JSON.stringify({ v, gen, account, deviceId, firstConnected, own, others, base, forced, listed });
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

  // A 2xx body that is no JSON (transport `unreadable`) stays a failed download: a body cut on the way may look the same,
  // and noting it skipped would hide that file's changes until its device writes again. It is read again every cycle and
  // logged as an error once a file and checksum, so a damaged file shows in the diagnostics (작업 5 리뷰). By file id: the
  // checksum it was listed with. Kept for the page load.
  /** @type {Map<string, string>} */
  const unreadableLogged = new Map();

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
    // before the token it never rings the change list. So the pull after a clean listing lists once more (`relist`),
    // the change list empty or not. It still asks the change list first: when nothing changed it keeps the reply's
    // newStartPageToken, and its listing, 30 s after the earlier token, holds every write before that token; the flag
    // is then cleared. When something changed it takes a fresh token, and the pull after it confirms again. Taking a
    // fresh token without asking would put a write made just before it out of every later answer.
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
          if (!relist) {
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

    // ── 2. Sort the listing ──
    const legacy = DF.legacyName();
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
      const prev = entryOf(book.others, file.id);
      if (!(prev && prev.name === file.name && unchanged(file, prev.md5))) addJob(file, parsed, own);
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
        // Another device's info file holds nothing to merge.
        if (parsed.kind !== "device") track(file, parsed, false);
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
      for (const f of o.files) {
        if (f === o.notedFile && o.check !== f) continue;
        const prev = entryOf(book.others, f.id);
        /** @type {Job} */
        let job;
        if (prev?.skipped && prev.name === f.name && unchanged(f, prev.md5)) {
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
            const md5 = job.file.md5 ?? "";
            if (res.unreadable && unreadableLogged.get(job.file.id) !== md5) {
              unreadableLogged.set(job.file.id, md5);
              L.log({ kind: "ERROR", event: "FILE_UNREADABLE", reason: label(job), own: job.own, fileId: L.mask("fileId", job.file.id) });
            }
            continue;
          }
          const data = job.parsed ? DF.unwrap(job.parsed, res.body) : (V2.validateRemote(res.body) ? res.body : null);
          if (data === null) {
            // Logged when read, and read again only once its checksum changes: once a checksum (해석 9).
            job.got = "invalid";
            L.log({ kind: "ERROR", event: "FILE_SKIPPED", reason: label(job), own: job.own, fileId: L.mask("fileId", job.file.id) });
          } else {
            job.got = "ok";
            job.data = data;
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
          const hash = V2.dataHash(job.data);
          if (hash === o.noted.sent || hash === o.noted.sending) o.ownWrite = { file: o.check, hash };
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
    let fromLegacy = false;
    for (const job of jobs) {
      if (job.got !== "ok") continue;
      if (!job.parsed) { sources.push(/** @type {SyncDoc} */ (job.data)); fromLegacy = true; }
      else if (job.parsed.kind !== "device") sources.push(DF.docFrom(job.parsed.kind, job.data));
      else if (job.own && book.firstConnected === null) {
        const first = isRecord(job.data) ? job.data.firstConnected : undefined;
        if (typeof first === "string" && DATE_RE.test(first)) book.firstConnected = first;
      }
    }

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
      return !e || !o || o.adopt || o.extra.length > 0 || e.deleteRequested === true || e.writtenAt === undefined ||
        Date.now() - e.writtenAt > DEVICE_FILE_MAX_AGE_MS;
    };
    const deviceName = DF.ownName("device", deviceId);

    // Read now, not before the requests: an edit saved while they ran must reach the merge, as deps.apply writes the
    // whole doc. No await separates this read from that write.
    const local = V2.loadLocal();
    /** @type {SyncDoc} */
    let doc = local;
    /** @type {Map<string, string>} the data hashes of this device's files before the merge */
    const before = new Map();
    if (sources.length) {
      for (const f of DF.ownFiles(local, deviceId)) before.set(f.name, V2.dataHash(f.data));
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
      const { sending: _sending, ...rest } = o.noted;
      book.own[o.name] = { ...rest, id: file.id, version: file.version ?? "", md5: file.md5 ?? "", sent: hash };
      if (o.parsed.kind !== "device") book.base[o.name] = hash;
      book.forced = book.forced.filter((n) => n !== o.name);
      L.log({ kind: "ACTION", event: "OWN_WRITE_FOUND", file: o.parsed.kind, fileId: L.mask("fileId", file.id) });
    }

    if (sources.length) {
      // Base hashes (해석 1), from the merged doc as saved (deps.apply moves old verse ranges in it): a file with no edit
      // here before the merge takes the merge's hash, so another device's change alone does not go up.
      for (const f of DF.ownFiles(doc, deviceId)) {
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
      if (job?.got === "ok") others[file.id] = { name: file.name, md5: file.md5 ?? "" };
      else if (job?.got === "invalid") others[file.id] = { name: file.name, md5: file.md5 ?? "", skipped: true };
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
      const prev = listedIds.has(id) ? undefined : entryOf(book.others, id);
      if (!prev || prev.skipped) continue;
      const parsed = prev.name === legacy ? null : DF.parseName(prev.name);
      if (prev.name === legacy) LEGACY_KINDS.forEach((k) => gone.add(k));
      else if (parsed && parsed.kind !== "device") gone.add(parsed.kind);
      else continue;
      L.log({ kind: "ACTION", event: "FILE_GONE", reason: parsed?.kind ?? "sync.json", fileId: L.mask("fileId", id) });
    }
    book.others = others;
    book.listed = [...listedIds];
    const docFiles = DF.ownFiles(doc, deviceId);
    for (const f of docFiles) if (gone.has(f.kind)) force(f.name);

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

    // ── 6. Upload ──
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
      book.own[u.name] = entry;
      book.forced = book.forced.filter((n) => n !== u.name);
      if (entry.id !== "" && !ownIds.includes(entry.id)) ownIds.push(entry.id);
      // A file made this cycle whose answer could not be read: its id is unknown, so 「파일도 삭제」 right after could not
      // delete it. It stays pending until a listing names it (OWN_WRITE_FOUND).
      else if (entry.id === "") unconfirmed.add(u.name);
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

    return { type: "done", hasOthers, ownIds, legacyIds, legacyUnmerged, pending: [...unconfirmed], rerun: false };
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

  window.syncCycle = { run, finishDelete, PULL_RELIST_MS };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
