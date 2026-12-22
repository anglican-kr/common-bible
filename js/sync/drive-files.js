// @ts-check
// ── Per-device Drive files: names and format (2단계 계획 작업 2) ─────────────────
// Each device writes one file a feature to appDataFolder and only reads the other devices' files (설계 「드라이브의 파일」,
// ADR-081). This module holds the pure part: the file names, the file body, and the split of the sync document into
// the features' data and back (2단계 계획 해석 7, 10). No Drive request, no storage.
//
//   name:  <prefix><kind>-<device id><suffix>.json — prefix "" on the production host, "dev-" elsewhere
//   body:  {"schemaVersion": 1, "deviceId": "<device id>", "data": <the feature's data>}
//
// The body is a function scope: the unit harness loads this file next to store-v2.js in one vm context as a classic
// script, where top-level names of the two files would collide. store-v2.js is read at call time through
// window.syncStoreV2 for the same reason.

/** @typedef {import("../types.js").SyncDoc} SyncDoc */
/** @typedef {import("../types.js").FileKind} FileKind */
/** @typedef {import("../types.js").ParsedName} ParsedName */
/** @typedef {import("../types.js").DeviceInfoData} DeviceInfoData */
/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */

(function () {
  /** @type {readonly FileKind[]} */
  const KINDS = Object.freeze(["bookmarks", "settings", "position", "progress", "reading-log", "profile", "device"]);
  const NAME_RE = /^(dev-)?(bookmarks|settings|position|progress|reading-log|profile|device)-([0-9a-f-]{36})((-[a-z0-9]+)*)\.json$/;
  // A device's file of any kind, a later build's too: `<kind>-<device id>[-suffix].json`.
  const OWNER_RE = /^(dev-)?([a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})((-[a-z0-9]+)*)\.json$/;
  // The first second (UTC) of year 10000: a read log file name holds a four-digit year (1970-9999).
  const LOG_TIME_END = Date.UTC(10000, 0, 1) / 1000;
  const SCHEMA_VERSION = 1;
  // The profile file's limits (ADR-094 §6): a photo is a 256×256 JPEG data URL, about 30-40 KB; a longer value, or a
  // text entry past PROFILE_TEXT_MAX, skips the file, so a damaged file cannot fill this device's storage.
  const PROFILE_PHOTO_MAX = 200_000;
  const PROFILE_TEXT_MAX = 200;

  /** @param {unknown} x @returns {x is Record<string, unknown>} */
  const isRecord = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

  // ── Names ─────────────────────────────────────────────────────────────────

  // Anything but "" reads as dev: a page where drive-sync.js did not set the prefix leaves the production files alone.
  /** @returns {"" | "dev-"} */
  function prefix() { return window._syncFilePrefix === "" ? "" : "dev-"; }

  /** @returns {string} */
  function legacyName() { return prefix() + "sync.json"; }

  // A feature file of this host: a production page reads no dev- name, a dev page only dev- names.
  /** @param {string} name @returns {ParsedName | null} */
  function parseName(name) {
    const m = typeof name === "string" ? NAME_RE.exec(name) : null;
    if (!m || (m[1] ?? "") !== prefix()) return null;
    return { kind: /** @type {FileKind} */ (m[2]), deviceId: m[3], suffix: m[4] };
  }

  // The device id in the name of a device's file of this host, of any kind (ADR-081 §6: another device's file of any
  // kind makes 「파일도 삭제」 a request). Null for another host's file and for any other name. parseName reads only
  // the kinds this build writes.
  /** @param {string} name @returns {string | null} */
  function ownerOf(name) {
    const m = typeof name === "string" ? OWNER_RE.exec(name) : null;
    if (!m || (m[1] ?? "") !== prefix()) return null;
    return m[3];
  }

  /** @param {FileKind} kind @param {string} deviceId @param {number} [year] @returns {string} */
  function ownName(kind, deviceId, year) {
    return `${prefix()}${kind}-${deviceId}${year === undefined ? "" : `-${year}`}.json`;
  }

  // ── Body ──────────────────────────────────────────────────────────────────

  /** @param {string} deviceId @param {unknown} data @returns {string} */
  function wrap(deviceId, data) {
    return JSON.stringify({ schemaVersion: SCHEMA_VERSION, deviceId, data });
  }

  /** @param {unknown} x @returns {boolean} */
  const isTime = (x) => typeof x === "number" && Number.isFinite(x);

  // A setting or the reading position with a time: a _u that is no finite number reads as 0, what the merge reads it as
  // (store-v2.js _time). Merged without one, a value stood over the empty default { v: null, _u: 0 } and stayed in the
  // doc without a time (2단계 작업 5). ownFiles writes by this rule and unwrap reads by it (4단계 계획 해석 19, ADR-081
  // §2). A new object when the time changes: the body or the doc given stays as it was.
  /** @param {Record<string, unknown>} entry @returns {Record<string, unknown>} */
  const timed = (entry) => (isTime(entry._u) ? entry : { ...entry, _u: 0 });
  // The settings data with every entry timed and an entry that is no object left out, in the data's order. A new object;
  // Object.fromEntries defines each key, so a key "__proto__" stays an entry.
  /** @param {Record<string, unknown>} settings @returns {Record<string, unknown>} */
  const timedSettings = (settings) => Object.fromEntries(Object.entries(settings)
    .filter((e) => isRecord(e[1])).map(([key, entry]) => [key, timed(/** @type {Record<string, unknown>} */ (entry))]));

  // The data of a parsed body, or null to skip the file: another schemaVersion, another device than the name's, a data
  // shape not the feature's, or no body (a body that was no JSON is passed as null). Settings and the reading position
  // are read as ownFiles writes them (timed, timedSettings), as a new object with the body untouched: an earlier build
  // uploaded entries without a time, and skipped, such a file kept its device from being cleaned up and a device that
  // lost its file record from confirming its own settings file (4단계 계획 해석 19). A tombstone that is no number still
  // skips the bookmark file: read as 0, it would bring the bookmark back; merged as it was, the time of death was NaN
  // and dropped the bookmark here without leaving a tombstone (2단계 작업 5).
  /** @param {ParsedName} parsed @param {unknown} body @returns {unknown | null} */
  function unwrap(parsed, body) {
    if (!isRecord(body)) return null;
    if (body.schemaVersion !== SCHEMA_VERSION || body.deviceId !== parsed.deviceId) return null;
    const data = body.data;
    switch (parsed.kind) {
      case "bookmarks":
        return isRecord(data) && isRecord(data.items) && isRecord(data.tombstones) && Object.values(data.tombstones).every(isTime) ? data : null;
      case "settings": return isRecord(data) ? timedSettings(data) : null;
      case "position": return isRecord(data) ? { ...timed(data) } : null;
      case "reading-log": return Array.isArray(data) ? data : null;
      case "profile": return profileData(data);
      default: return isRecord(data) ? data : null;
    }
  }

  // The profile file's data as read (ADR-094 §6), or null to skip the file: every entry an object whose value is a string
  // (the photo within PROFILE_PHOTO_MAX, any other entry within PROFILE_TEXT_MAX) or null, read timed as the settings. A
  // new object; the body stays as it was.
  /** @param {unknown} data @returns {Record<string, unknown> | null} */
  function profileData(data) {
    if (!isRecord(data)) return null;
    for (const [key, entry] of Object.entries(data)) {
      if (!isRecord(entry)) return null;
      const v = entry.v;
      if (v === null || v === undefined) continue;
      if (typeof v !== "string" || v.length > (key === "photo" ? PROFILE_PHOTO_MAX : PROFILE_TEXT_MAX)) return null;
    }
    return timedSettings(data);
  }

  // Whether the profile holds anything set (ADR-094 §6): an entry with a value or a time. A device that never set one
  // writes no profile file.
  /** @param {Record<string, unknown>} profile */
  const profileSet = (profile) => Object.values(profile)
    .some((e) => isRecord(e) && ((e.v !== null && e.v !== undefined) || (isTime(e._u) && e._u !== 0)));

  // ── The sync doc split by feature (해석 7) ────────────────────────────────

  /** @param {[string, unknown]} a @param {[string, unknown]} b @returns {number} */
  const byKey = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  // An object's entries in key order, as an object. Object.fromEntries defines each key, so an id "__proto__" stays an
  // entry (an assignment would set the prototype).
  /** @param {object} o @param {(value: any) => unknown} [map] @returns {Record<string, unknown>} */
  const sortedObject = (o, map = (v) => v) => Object.fromEntries(Object.entries(o).sort(byKey).map(([k, v]) => [k, map(v)]));

  // This device's files but the device info file. Top-level fields this build does not know stay on the device. A
  // missing reading position is written as the empty one ({ v: null, _u: 0 }, what the merge reads for none), since
  // unwrap's null means a file to skip; so is one that is no object.
  //
  // The bookmark data is written in one order whatever the doc's: items and tombstones in id order, each item's keys in
  // name order. Saving bookmarks writes the items in tree order (store-v2.js _docWithBookmarks), opening a folder saves
  // them (bookmark-tree.js), and the data hash (dataHash) follows the key order: without it the file went up again with
  // nothing changed. A setting entry that is no object is left out: written, it made other devices skip the whole file.
  //
  // The read log files are built from `log`, the entries the cycle read from the user-data DB merged with those it
  // received, never from the doc's reading.log (the legacy field, 5단계 계획 해석 4). A null log (the cycle could not
  // read the DB or put the received entries in it, 해석 7) gives no read log file. The progress file holds no log either
  // way.
  /**
   * @param {SyncDoc} doc @param {string} deviceId @param {unknown[] | null} log
   * @returns {{ name: string, kind: FileKind, data: unknown }[]}
   */
  function ownFiles(doc, deviceId, log) {
    const items = sortedObject(doc.bookmarks?.items ?? {}, (item) => {
      const { expanded: _expanded, ...rest } = item;
      return sortedObject(rest);
    });
    const tombstones = sortedObject(doc.bookmarks?.tombstones ?? {});
    // In the doc's order, which a save keeps: an unchanged settings file keeps its data hash.
    const settings = timedSettings(doc.settings ?? {});
    const lastRead = isRecord(doc.lastRead) ? timed(doc.lastRead) : { v: null, _u: 0 };
    const { log: _legacyLog, ...progress } = /** @type {ReadingRecord} */ (doc.reading ?? {});
    /** @type {{ name: string, kind: FileKind, data: unknown }[]} */
    const out = [
      { name: ownName("bookmarks", deviceId), kind: "bookmarks", data: { items, tombstones } },
      { name: ownName("settings", deviceId), kind: "settings", data: settings },
      { name: ownName("position", deviceId), kind: "position", data: lastRead },
      { name: ownName("progress", deviceId), kind: "progress", data: progress },
    ];
    // The read log by the UTC year of each read's time (seconds). An entry with no usable time is left out: the merge
    // drops it too. So is one whose year is past 9999 (a time in milliseconds, say): the cycle reads only a four-digit
    // year as a file it writes, and past the Date range the year is NaN. That entry is in no file.
    /** @type {Map<number, unknown[]>} */
    const years = new Map();
    for (const entry of Array.isArray(log) ? log : []) {
      const t = Array.isArray(entry) ? entry[0] : undefined;
      if (typeof t !== "number" || !Number.isFinite(t) || t < 0 || t >= LOG_TIME_END) continue;
      const year = new Date(t * 1000).getUTCFullYear();
      const list = years.get(year);
      if (list) list.push(entry); else years.set(year, [entry]);
    }
    for (const year of [...years.keys()].sort((a, b) => a - b)) {
      out.push({ name: ownName("reading-log", deviceId, year), kind: "reading-log", data: years.get(year) });
    }
    // The profile last, and only once it was set (ADR-094 §6): timed and with an entry that is no object left out, as
    // the settings.
    const profile = isRecord(doc.profile) ? timedSettings(doc.profile) : {};
    if (profileSet(profile)) out.push({ name: ownName("profile", deviceId), kind: "profile", data: profile });
    return out;
  }

  // A sync doc holding one feature's data, for store-v2's merge. The other features are left empty; the merge reads a
  // missing setting as { v: null, _u: 0 }. An empty progress adds no reading record, so a device that never read keeps
  // none. The device info file holds no synced data.
  /** @param {FileKind} kind @param {unknown} data @returns {SyncDoc} */
  function docFrom(kind, data) {
    /** @type {SyncDoc} */
    const doc = {
      bookmarks: { items: {}, tombstones: {} },
      settings: /** @type {SyncDoc["settings"]} */ ({}),
      lastRead: { v: null, _u: 0 },
    };
    switch (kind) {
      case "bookmarks": doc.bookmarks = /** @type {SyncDoc["bookmarks"]} */ (data); break;
      case "settings": doc.settings = /** @type {SyncDoc["settings"]} */ (data); break;
      case "position": doc.lastRead = /** @type {SyncDoc["lastRead"]} */ (data); break;
      case "progress":
        if (isRecord(data) && Object.keys(data).length) doc.reading = /** @type {ReadingRecord} */ (data);
        break;
      case "reading-log": doc.reading = { log: /** @type {ReadingRecord["log"]} */ (data) }; break;
      case "profile": doc.profile = /** @type {SyncDoc["profile"]} */ (data); break;
    }
    return doc;
  }

  // ── Device info (해석 10) ─────────────────────────────────────────────────

  // A rough guess from the user agent. iPadOS Safari sends the Mac's string, so an iPad reads as a Mac (설계). The
  // order matters: an iPhone's string says "like Mac OS X", Android's says "Linux", and Edge's and Samsung's say
  // "Chrome" and "Safari".
  /** @param {string} ua @returns {DeviceInfoData["platform"]["os"]} */
  function osOf(ua) {
    if (/iPhone|iPad|iPod/.test(ua)) return "ios";
    if (/Android/.test(ua)) return "android";
    if (/Macintosh|Mac OS X/.test(ua)) return "macos";
    if (/Windows/.test(ua)) return "windows";
    if (/Linux|X11/.test(ua)) return "linux";
    return "other";
  }

  /** @param {string} ua @returns {DeviceInfoData["platform"]["browser"]} */
  function browserOf(ua) {
    if (/SamsungBrowser\//.test(ua)) return "samsung";
    if (/Edg(e|A|iOS)?\//.test(ua)) return "edge";
    if (/Firefox\/|FxiOS\//.test(ua)) return "firefox";
    if (/Chrome\/|CriOS\//.test(ua)) return "chrome";
    if (/Safari\/|AppleWebKit\//.test(ua)) return "safari";
    return "other";
  }

  /**
   * @param {{ ua: string, standalone: boolean, appVersion: string, firstConnected: string, deleteRequested?: boolean }} o
   * @returns {DeviceInfoData}
   */
  function deviceInfo({ ua, standalone, appVersion, firstConnected, deleteRequested }) {
    const text = typeof ua === "string" ? ua : "";
    /** @type {DeviceInfoData} */
    const info = {
      platform: { os: osOf(text), browser: browserOf(text), standalone: standalone === true },
      firstConnected, appVersion,
    };
    if (deleteRequested === true) info.deleteRequested = true;
    return info;
  }

  window.syncDriveFiles = {
    KINDS, PROFILE_PHOTO_MAX, PROFILE_TEXT_MAX,
    prefix, legacyName, parseName, ownerOf, ownName,
    wrap, unwrap,
    ownFiles, docFrom,
    deviceInfo,
  };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
