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
  const KINDS = Object.freeze(["bookmarks", "settings", "position", "progress", "reading-log", "device"]);
  const NAME_RE = /^(dev-)?(bookmarks|settings|position|progress|reading-log|device)-([0-9a-f-]{36})((-[a-z0-9]+)*)\.json$/;
  // A device's file of any kind, a later build's too: `<kind>-<device id>[-suffix].json`.
  const OWNER_RE = /^(dev-)?([a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})((-[a-z0-9]+)*)\.json$/;
  // The first second (UTC) of year 10000: a read log file name holds a four-digit year (1970-9999).
  const LOG_TIME_END = Date.UTC(10000, 0, 1) / 1000;
  const SCHEMA_VERSION = 1;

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
  // A setting or the reading position: { v, _u } with a time. Merged without one, a value stood over the empty default
  // { v: null, _u: 0 } and stayed in the doc without a time (작업 5).
  /** @param {unknown} x @returns {boolean} */
  const isTimed = (x) => isRecord(x) && isTime(x._u);

  // Whether `data` has the shape of the feature's data (what ownFiles writes, deviceInfo for the device file). What the
  // merge reads apart, entry by entry, is checked as far as a wrong entry would harm the merged doc: a tombstone that is
  // no number made the time of death NaN and dropped the bookmark here without leaving a tombstone (작업 5).
  /** @param {FileKind} kind @param {unknown} data @returns {boolean} */
  function shapeFits(kind, data) {
    switch (kind) {
      case "bookmarks":
        return isRecord(data) && isRecord(data.items) && isRecord(data.tombstones) && Object.values(data.tombstones).every(isTime);
      case "settings": return isRecord(data) && Object.values(data).every(isTimed);
      case "position": return isTimed(data);
      case "reading-log": return Array.isArray(data);
      default: return isRecord(data);
    }
  }

  // The data of a parsed body, or null to skip the file: another schemaVersion, another device than the name's, a data
  // shape not the feature's, or no body (a body that was no JSON is passed as null).
  /** @param {ParsedName} parsed @param {unknown} body @returns {unknown | null} */
  function unwrap(parsed, body) {
    if (!isRecord(body)) return null;
    if (body.schemaVersion !== SCHEMA_VERSION || body.deviceId !== parsed.deviceId) return null;
    return shapeFits(parsed.kind, body.data) ? body.data : null;
  }

  // ── The sync doc split by feature (해석 7) ────────────────────────────────

  /** @param {[string, unknown]} a @param {[string, unknown]} b @returns {number} */
  const byKey = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  // An object's entries in key order, as an object. Object.fromEntries defines each key, so an id "__proto__" stays an
  // entry (an assignment would set the prototype).
  /** @param {object} o @param {(value: any) => unknown} [map] @returns {Record<string, unknown>} */
  const sortedObject = (o, map = (v) => v) => Object.fromEntries(Object.entries(o).sort(byKey).map(([k, v]) => [k, map(v)]));

  // A setting or the reading position as written: a _u that is no finite number goes up as 0, what the merge reads it as
  // (store-v2.js _time). Written as it was, the whole settings file was malformed to every other device (unwrap).
  /** @param {Record<string, unknown>} entry @returns {Record<string, unknown>} */
  const timed = (entry) => (isTime(entry._u) ? entry : { ...entry, _u: 0 });

  // This device's files but the device info file. Top-level fields this build does not know stay on the device. A
  // missing reading position is written as the empty one ({ v: null, _u: 0 }, what the merge reads for none), since
  // unwrap's null means a file to skip; so is one that is no object.
  //
  // The bookmark data is written in one order whatever the doc's: items and tombstones in id order, each item's keys in
  // name order. Saving bookmarks writes the items in tree order (store-v2.js _docWithBookmarks), opening a folder saves
  // them (bookmark-tree.js), and the data hash (dataHash) follows the key order: without it the file went up again with
  // nothing changed. A setting entry that is no object is left out: written, it made other devices skip the whole file.
  /** @param {SyncDoc} doc @param {string} deviceId @returns {{ name: string, kind: FileKind, data: unknown }[]} */
  function ownFiles(doc, deviceId) {
    const items = sortedObject(doc.bookmarks?.items ?? {}, (item) => {
      const { expanded: _expanded, ...rest } = item;
      return sortedObject(rest);
    });
    const tombstones = sortedObject(doc.bookmarks?.tombstones ?? {});
    // In the doc's order, which a save keeps: an unchanged settings file keeps its data hash.
    const settings = Object.fromEntries(Object.entries(doc.settings ?? {})
      .filter((e) => isRecord(e[1])).map(([key, entry]) => [key, timed(/** @type {Record<string, unknown>} */ (entry))]));
    const lastRead = isRecord(doc.lastRead) ? timed(doc.lastRead) : { v: null, _u: 0 };
    const { log, ...progress } = /** @type {ReadingRecord} */ (doc.reading ?? {});
    /** @type {{ name: string, kind: FileKind, data: unknown }[]} */
    const out = [
      { name: ownName("bookmarks", deviceId), kind: "bookmarks", data: { items, tombstones } },
      { name: ownName("settings", deviceId), kind: "settings", data: settings },
      { name: ownName("position", deviceId), kind: "position", data: lastRead },
      { name: ownName("progress", deviceId), kind: "progress", data: progress },
    ];
    // The read log by the UTC year of each read's time (seconds). An entry with no usable time is left out: the merge
    // drops it too. So is one whose year is past 9999 (a time in milliseconds, say): the cycle reads only a four-digit
    // year as a file it writes, and past the Date range the year is NaN. That entry stays in the doc, in no file.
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
    KINDS,
    prefix, legacyName, parseName, ownerOf, ownName,
    wrap, unwrap,
    ownFiles, docFrom,
    deviceInfo,
  };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
