// @ts-check
// ── What a syncing device may clean up on Drive (4단계 계획 작업 2) ──────────────────────────────────────────────────
// Other devices' files and sync.json, deleted after their content went up in this device's files (ADR-081 §6, §7). This
// module only picks: from a listing and the other-file entries of the file record (drive-book.js `others`). No Drive
// request and no device clock; the cycle (cycle.js) uploads, lists again and deletes.
//
// - Time is Drive's: "now" is the latest modifiedTime of this host's files this build reads, in the listing (해석 2).
// - A device is aged when its newest file is more than STALE_MS before now; a file with no readable modifiedTime keeps
//   it from being aged (해석 3). A device asked for deletion when the entry of its device info file, noted at the
//   checksum listed now, holds deleteRequested (해석 4).
// - A device goes whole or stays whole: every file of a kind this build reads, noted (not skipped) at the checksum
//   listed now (해석 5). Requested devices first, then the longest unwritten, MAX_DEVICES at most (해석 13).
// - Each sync.json by its own modifiedTime, merged or skipped at its listed checksum (해석 11); not counted in
//   MAX_DEVICES.
//
// The body is a function scope: the unit harness loads this file next to the other sync files in one vm context as a
// classic script, where top-level names would collide. drive-files.js is read at call time through window.syncDriveFiles.

/** @typedef {import("../types.js").DriveListedFile} DriveListedFile */
/** @typedef {import("../types.js").FilesBook} FilesBook */
/** @typedef {import("../types.js").FileKind} FileKind */
/** @typedef {import("../types.js").CleanupTarget} CleanupTarget */
/** @typedef {import("../types.js").CleanupPicked} CleanupPicked */

(function () {
  const STALE_MS = 90 * 24 * 60 * 60 * 1000;
  // cycle.js pickCleanup cleans only the first picked device (one per cycle keeps the lock time inside 「파일도 삭제」's
  // 35 s wait, 해석 13). Raising this alone does not clean more: pickCleanup must then handle every device.
  const MAX_DEVICES = 1;
  /** @type {readonly FileKind[]} what sync.json holds: the five features (해석 7, 11) */
  const LEGACY_KINDS = Object.freeze(/** @type {FileKind[]} */ (["bookmarks", "settings", "position", "progress", "reading-log"]));

  /** @param {DriveListedFile} f @returns {number | null} Drive's modifiedTime in ms, null when missing or unreadable */
  function timeOf(f) {
    const t = typeof f.modifiedTime === "string" ? Date.parse(f.modifiedTime) : NaN;
    return Number.isFinite(t) ? t : null;
  }

  // A file of this host this build reads: a device's file of a known kind (suffixed ones too), or sync.json. Every
  // version that writes them leaves modifiedTime to Drive, so none is later than the real time. Another host's files,
  // other names and a device's file of a kind this build does not know (a later build, the note experiment) are left
  // out: nobody knows who wrote them, nor whether the writer set the time (해석 2). A device's age still goes by all
  // its files (해석 3).
  /** @param {DriveListedFile} f */
  const ofHost = (f) => f.name === window.syncDriveFiles.legacyName() || window.syncDriveFiles.parseName(f.name) !== null;

  /** @param {DriveListedFile[]} files @returns {number | null} */
  function serverNow(files) {
    let now = null;
    for (const f of files) {
      if (!ofHost(f)) continue;
      const t = timeOf(f);
      if (t !== null && (now === null || t > now)) now = t;
    }
    return now;
  }

  /** @param {DriveListedFile[]} files @returns {number | null} the newest time; null when any file has none */
  function newestOf(files) {
    let newest = -Infinity;
    for (const f of files) {
      const t = timeOf(f);
      if (t === null) return null;
      if (t > newest) newest = t;
    }
    return files.length ? newest : null;
  }

  /** @param {number | null} now @param {number | null} newest */
  const isAged = (now, newest) => now !== null && newest !== null && now - newest > STALE_MS;

  // The entry noted for a listed file at the checksum it is listed with; a file listed with no checksum has none.
  /** @param {FilesBook["others"]} others @param {DriveListedFile} f */
  function notedAt(others, f) {
    if (f.md5 === null) return null;
    const e = Object.prototype.hasOwnProperty.call(others, f.id) ? others[f.id] : undefined;
    return e && e.name === f.name && e.md5 === f.md5 ? e : null;
  }

  /** @param {{ files: DriveListedFile[], others: FilesBook["others"], deviceId: string }} o @returns {CleanupPicked} */
  function pick({ files, others, deviceId }) {
    const DF = window.syncDriveFiles;
    const now = serverNow(files);

    /** @type {Map<string, DriveListedFile[]>} another device's files by its id, in listing order */
    const byDevice = new Map();
    for (const f of files) {
      const owner = DF.ownerOf(f.name);
      if (owner === null || owner === deviceId) continue;
      const list = byDevice.get(owner);
      if (list) list.push(f); else byDevice.set(owner, [f]);
    }

    /** @type {{ target: CleanupTarget, newest: number | null }[]} */
    const found = [];
    for (const [id, list] of byDevice) {
      // Every file read at the checksum listed now and of a kind this build reads (해석 5).
      let whole = true;
      /** @type {Set<FileKind>} */
      const kinds = new Set();
      for (const f of list) {
        const parsed = DF.parseName(f.name);
        const e = notedAt(others, f);
        if (!parsed || !e || e.skipped) { whole = false; break; }
        if (parsed.kind !== "device") kinds.add(parsed.kind);
      }
      if (!whole) continue;
      const infos = list.filter((f) => DF.parseName(f.name)?.kind === "device");
      const requested = infos.length > 0 && infos.every((f) => notedAt(others, f)?.deleteRequested === true);
      const newest = newestOf(list);
      if (!requested && !isAged(now, newest)) continue;
      found.push({
        newest,
        target: {
          deviceId: id,
          why: requested ? "requested" : "aged",
          // The device info file last: a stop half way leaves the request and the last write on Drive (해석 9).
          files: [...list.filter((f) => !infos.includes(f)), ...infos],
          kinds: DF.KINDS.filter((k) => kinds.has(k)),
        },
      });
    }
    found.sort((a, b) => {
      const ra = a.target.why === "requested" ? 0 : 1, rb = b.target.why === "requested" ? 0 : 1;
      if (ra !== rb) return ra - rb;
      const ta = a.newest ?? Infinity, tb = b.newest ?? Infinity;
      if (ta !== tb) return ta - tb;
      const ia = String(a.target.deviceId), ib = String(b.target.deviceId);
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    });

    /** @type {CleanupTarget[]} */
    const legacy = [];
    for (const f of files) {
      if (f.name !== DF.legacyName() || !notedAt(others, f) || !isAged(now, timeOf(f))) continue;
      legacy.push({ deviceId: null, why: "aged", files: [f], kinds: [...LEGACY_KINDS] });
    }

    return { now, devices: found.slice(0, MAX_DEVICES).map((x) => x.target), legacy };
  }

  // The target as the second listing shows it, just before deleting (해석 8): every file still listed has the checksum,
  // version and modifiedTime of the first listing, no new file of the device appeared, and the reason still stands (a
  // request is read at the device file's checksum, so a changed device file has already failed; an aged one is measured
  // again against the second listing's time, with the device's times of the first listing, which the modifiedTime check
  // keeps true: a rewrite of the same content moves no checksum but is a write of that device). A file gone since is
  // fine: another device is deleting it.
  /** @param {DriveListedFile[]} first @param {DriveListedFile[]} second @param {CleanupTarget} target @returns {boolean} */
  function stillHolds(first, second, target) {
    const before = new Map(ofTarget(first, target).map((f) => [f.id, f]));
    for (const f of ofTarget(second, target)) {
      const was = before.get(f.id);
      if (!was || was.name !== f.name || was.md5 !== f.md5 || was.version !== f.version
        || was.modifiedTime !== f.modifiedTime) return false;
    }
    if (target.why === "aged") return isAged(serverNow(second), newestOf([...before.values()]));
    return true;
  }

  // The files of a listing that stillHolds compares for `target`: a sync.json by its id, a device's by its owner (any
  // kind and suffix, so a new file of that device counts).
  /** @param {DriveListedFile[]} files @param {CleanupTarget} target @returns {DriveListedFile[]} */
  function ofTarget(files, target) {
    const DF = window.syncDriveFiles;
    return target.deviceId === null
      ? files.filter((f) => target.files.some((t) => t.id === f.id))
      : files.filter((f) => DF.ownerOf(f.name) === target.deviceId);
  }

  window.syncCleanup = { STALE_MS, MAX_DEVICES, serverNow, pick, stillHolds, ofTarget };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
