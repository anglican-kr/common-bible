// @ts-check
// ── Sync Store v2 ─────────────────────────────────────────────────────────────
// Per-record mtime (_u) + tombstones + flat-map bookmark storage.
// Provides: loadLocal, saveLocal, loadBookmarks, saveBookmarks, save*/lastRead,
//           migrateLegacyIfNeeded, mergeDocs, mergeAll, buildSyncPayload, applyToLegacyKeys,
//           dataHash/docHashMatches (the doc hash), renewDeviceId,
//           saveBaseIds/clearBaseIds/goneFromDrive (the base list), fitsStorage (the storage budget).
//
// v2 layout in localStorage:
//   "bible-sync-meta"       { schemaVersion: 2, deviceId }
//   "bible-sync-doc-hash"   "s2:" + cyrb53 of the doc text saveLocal last wrote
//   "bible-bookmarks-v2"    { bookmarks: {items, tombstones}, settings, lastRead, reading }
//   "bible-drive-base-ids"  { fileId, at, days: { [day]: [id, …] } } — this device only, never uploaded

/** @typedef {import("../types.js").SyncDoc}            SyncDoc */
/** @typedef {import("../types.js").SyncFlatItem}       SyncFlatItem */
/** @typedef {import("../types.js").BookmarkTreeNode}   BookmarkTreeNode */
/** @typedef {import("../types.js").SettingKey}         SettingKey */
/** @typedef {import("../types.js").LastReadValue}      LastReadValue */
/** @typedef {import("../types.js").SaveOutcome}        SaveOutcome */
/** @typedef {import("../types.js").ReadingRecord}      ReadingRecord */
/** @typedef {import("../types.js").ReadingPartial}     ReadingPartial */
/** @typedef {import("../types.js").ReadingLogEntry}    ReadingLogEntry */
/** @typedef {import("../types.js").DriveBaseIds}       DriveBaseIds */
/** @typedef {import("../types.js").BaseIdsOutcome}     BaseIdsOutcome */

const _META_KEY  = "bible-sync-meta";
const _STORE_KEY = "bible-bookmarks-v2";
const _LEGACY_BM_KEY = "bible-bookmarks";

/** @type {Record<SettingKey, string>} */
const _SETTING_LS_KEYS = {
  fontSize:        "bible-font-size",
  colorScheme:     "bible-color-scheme",
  theme:           "bible-theme",
  bookOrder:       "bible-book-order",
  startupBehavior: "bible-startup",
  startPage:       "bible-start-page",
  citeShow:        "bible-cite-show",
  audioShow:       "bible-audio-show",
  audioContinuous: "bible-audio-continuous",
  lectionaryAltShow: "bible-lectionary-alt-show",
  officeBody:      "bible-office-body",
  officeCanticles: "bible-office-canticles",
  baptismalSaint:  "bible-baptismal-saint",
  parish:          "bible-parish",
};
const _LR_KEY = "bible-last-read";

/**
 * A legacy setting value as the sync document stores it. JSON where the value reads back to the same text ("18" → 18,
 * "true" → true), the stored string otherwise — so an opaque string that happens to parse as a number (a church id
 * such as "2345e6" → 2345000000, "2e9999" → Infinity, written back as "null"; ADR-041 §6) stays as stored. This
 * matches applyToLegacyKeys, which writes a string as is and anything else as JSON.
 * @param {string} raw @returns {unknown}
 */
function _legacySettingValue(raw) {
  try {
    const v = JSON.parse(raw);
    return JSON.stringify(v) === raw ? v : raw;
  } catch {
    return raw;
  }
}

// ── Device ID ─────────────────────────────────────────────────────────────────

/** @returns {string} */
function _uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

/** @type {{ schemaVersion: 2; deviceId: string } | null} */
let _unsavedMeta = null;
// Whether _unsavedMeta replaces the stored id (renewDeviceId) rather than standing in for none: the stored one is then
// another device's too, and is not read again.
let _unsavedRenews = false;

// A full storage refuses even this small write. The id then lasts for the page load instead of throwing: drive-sync.js
// reads it as it loads (createSyncMachine), before app.js, and a throw there left the page without sync.
/** @returns {{ schemaVersion: 2; deviceId: string }} */
function _getOrCreateMeta() {
  if (!_unsavedRenews) {
    try {
      const m = JSON.parse(localStorage.getItem(_META_KEY) ?? "null");
      if (m?.schemaVersion === 2 && m.deviceId) return m;
    } catch {}
  }
  /** @type {{ schemaVersion: 2; deviceId: string }} */
  const meta = _unsavedMeta ?? { schemaVersion: 2, deviceId: _uuid() };
  try {
    localStorage.setItem(_META_KEY, JSON.stringify(meta));
    _unsavedMeta = null;
    _unsavedRenews = false;
  } catch { _unsavedMeta = meta; }
  return meta;
}

/** @returns {string} */
function getDeviceId() { return _getOrCreateMeta().deviceId; }

// A new id for this device, when another device turned out to use the same one (a restored backup; 2단계 계획 해석 6).
// A refused write keeps it for the page load, as _getOrCreateMeta does, and tries the write again at the next read.
/** @returns {string} */
function renewDeviceId() {
  _unsavedMeta = { schemaVersion: 2, deviceId: _uuid() };
  _unsavedRenews = true;
  return _getOrCreateMeta().deviceId;
}

// ── Account guard ─────────────────────────────────────────────────────────────
// 기억한 계정이 이 페이지가 아는 계정과 다르면(다른 탭이 다른 계정으로 로그인했다) 계정 데이터를 쓰지 않는다(ADR-082 §2).
// 그 페이지는 다시 불러오기 전이고, 메모리에는 앞 계정 때의 북마크 트리가 있으며, 북마크 저장은 문서 전체를 쓴다.
// accounts.js loads after this file; with no accounts module (unit tests of this file alone) every write goes ahead.
/** @returns {boolean} */
function _accountWritable() {
  const accounts = window.syncAccounts;
  return !accounts || accounts.writable();
}

// ── Flat-map helpers ──────────────────────────────────────────────────────────

// An id-keyed map's own entry, or undefined. Items and tombstones are plain objects keyed by id, and a plain object
// answers every name it inherits from Object.prototype (toString, constructor, …) with a function — an id the
// import check (ADR-040) leaves out, but one a pre-check import (1.6.4 and before) still brings in through sync.
/**
 * @template T
 * @param {{ [id: string]: T } | undefined} map
 * @param {string} id
 * @returns {T | undefined}
 */
function _own(map, id) {
  return map != null && Object.hasOwn(map, id) ? map[id] : undefined;
}

// The time an edit records: this device's clock, or one past the times the record already holds, whichever is larger.
// The merge keeps the copy with the later time, so an edit made after receiving another device's copy stays even when
// this device's clock is behind (known-issues §39). 기록마다 그 기록의 이전 시각만 본다(사용자 결정 2026-10-30): 문서
// 전체의 가장 늦은 시각을 보면, 시각이 빠른 기기 하나가 모든 기록의 새 시각을 그 시각보다 늦게 만든다.
// A value that is not a finite number counts as 0: a numeric string from a damaged file would concatenate
// ("9999999999999" + 1) and push the new time thousands of years ahead.
/** @param {number} now @param {...unknown} prev @returns {number} */
function _after(now, ...prev) {
  let m = 0;
  for (const p of prev) if (typeof p === "number" && Number.isFinite(p) && p > m) m = p;
  return Math.max(now, m + 1);
}

// A record's time to compare: one that is not a finite number counts as 0, as in _after.
/** @param {unknown} t @returns {number} */
function _time(t) { return typeof t === "number" && Number.isFinite(t) ? t : 0; }

// Recursively walk a bookmark tree and produce a flat {[id]: node} map.
// Each node gets parentId and _order; _u is preserved if already set.
/**
 * @param {BookmarkTreeNode[]} nodes
 * @param {string | null} parentId
 * @param {{ [id: string]: SyncFlatItem }} out
 * @param {number} now
 * @returns {{ [id: string]: SyncFlatItem }}
 */
function _flattenTree(nodes, parentId, out, now) {
  let order = 0;
  /** @param {BookmarkTreeNode[]} level */
  const place = (level) => level.forEach((node) => {
    // Assigning "__proto__" would rewrite `out`'s prototype instead of adding an entry, so the store does not hold
    // this id (mergeDocs skips it too). A folder of that id gives its place to what it holds: dropped with it, they
    // would turn into tombstones on the next save and vanish from every device (PR #438 review).
    if (node.id === "__proto__") {
      if (Array.isArray(node.children)) place(node.children);
      return;
    }
    // `children` and `_u` are stripped/overridden; everything else is spread as-is.
    const { children, ...rest } = /** @type {BookmarkTreeNode & { _u?: number }} */ (node);
    out[node.id] = /** @type {SyncFlatItem} */ ({
      ...rest,
      parentId: parentId ?? null,
      _order:   order++,
      _u:       rest._u ?? now,
    });
    if (Array.isArray(children) && children.length) {
      _flattenTree(children, node.id, out, now);
    }
  });
  place(nodes);
  return out;
}

/** @param {string} a @param {string} b @returns {number} */
function _idOrder(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

// Siblings in display order. Equal values break on id: two devices that each move an item to the front give both the
// same value, and the document's key order (each merge puts its own keys first) showed them differently per device
// (4th review).
/** @param {SyncFlatItem} a @param {SyncFlatItem} b @returns {number} */
function _siblingOrder(a, b) { return (a._order ?? 0) - (b._order ?? 0) || _idOrder(a.id, b.id); }

// Reconstruct a bookmark tree from a flat map. Every item shows once, in a tree that depends on the items alone, not
// on the order of the map's keys — so every device draws one document the same way.
// Tombstoned items must already be filtered out before calling.
/**
 * @param {{ [id: string]: SyncFlatItem }} items
 * @returns {BookmarkTreeNode[]}
 */
function bookmarkTreeFromFlat(items) {
  const nodes = Object.values(items);
  // A Map, not a plain object: every id is looked up here as a parent, and a plain object's inherited names
  // (toString …) made the whole list fail to load (known-issues §15.2).
  /** @type {Map<string, SyncFlatItem[]>} */
  const byParent = new Map();
  for (const node of nodes) {
    const p = node.parentId ?? "";
    const siblings = byParent.get(p);
    if (siblings) siblings.push(node);
    else byParent.set(p, [node]);
  }
  /** @type {Set<SyncFlatItem>} */
  const placed = new Set();
  /** @param {SyncFlatItem} flat @returns {BookmarkTreeNode} */
  function place(flat) {
    placed.add(flat);
    const { parentId: _p, _order: _o, _u: _t, ...rest } = flat;
    const kids = build(rest.id);
    if (kids.length)             return /** @type {BookmarkTreeNode} */ ({ ...rest, children: kids });
    if (rest.type === "folder")  return /** @type {BookmarkTreeNode} */ ({ ...rest, children: [] });
    return /** @type {BookmarkTreeNode} */ (rest);
  }
  /** @param {string} parentId @returns {BookmarkTreeNode[]} */
  function build(parentId) {
    return (byParent.get(parentId) ?? [])
      .filter((node) => !placed.has(node))   // going round, a cycle comes back to its head, placed first
      .sort(_siblingOrder)
      .flatMap((node) => (placed.has(node) ? [] : [place(node)]));   // placed meanwhile: two records share an id
  }
  const tree = build("");

  // What the top level does not reach shows after it (부모 잃은 항목은 맨 위 항목 뒤에 보인다, 사용자 결정 2026-11-07).
  // Its parent was deleted on another device while this one was put in it, or it is "__proto__", which no item has
  // (_flattenTree) but an older build left as the parent of what such a folder held. Or two devices moved two folders
  // into each other unawares, and the merge made each the other's parent. Left out, it showed nowhere, and the next
  // save tombstoned it and all it holds on every device (known-issues §32, PR #438 review). Not mixed in with the top
  // level: its _order was counted under its parent, and the untouched top-level items it reordered would take new
  // times that beat other devices' edits (2nd review).
  // Each item left heads a group or leads to one: walking up, it meets a parent that is no item here (it heads the
  // group of that parent's id), or comes round a cycle. A cycle is cut at its record with the earliest time (the
  // smaller id when equal): the merge keeps the later copy of a record, and here the later records' parents stand.
  /** @type {Map<string, SyncFlatItem>} */
  const byId = new Map(nodes.map((node) => [node.id, node]));
  /** @type {Map<SyncFlatItem, SyncFlatItem>} */
  const headOf = new Map();
  for (const start of nodes) {
    if (placed.has(start) || headOf.has(start)) continue;
    /** @type {SyncFlatItem[]} */
    const path = [];
    /** @type {Map<SyncFlatItem, number>} */
    const seen = new Map();
    /** @type {SyncFlatItem} */
    let node = start;
    /** @type {SyncFlatItem} */
    let head;
    for (;;) {
      const known = headOf.get(node);
      if (known) { head = known; break; }
      const at = seen.get(node);
      if (at !== undefined) {
        head = path.slice(at).reduce((a, b) => {
          const ta = _time(a._u), tb = _time(b._u);
          return tb < ta || (tb === ta && b.id < a.id) ? b : a;
        });
        break;
      }
      seen.set(node, path.length);
      path.push(node);
      const parent = byId.get(node.parentId ?? "");
      if (!parent || placed.has(parent)) { head = node; break; }
      node = parent;
    }
    for (const n of path) headOf.set(n, head);
  }
  // Grouped by the parent each head names, in id order (an app id starts with its creation time in base 36, so mostly
  // the folder made first comes first; "__proto__" sorts before those); within a group as siblings are.
  const heads = [...new Set(headOf.values())]
    .sort((a, b) => _idOrder(a.parentId ?? "", b.parentId ?? "") || _siblingOrder(a, b));
  for (const head of heads) if (!placed.has(head)) tree.push(place(head));
  return tree;
}

// ── Empty document ────────────────────────────────────────────────────────────

/** @returns {SyncDoc} */
function _emptyDoc() {
  return {
    bookmarks: { items: {}, tombstones: {} },
    settings: {
      fontSize:        { v: null, _u: 0 },
      colorScheme:     { v: null, _u: 0 },
      theme:           { v: null, _u: 0 },
      bookOrder:       { v: null, _u: 0 },
      startupBehavior: { v: null, _u: 0 },
      startPage:       { v: null, _u: 0 },
      citeShow:        { v: null, _u: 0 },
      audioShow:       { v: null, _u: 0 },
      audioContinuous: { v: null, _u: 0 },
      lectionaryAltShow: { v: null, _u: 0 },
      officeBody:      { v: null, _u: 0 },
      officeCanticles: { v: null, _u: 0 },
      baptismalSaint:  { v: null, _u: 0 },
      parish:          { v: null, _u: 0 },
    },
    lastRead: { v: null, _u: 0 },
  };
}

// ── Load / Save ───────────────────────────────────────────────────────────────

// A store not written yet reads as the one migrateLegacyIfNeeded writes, and a store with no bookmark record takes the
// legacy key's list: a move the browser refused left no store, the reading position then wrote one with an empty
// list, migration took the key for done, and the next bookmark save put that list over the legacy one (known-issues
// §34). A bookmark save writes the whole document, so until one fits the list stays in the legacy key and shows from
// there. Settings and the reading position are saved without it (_load(false)) — a document with no bookmark record
// leaves the move to be done, and saved with it they were refused, then lost to the stored values once the move went
// through (pre-PR review).
/** @param {boolean} withLegacyList @returns {SyncDoc} */
function _load(withLegacyList) {
  try {
    const raw = localStorage.getItem(_STORE_KEY);
    if (!raw) return _docFromLegacyKeys(withLegacyList);
    const doc = JSON.parse(raw);
    if (withLegacyList && _holdsNoBookmarks(doc)) _addLegacyItems(doc.bookmarks.items);
    return doc;
  } catch {}
  return _emptyDoc();
}

/** @returns {SyncDoc} */
function loadLocal() { return _load(true); }

/** @param {unknown} err @returns {boolean} */
function _isQuotaError(err) {
  return /** @type {{ name?: unknown } | null} */ (err)?.name === "QuotaExceededError";
}

// Says what the write came to rather than swallowing a refusal: bookmark saves and the sync's merge result tell the
// user (known-issues §15.4). Settings and the reading position still ignore it.
// A full storage gives up the base list first and tries once more: nothing decides on the list yet, and the next
// saved merge writes it again when it fits the budget (saveBaseIds; 저장 공간이 부족하면 목록을 지운다, 사용자 결정
// 2026-10-31).
/** @param {SyncDoc} doc @returns {SaveOutcome} */
function saveLocal(doc) {
  if (!_accountWritable()) return "failed";
  let text;
  try { text = JSON.stringify(doc); } catch { return "failed"; }
  /** @returns {SaveOutcome} */
  const write = () => {
    try {
      localStorage.setItem(_STORE_KEY, text);
      return "saved";
    } catch (err) {
      return _isQuotaError(err) ? "full" : "failed";
    }
  };
  let outcome = write();
  if (outcome === "full" && _dropBaseIds()) outcome = write();
  if (outcome === "saved") _writeDocHash(text);
  return outcome;
}

// ── Doc hash ──────────────────────────────────────────────────────────────────
// The hash of the text saveLocal last wrote, so a start can tell whether the doc changed under another build — an older
// one saves without it, or one rolled back to (2단계 계획 해석 2). A refused write removes the key: the next start then
// reads the doc as changed, the safe side.
const _DOC_HASH_KEY = "bible-sync-doc-hash";
const _DOC_HASH_PREFIX = "s2:";

/** @param {string} text */
function _writeDocHash(text) {
  try {
    localStorage.setItem(_DOC_HASH_KEY, _DOC_HASH_PREFIX + _cyrb53(text));
  } catch {
    try { localStorage.removeItem(_DOC_HASH_KEY); } catch {}
  }
}

// Whether the stored doc is the one saveLocal last wrote. No doc and no hash match (nothing was saved); a storage that
// cannot be read does not.
/** @returns {boolean} */
function docHashMatches() {
  try {
    const text = localStorage.getItem(_STORE_KEY);
    const hash = localStorage.getItem(_DOC_HASH_KEY);
    if (text === null || hash === null) return text === hash;
    return hash === _DOC_HASH_PREFIX + _cyrb53(text);
  } catch { return false; }
}

// The hash of one feature's data, to compare on this device alone (2단계 계획 해석 1, 5): the key order need not be
// settled, and JSON.stringify does not fail on what was read from storage, where _stableJson can (deep values).
/** @param {unknown} value @returns {string} */
function dataHash(value) {
  return _cyrb53(JSON.stringify(value) ?? "null");
}

// ── Storage budget ────────────────────────────────────────────────────────────
// What the app checks a save against before writing it: Safari's quota — 5 MiB per origin counted in bytes, 2 bytes a
// character once any Korean is in the text (WebKit `localStorageQuotaInBytes` · `String::sizeInBytes`; WebKit 26.4
// measures the same), the strictest engine. Chromium counts characters (5,242,880), so this is half its room; kept for
// every engine, as sync carries the list to the user's other devices. Past the quota, saving failed silently
// (saveBookmarks swallowed it until known-issues §15.4): 「덮어썼습니다」 over the old list, later edits lost, another
// device's sync stopped (PR #359 review).
const _STORAGE_QUOTA_BYTES = 5 * 1024 * 1024;
// Left free for what the app saves next without checking — about 90 bookmarks (714 bytes each, both copies), and the
// small values written straight to localStorage whose refusal is dropped silently (search history, audio position,
// sort state).
const _STORAGE_HEADROOM_BYTES = 64 * 1024;

// Whether localStorage holding `chars` characters, keys and values, stays within the budget. The bookmark import
// (bookmark-import.js _fitsStorage, ADR-040) and the base list (saveBaseIds) both ask here, so the two cannot drift
// apart (사용자 결정 2026-11-01).
/** @param {number} chars @returns {boolean} */
function fitsStorage(chars) {
  return 2 * chars <= _STORAGE_QUOTA_BYTES - _STORAGE_HEADROOM_BYTES;
}

// The characters localStorage holds, keys and values, leaving out the key `except`.
/** @param {string} except @returns {number} */
function _storedChars(except) {
  let chars = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key === null || key === except) continue;
    chars += key.length + (localStorage.getItem(key) ?? "").length;
  }
  return chars;
}

// ── Base list ─────────────────────────────────────────────────────────────────
// The bookmark ids alive in the Drive file this device last downloaded and merged, each under the day this device
// first saw it in that file. It lives on this device only and names the file it was read from: another file (made
// again after 「파일도 삭제」, or another account's) starts a new list.
// 1단계(사용자 결정 2026-10-31): 목록을 저장만 하고 병합 판단에는 쓰지 않는다. 2단계에서는 이 기기에는 살아 있는데
// 드라이브에는 항목도 삭제 기록도 없는 북마크를, 목록에 있고 처음 본 지 30일이 넘었으면 다른 기기에서 지운 것으로 볼
// 계획이다(30일 규칙). 그때까지는 그런 북마크의 수만 센다(goneFromDrive).
// Days are whole days of this device's clock since 1970-01-01 (UTC), grouped so an id costs its own characters only.
const _BASE_KEY = "bible-drive-base-ids";
const _DAY_MS = 864e5;
// The age past which the first-seen-30-days rule would read a missing bookmark as deleted elsewhere: more than this
// many whole days between the day it was first seen and today, so at least 30 days have passed (a day key covers the
// whole day).
const _BASE_AGE_DAYS = 30;

/** @returns {number} */
function _today() { return Math.floor(Date.now() / _DAY_MS); }

/** @returns {boolean} true when there was a list and it is gone */
function _dropBaseIds() {
  try {
    if (localStorage.getItem(_BASE_KEY) === null) return false;
    localStorage.removeItem(_BASE_KEY);
    return true;
  } catch { return false; }
}

/** @returns {boolean} true when there was a list and it is gone */
function clearBaseIds() { return _dropBaseIds(); }

/** @returns {Partial<DriveBaseIds> | null} the stored record as parsed, or null when there is none or it is not JSON */
function _readBase() {
  try {
    const rec = JSON.parse(localStorage.getItem(_BASE_KEY) ?? "null");
    return rec && typeof rec === "object" ? rec : null;
  } catch { return null; }
}

// The stored list as id → day first seen, or null when there is none for `fileId`. A malformed list reads as none.
// An id under two days keeps the earlier one.
/** @param {string} fileId @param {Partial<DriveBaseIds> | null} [rec] @returns {Map<string, number> | null} */
function _loadBaseIds(fileId, rec = _readBase()) {
  try {
    if (!rec || rec.fileId !== fileId) return null;
    const days = rec.days;
    if (!days || typeof days !== "object") return null;
    /** @type {Map<string, number>} */
    const seen = new Map();
    for (const [key, ids] of Object.entries(days)) {
      const day = Number(key);
      if (!Number.isInteger(day) || !Array.isArray(ids)) continue;
      for (const id of ids) {
        if (typeof id !== "string") continue;
        const prev = seen.get(id);
        if (prev === undefined || day < prev) seen.set(id, day);
      }
    }
    return seen;
  } catch { return null; }
}

// Ids of the bookmark items (folders too) a document holds alive: its time is later than its id's tombstone, the
// same test mergeDocs makes. "__proto__" is left out, as the merge leaves it out.
/** @param {SyncDoc} doc @returns {string[]} */
function _aliveIds(doc) {
  const items = doc?.bookmarks?.items ?? {};
  const tombs = doc?.bookmarks?.tombstones ?? {};
  /** @type {string[]} */
  const out = [];
  for (const [id, node] of Object.entries(items)) {
    if (id === "__proto__" || !node) continue;
    if (node._u > (_own(tombs, id) ?? -Infinity)) out.push(id);
  }
  return out;
}

// Writes the list from `remote`, the file just downloaded — not from what is uploaded next: Drive does not guard
// writes (known-issues §42), so an upload can be overwritten by a device that never saw it, and an id this device
// only sent must not read as one Drive held. An id the previous list (same file) held keeps its day, a new one gets
// today, and one the file no longer holds drops out. A refused write leaves no list rather than an old one.
// 기준 목록도 64 KiB 여유를 지킨다(사용자 결정 2026-11-01): a list that would leave localStorage past the budget the
// import keeps (fitsStorage) is not saved, and the one stored is removed too, as before the list existed. Every saved
// merge writes the list again, so on a nearly full device it took the headroom an import had left, and the small
// writes that drop a refusal silently were refused.
// 기록하는 날은 뒤로 가지 않는다(사용자 결정 2026-10-31). `at` never goes below the previous list's (whatever file it
// names), and a new id gets the day of that time when the clock reads earlier: an id first seen while the clock was
// set back (a phone whose clock fell to 1970 on a flat battery) would otherwise read as long seen once the clock is
// fixed, and stage 2 would drop it without its 30 days. The guard goes with the list (a full storage, an import that
// fits only without the list, the budget above or 「파일도 삭제」 removes it); stage 2 settles the device clock as a whole
// (사용자 결정 2026-11-01).
/**
 * @param {string} fileId @param {SyncDoc} remote
 * @returns {BaseIdsOutcome} "saved"; "headroom" when the list was left out for the budget; "refused" when localStorage
 *   threw (the write refused, or storage blocked). Both leave no list.
 */
function saveBaseIds(fileId, remote) {
  try {
    const stored = _readBase();
    const prev = _loadBaseIds(fileId, stored);
    const prevAt = typeof stored?.at === "number" && Number.isFinite(stored.at) ? stored.at : 0;
    const at = Math.max(Date.now(), prevAt);
    const today = Math.floor(at / _DAY_MS);
    /** @type {DriveBaseIds} */
    const rec = { fileId, at, days: {} };
    for (const id of _aliveIds(remote)) {
      const day = prev?.get(id) ?? today;
      (rec.days[day] ??= []).push(id);
    }
    const text = JSON.stringify(rec);
    if (!fitsStorage(_storedChars(_BASE_KEY) + _BASE_KEY.length + text.length)) {
      _dropBaseIds();
      return "headroom";
    }
    localStorage.setItem(_BASE_KEY, text);
    return "saved";
  } catch {
    _dropBaseIds();
    return "refused";
  }
}

// The bookmarks the first-seen-30-days rule would drop in this merge: shown on this device, held by `remote` neither as
// an item nor as a tombstone, and in the list of this same file for more than _BASE_AGE_DAYS days. Stage 1 only counts
// them; the merge keeps them as before.
/** @param {string} fileId @param {SyncDoc} local @param {SyncDoc} remote @returns {string[]} */
function goneFromDrive(fileId, local, remote) {
  try {
    const seen = _loadBaseIds(fileId);
    if (!seen?.size) return [];
    const today = _today();
    const rItems = remote?.bookmarks?.items ?? {};
    const rTombs = remote?.bookmarks?.tombstones ?? {};
    return _aliveIds(local).filter((id) => {
      if (Object.hasOwn(rItems, id) || Object.hasOwn(rTombs, id)) return false;
      const day = seen.get(id);
      return day !== undefined && today - day > _BASE_AGE_DAYS;
    });
  } catch { return []; }
}

// ── Bookmark CRUD (tree ↔ flat-map) ──────────────────────────────────────────

// Stable content fingerprint for conflict detection (excludes positional fields).
/**
 * @param {SyncFlatItem} node
 * @returns {string}
 */
function _contentKey(node) {
  // createdAt/updatedAt are content: include them so an edit that bumps only
  // updatedAt (e.g. a no-op re-save) still bumps _u and therefore syncs. Without
  // this, "수정한 날짜" could change locally yet never propagate after merge.
  const { id, type, name, bookId, chapter, vref, verseSpec, color, label, note, createdAt, updatedAt } = node;
  return JSON.stringify({ id, type, name, bookId, chapter, vref, verseSpec, color, label, note, createdAt, updatedAt });
}

// The _order values for one list of siblings, in display order. `stored[i]` is that sibling's stored _order if it sat
// under the same parent before, else undefined. The longest run of stored values that still increases keeps them;
// the rest (moved or new) get values between their kept neighbours: steps of 1 from the left neighbour when they fit
// below the right one, else even fractions. When the numbers can no longer be told apart, the list is renumbered from 0.
/** @param {Array<number | undefined>} stored @returns {number[]} */
function _keepOrders(stored) {
  const n = stored.length;
  /** @type {number[]} */
  const tails = [];   // tails[k]: index ending the best increasing run of length k + 1
  const prev = new Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const v = stored[i];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (/** @type {number} */ (stored[tails[mid]]) < v) lo = mid + 1; else hi = mid; }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const keep = new Array(n).fill(false);
  for (let i = tails.length ? tails[tails.length - 1] : -1; i !== -1; i = prev[i]) keep[i] = true;

  /** @type {number[]} */
  const out = new Array(n);
  for (let i = 0; i < n; ) {
    if (keep[i]) { out[i] = /** @type {number} */ (stored[i]); i++; continue; }
    let j = i;
    while (j < n && !keep[j]) j++;
    const k = j - i, lo = i > 0 ? out[i - 1] : -Infinity, hi = j < n ? /** @type {number} */ (stored[j]) : Infinity;
    for (let t = 0; t < k; t++) {
      out[i + t] = lo === -Infinity && hi === Infinity ? t
        : hi === Infinity ? lo + 1 + t
        : lo === -Infinity ? hi - k + t
        : hi - lo > k ? lo + 1 + t
        : lo + ((hi - lo) * (t + 1)) / (k + 1);
    }
    i = j;
  }
  for (let i = 1; i < n; i++) if (!(out[i] > out[i - 1])) return out.map((_, idx) => idx);
  return out;
}

// The document saveBookmarks(tree) writes — the stored one with `tree` flattened in, _u preserved for unchanged
// items and tombstones added for removed ones — built without writing it.
/** @param {BookmarkTreeNode[]} tree @returns {SyncDoc} */
function _docWithBookmarks(tree) {
  const now = Date.now();
  const doc = loadLocal();
  const oldItems = doc.bookmarks.items;
  const newFlat  = _flattenTree(tree, null, {}, now);

  // An item whose place among its siblings is unchanged keeps its stored _order, so a removal or a move re-times only
  // what moved. Renumbered from 0, every later sibling took a new _u and beat other devices' edits of it
  // (PR #438 review, 사용자 결정 2026-10-26).
  /** @type {Map<string | null, SyncFlatItem[]>} */
  const siblings = new Map();
  for (const node of Object.values(newFlat)) {
    const list = siblings.get(node.parentId);
    if (list) list.push(node);
    else siblings.set(node.parentId, [node]);
  }
  for (const [parentId, list] of siblings) {
    list.sort((a, b) => a._order - b._order);   // _flattenTree's 0, 1, 2 …: Object.values lists numeric-looking ids first
    const stored = list.map((node) => {
      const old = _own(oldItems, node.id);
      return old && (old.parentId ?? null) === parentId ? old._order : undefined;
    });
    _keepOrders(stored).forEach((order, i) => { list[i]._order = order; });
  }

  /** @type {{ [id: string]: SyncFlatItem }} */
  const nextItems = {};
  for (const [id, node] of Object.entries(newFlat)) {
    const old = _own(oldItems, id);
    const sameContent  = old && _contentKey(old)  === _contentKey(node);
    const samePosition = old && old._order         === node._order
                              && old.parentId       === node.parentId;
    // A changed item goes past its own time, and a new one past a tombstone of its id: a bookmark brought back from a
    // backup keeps its id, and a tombstone a slow-clock device wrote can be ahead of this clock. An unchanged item a
    // stored tombstone already hides (a state an older build could leave) goes past it too — kept at its time, a
    // bookmark brought back from a backup stayed hidden.
    const tomb = _own(doc.bookmarks.tombstones, id);
    const hidden = typeof tomb === "number" && tomb >= (old?._u ?? 0);
    nextItems[id] = { ...node, _u: (sameContent && samePosition && !hidden)
      ? (old._u ?? now)
      : _after(now, old?._u, tomb) };
  }

  // Items removed → tombstone past the item's own time (only if not already tombstoned with a newer time). At `now`
  // alone, a slow-clock device's tombstone for an item it had just received was older than the item, and the next
  // merge brought the item back.
  for (const id of Object.keys(oldItems)) {
    if (Object.hasOwn(nextItems, id)) continue;
    const t = _after(now, _own(oldItems, id)?._u);
    if (!((_own(doc.bookmarks.tombstones, id) ?? -Infinity) > t)) doc.bookmarks.tombstones[id] = t;
  }

  doc.bookmarks.items = nextItems;
  return doc;
}

// Save a bookmark tree into v2 flat-map, preserving _u for unchanged items
// and adding tombstones for removed items.
/** @param {BookmarkTreeNode[]} tree @returns {SaveOutcome} */
function saveBookmarks(tree) {
  return saveLocal(_docWithBookmarks(tree));
}

// This store's localStorage entry once saveBookmarks(tree) ran — its key, and the characters of key and value. The
// bookmark import adds it up with the rest before saving (storage.js projectedStorageChars, ADR-040): measured from
// the very document saveBookmarks writes, so a parentId repeated under every child and the tombstones an overwrite
// leaves are counted as they will be stored. `givesUp` names the keys the save removes when storage is full (saveLocal):
// they are not counted.
/** @param {BookmarkTreeNode[]} tree @returns {{ key: string, chars: number, givesUp: string[] }} */
function projectedBookmarksEntry(tree) {
  return {
    key: _STORE_KEY,
    chars: _STORE_KEY.length + JSON.stringify(_docWithBookmarks(tree)).length,
    givesUp: [_BASE_KEY],
  };
}

// Load and reconstruct the bookmark tree, filtering out tombstoned items.
/** @returns {BookmarkTreeNode[]} */
function loadBookmarks() {
  const doc = loadLocal();
  const { items, tombstones } = doc.bookmarks;
  /** @type {{ [id: string]: SyncFlatItem }} */
  const alive = {};
  for (const [id, node] of Object.entries(items)) {
    if (!((_own(tombstones, id) ?? -Infinity) > node._u)) alive[id] = node;
  }
  return bookmarkTreeFromFlat(alive);
}

// ── Settings / lastRead ───────────────────────────────────────────────────────

/**
 * @param {SettingKey} key
 * @param {unknown} value
 */
function saveSetting(key, value) {
  const doc = _load(false);
  // Settings store wraps every value in MTimed<T>; the per-key value type
  // is intentionally permissive (number for fontSize, string for the rest).
  doc.settings[key] = /** @type {SyncDoc["settings"][SettingKey]} */ ({ v: value, _u: _after(Date.now(), doc.settings?.[key]?._u) });
  saveLocal(doc);
}

/** @param {LastReadValue} value */
function saveLastRead(value) {
  const doc = _load(false);
  doc.lastRead = { v: value, _u: _after(Date.now(), doc.lastRead?._u) };
  saveLocal(doc);
}

// ── Reading record ────────────────────────────────────────────────────────────
// reading = { counts[device][bookId][i] (times chapter i+1 was read), partial[bookId][chapter] = { r, n, v, d? }
// (a stopped read: round r, n verses seen, verse v, d seconds spent so far), cheered (times the whole-Bible read was
// celebrated), log (one entry per counted read: [t, bookId, chapter, d] or [t, bookId, chapter, d, 1] for a read
// counted by audio; t is the UTC time in seconds, d the seconds it took) } (설계 §2, ADR-069 §2).
// The merge never lowers a count and never drops a log entry: a read made on any device stays. Every value is read as it would be from a
// damaged file — own keys only, anything that is not a safe non-negative integer counts as 0 — since the document
// arrives from Drive and an import.

/** @param {unknown} x @returns {x is number} */
function _isCount(x) { return typeof x === "number" && Number.isSafeInteger(x) && x >= 0; }

/** @param {unknown} x @returns {x is Record<string, unknown>} */
function _isRecord(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }

// A chapter's total over every device, as the merged counts hold it. The app's chapterCount (js/app/) computes the
// same sum; this file loads before the app's modules and cannot import them, so there are two copies — keep them in step.
/**
 * @param {Record<string, Record<string, number[]>>} counts
 * @param {string} bookId
 * @param {number} chapter 1-based
 * @returns {number}
 */
function _chapterTotal(counts, bookId, chapter) {
  let total = 0;
  for (const dev of Object.keys(counts)) {
    const arr = _own(counts[dev], bookId);
    if (Array.isArray(arr) && _isCount(arr[chapter - 1])) total += arr[chapter - 1];
  }
  return total;
}

/** @param {unknown} x @returns {x is ReadingPartial} */
function _isPartial(x) {
  if (!_isRecord(x)) return false;
  const { r, n, v } = x;
  return _isCount(r) && _isCount(n) && n >= 1 && _isCount(v) && v >= 1;
}

// The entries are read with hasOwn, not ??=: a key such as constructor or toString would answer an inherited function.
// Merged counts: per device, per book, per chapter the larger value; the longer of two arrays sets the length.
/** @param {unknown} a @param {unknown} b @returns {Record<string, Record<string, number[]>>} */
function _mergeCounts(a, b) {
  /** @type {Record<string, Record<string, number[]>>} */
  const out = {};
  const sides = [a, b].filter(_isRecord);
  const devices = new Set(sides.flatMap((c) => Object.keys(c)));
  for (const dev of devices) {
    if (dev === "__proto__") continue;
    const books = sides.map((c) => _own(c, dev)).filter(_isRecord);
    const bookIds = new Set(books.flatMap((bk) => Object.keys(bk)));
    for (const id of bookIds) {
      if (id === "__proto__") continue;
      const arrays = books.map((bk) => _own(bk, id)).filter(Array.isArray);
      if (!arrays.length) continue;
      const len = Math.max(...arrays.map((x) => x.length));
      const merged = [];
      for (let i = 0; i < len; i++) merged.push(Math.max(...arrays.map((x) => (_isCount(x[i]) ? x[i] : 0))));
      (Object.hasOwn(out, dev) ? out[dev] : (out[dev] = {}))[id] = merged;
    }
  }
  return out;
}

// Stopped reads: the later round stays, at the same round the one with more verses seen, then the one with more time
// spent (d; none counts below 0), then the tie rule (2단계 계획 해석 15, 설계 「병합」). The record that stays is kept
// whole — a field a later build added stays with it — but for a d that is not a count, which is left out (ADR-069 §6).
// 한쪽에 걸린 시간이 없으면 드라이브의 것을 남기던 규칙은 2.3.11, 2.3.12 버전과 sync.json을 서로 다시 올리지 않으려고 둔
// 것이다. 2단계는 sync.json에 쓰지 않으므로 그 일이 생기지 않는다.
// A record whose round the merged counts already finished (the chapter's total is above r) is dropped, as a read that
// ended on another device ends it.
/** @param {ReadingPartial} a @param {ReadingPartial} b @returns {boolean} whether `a` stays over `b` */
function _partialKeeps(a, b) {
  if (a.r !== b.r) return a.r > b.r;
  if (a.n !== b.n) return a.n > b.n;
  const da = _isCount(a.d) ? a.d : -1, db = _isCount(b.d) ? b.d : -1;
  if (da !== db) return da > db;
  return _tieKeeps(a, b, false);
}

// A stopped read as the merge keeps it: every own key but "__proto__", and d only when it is a count. Records are
// compared in this form: compared raw, a key dropped afterwards decided one merge and was gone at the next, so the
// order of sources changed the result.
/** @param {ReadingPartial} p @returns {ReadingPartial} */
function _keptPartial(p) {
  /** @type {Record<string, unknown>} */
  const kept = {};
  for (const k of Object.keys(p)) if (k !== "__proto__") kept[k] = /** @type {Record<string, unknown>} */ (p)[k];
  if (!_isCount(kept.d)) delete kept.d;
  return /** @type {ReadingPartial} */ (kept);
}

/** @param {unknown} a @param {unknown} b @param {Record<string, Record<string, number[]>>} counts @returns {Record<string, Record<string, ReadingPartial>>} */
function _mergePartial(a, b, counts) {
  /** @type {Record<string, Record<string, ReadingPartial>>} */
  const out = {};
  const sides = [a, b].filter(_isRecord);
  const bookIds = new Set(sides.flatMap((p) => Object.keys(p)));
  for (const id of bookIds) {
    if (id === "__proto__") continue;
    const chapters = sides.map((p) => _own(p, id)).filter(_isRecord);
    const keys = new Set(chapters.flatMap((c) => Object.keys(c)));
    for (const key of keys) {
      if (!/^[1-9]\d*$/.test(key)) continue;
      /** @type {ReadingPartial | undefined} */
      let best;
      for (const c of chapters) {
        const p = _own(c, key);
        if (!_isPartial(p)) continue;
        const kept = _keptPartial(p);
        if (!best || _partialKeeps(kept, best)) best = kept;
      }
      if (!best || _chapterTotal(counts, id, Number(key)) > best.r) continue;
      (Object.hasOwn(out, id) ? out[id] : (out[id] = {}))[key] = best;
    }
  }
  return out;
}

// One counted read: [t, bookId, chapter, d] and up to four more values. The first of those is 1 for a read counted by
// audio; the rest are a later build's, kept as they are when they are numbers or strings (the way unknown fields are).
const _LOG_ENTRY_MAX = 8;

/** @param {unknown} x @returns {x is ReadingLogEntry} */
function _isLogEntry(x) {
  if (!Array.isArray(x) || x.length < 4 || x.length > _LOG_ENTRY_MAX) return false;
  if (!_isCount(x[0]) || typeof x[1] !== "string" || x[1] === "" || !_isCount(x[2]) || x[2] < 1 || !_isCount(x[3])) return false;
  for (let i = 4; i < x.length; i++) {
    if (typeof x[i] !== "string" && !(typeof x[i] === "number" && Number.isFinite(x[i]))) return false;
  }
  return true;
}

// The read log: every entry of both sides, an identical entry once. No time is compared to pick a side, so a device
// whose clock is wrong loses nothing (ADR-069 §6, known-issues §39). The order is by time, then by the entry's JSON
// text, only so that both devices write the same array and settle instead of uploading back and forth.
/** @param {unknown} a @param {unknown} b @returns {ReadingLogEntry[]} */
function _mergeLog(a, b) {
  /** @type {Map<string, ReadingLogEntry>} */
  const seen = new Map();
  for (const side of [a, b]) {
    if (!Array.isArray(side)) continue;
    for (const entry of side) {
      if (!_isLogEntry(entry)) continue;
      const key = JSON.stringify(entry);
      if (!seen.has(key)) seen.set(key, /** @type {ReadingLogEntry} */ ([...entry]));
    }
  }
  return [...seen.entries()]
    .sort(([ka, ea], [kb, eb]) => ea[0] - eb[0] || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .map(([, entry]) => entry);
}

const _DOC_KNOWN = ["bookmarks", "settings", "lastRead", "reading", "schemaVersion", "deviceId"];
const _READING_KNOWN = ["counts", "partial", "cheered", "log"];

// Fields this build does not know are kept, as a newer client's field survives a merge with an older one (the way the
// settings' unknown keys do). Two values that differ go by the tie rule (2단계 계획 해석 15): there is no time to compare.
/** @param {Record<string, unknown>} out @param {unknown} local @param {unknown} remote @param {string[]} known */
function _copyUnknown(out, local, remote, known) {
  const L = _isRecord(local) ? local : undefined;
  const R = _isRecord(remote) ? remote : undefined;
  for (const key of new Set([...Object.keys(L ?? {}), ...Object.keys(R ?? {})])) {
    if (key === "__proto__" || known.includes(key)) continue;
    const inL = L !== undefined && Object.hasOwn(L, key), inR = R !== undefined && Object.hasOwn(R, key);
    if (inL && inR) out[key] = _tieKeeps(L[key], R[key], false) ? L[key] : R[key];
    else out[key] = inL ? /** @type {Record<string, unknown>} */ (L)[key] : /** @type {Record<string, unknown>} */ (R)[key];
  }
}

/**
 * @param {ReadingRecord | undefined} local
 * @param {ReadingRecord | undefined} remote
 * @returns {ReadingRecord | undefined}
 */
function mergeReading(local, remote) {
  const L = _isRecord(local) ? local : undefined;
  const R = _isRecord(remote) ? remote : undefined;
  if (!L && !R) return undefined;
  /** @type {ReadingRecord} */
  const out = {};
  const counts = _mergeCounts(_own(L, "counts"), _own(R, "counts"));
  if (Object.keys(counts).length) out.counts = counts;
  const partial = _mergePartial(_own(L, "partial"), _own(R, "partial"), counts);
  if (Object.keys(partial).length) out.partial = partial;
  const cheers = [_own(L, "cheered"), _own(R, "cheered")].filter(_isCount);
  if (cheers.length) out.cheered = Math.max(...cheers);
  const log = _mergeLog(_own(L, "log"), _own(R, "log"));
  if (log.length) out.log = log;
  _copyUnknown(out, L, R, _READING_KNOWN);
  return out;
}

/** @param {{ reading?: unknown }} a @param {{ reading?: unknown }} b @returns {boolean} */
function sameReading(a, b) {
  // A record nested deeply enough (an import keeps unknown fields) overflows the walk. Unserializable counts as
  // different, so the caller uploads — the policy fingerprint() has with its "".
  try {
    return _stableJson(a?.reading ?? null) === _stableJson(b?.reading ?? null);
  } catch { return false; }
}

/** @returns {ReadingRecord} */
function loadReading() {
  const r = _load(false).reading;
  return _isRecord(r) ? r : {};
}

/** @param {ReadingRecord} reading @returns {SaveOutcome} */
function saveReading(reading) {
  const doc = _load(false);
  doc.reading = reading;
  return saveLocal(doc);
}

// ── Migration v0/v1 → v2 ─────────────────────────────────────────────────────

// Items read from the legacy key take time 0, as the moved settings do: an edit or a deletion made on another device
// wins the merge over them. A time of their own beat those — read again at each start, it was a new one each time,
// and the list it had sent to Drive came back over the other devices' edits (pre-PR review).
const _LEGACY_U = 0;

/** @param {SyncDoc} doc @returns {boolean} */
function _holdsNoBookmarks(doc) {
  return !Object.keys(doc.bookmarks.items).length && !Object.keys(doc.bookmarks.tombstones).length;
}

// The legacy key's list: v0 (bare array) or v1 ({ _version:1, items:[...] }); [] when there is none.
/** @returns {BookmarkTreeNode[]} */
function _legacyTree() {
  try {
    const raw = localStorage.getItem(_LEGACY_BM_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
      if (parsed?._version === 1 && Array.isArray(parsed.items)) return parsed.items;
    }
  } catch {}
  return [];
}

// What of the legacy list reads as bookmarks: an entry that is not one (null …) ends the walk there, as the move
// always did, rather than failing the read — loadLocal then gave an empty document, and the move saved it over the
// stored settings and reading position at every start (pre-PR review).
/** @param {{ [id: string]: SyncFlatItem }} items */
function _addLegacyItems(items) {
  try { _flattenTree(_legacyTree(), null, items, _LEGACY_U); } catch {}
}

/** @param {boolean} withList @returns {SyncDoc} */
function _docFromLegacyKeys(withList) {
  const doc = _emptyDoc();
  if (withList) _addLegacyItems(doc.bookmarks.items);

  // Settings: _u = 0 so that any remote data wins on first sync.
  for (const [key, lsKey] of Object.entries(_SETTING_LS_KEYS)) {
    const raw = localStorage.getItem(lsKey);
    if (raw !== null) {
      const v = _legacySettingValue(raw);
      doc.settings[/** @type {SettingKey} */ (key)] = /** @type {SyncDoc["settings"][SettingKey]} */ ({ v, _u: 0 });
    }
  }

  // lastRead
  try {
    const raw = localStorage.getItem(_LR_KEY);
    if (raw) doc.lastRead = { v: JSON.parse(raw), _u: 0 };
  } catch {}

  return doc;
}

// Done once the store holds a bookmark record or the legacy key holds no list — not once the store's key exists
// (known-issues §34). Until then it is tried at every start. Nothing here may throw: it runs at the top of app.js's
// startup, and a throw stops the rest of it (a storage the browser blocks throws on reading).
function migrateLegacyIfNeeded() {
  try {
    const raw = localStorage.getItem(_STORE_KEY);
    if (raw && !_holdsNoBookmarks(JSON.parse(raw))) return;
    const doc = loadLocal();
    if (raw && _holdsNoBookmarks(doc)) return;   // the legacy key holds no list either
    saveLocal(doc);
    _getOrCreateMeta();
  } catch {}
}

// ── Merge ─────────────────────────────────────────────────────────────────────

// Returns the maximum _u across all records in a doc (for quick staleness check).
/**
 * @param {SyncDoc} doc
 * @returns {number}
 */
function maxU(doc) {
  let m = 0;
  for (const n of Object.values(doc.bookmarks?.items    ?? {})) m = Math.max(m, n._u ?? 0);
  for (const t of Object.values(doc.bookmarks?.tombstones ?? {})) m = Math.max(m, t);
  for (const s of Object.values(doc.settings ?? {})) m = Math.max(m, s._u ?? 0);
  if (doc.lastRead?._u) m = Math.max(m, doc.lastRead._u);
  return m;
}

// JSON with every object's keys in sorted order, so the same content always gives the same text.
/** @param {unknown} v @returns {string} */
function _stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(_stableJson).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const o = /** @type {Record<string, unknown>} */ (v);
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${_stableJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

// ── Equal times ──
// 시각이 같은 두 사본은 두 사본만 보고 남길 쪽을 정한다(2단계 계획 해석 15). 기기 안의 사본인지 드라이브의 사본인지 보지
// 않으므로, 여러 파일을 어떤 차례로 합쳐도 같은 쪽이 남는다. Compared in turn, the first difference decides:
//   1. the copy with a value (`v` neither null nor missing) — settings and the reading position only (`valued`): a
//      setting moved from the legacy keys at time 0 stays over the empty default { v: null, _u: 0 };
//   2. the copy with more own keys: a record a later build added a field to stays over one without it;
//   3. the copy whose _stableJson sorts later (JSON.stringify where _stableJson fails).
// Each step reads one copy at a time, so this is a total order and the merge does not depend on the order of sources.

/** @param {unknown} x @returns {number} */
function _keyCount(x) { return x !== null && typeof x === "object" ? Object.keys(x).length : 0; }

/** @param {unknown} x @returns {string} */
function _tieText(x) {
  try { return _stableJson(x); } catch {}
  try { return JSON.stringify(x) ?? "null"; } catch { return ""; }
}

/** @param {unknown} x @returns {boolean} */
function _hasValue(x) {
  const v = _isRecord(x) ? x.v : undefined;
  return v !== null && v !== undefined;
}

// Whether `a` stays over `b` at the same time. Copies that tie at every step hold the same content; `a` stays.
/** @param {unknown} a @param {unknown} b @param {boolean} valued @returns {boolean} */
function _tieKeeps(a, b, valued) {
  if (valued) {
    const va = _hasValue(a), vb = _hasValue(b);
    if (va !== vb) return va;
  }
  const ka = _keyCount(a), kb = _keyCount(b);
  if (ka !== kb) return ka > kb;
  return _tieText(a) >= _tieText(b);
}

// Of two timed records (a setting, the reading position), the one that stays: the later time, then the tie rule.
/**
 * @template {{ _u?: unknown }} T
 * @param {T} a @param {T} b
 * @returns {T}
 */
function _laterRecord(a, b) {
  const ta = _time(a._u), tb = _time(b._u);
  if (ta !== tb) return ta > tb ? a : b;
  return _tieKeeps(a, b, true) ? a : b;
}

// cyrb53 (53-bit), base 36.
/** @param {string} s @returns {string} */
function _cyrb53(s) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// A short value that changes whenever the synced part of a document does (bookmarks, settings, reading position,
// reading record) — cyrb53 (53-bit) over the sorted JSON. The 304 path compares it with the value saved at the last
// sync to tell whether this device has anything to upload (known-issues §38). The largest time could not tell: a
// bookmark made on a slow-clock device, or one moved from an old build's list (time 0), keeps the largest time where it
// was.
/** @param {SyncDoc} doc @returns {string} */
function fingerprint(doc) {
  let s;
  // A value nested a few thousand levels deep (an import keeps unknown fields) overflows this walk before it would
  // overflow JSON.stringify, so such a doc was stored and uploaded and then failed the whole sync cycle here. "" matches
  // no saved fingerprint: the 304 path uploads instead.
  try {
    // reading joins the hash only when the doc has it, so a device that never read keeps the fingerprint it cached.
    s = _stableJson({
      bookmarks: doc?.bookmarks ?? null, settings: doc?.settings ?? null, lastRead: doc?.lastRead ?? null,
      ...(doc?.reading !== undefined ? { reading: doc.reading } : {}),
    });
  } catch { return ""; }
  return _cyrb53(s);
}

// The copy that stays with this device's expand state: its value, or no value when this device holds none. Another
// copy's expand state never comes in (규칙 26): expanding is no content (_contentKey leaves it out, so opening a folder
// keeps its time), and taken from another copy it closed the folder the user had just opened, or opened one never
// touched here (2026-10-31 리뷰, 사용자 결정). Leaving the key out (rather than setting it to undefined) keeps the
// fingerprint of the merge equal to that of the stored doc.
/**
 * @param {SyncFlatItem} kept
 * @param {SyncFlatItem | undefined} local
 * @returns {SyncFlatItem}
 */
function _withLocalExpand(kept, local) {
  const { expanded: _drop, ...rest } = kept;
  return local && Object.hasOwn(local, "expanded") ? { ...rest, expanded: local.expanded } : rest;
}

// Of two copies of a bookmark item, the one that stays: the later time, then the tie rule over the copies without
// their expand state.
/** @param {SyncFlatItem} L @param {SyncFlatItem} R @returns {SyncFlatItem} */
function _laterItem(L, R) {
  const tl = _time(L._u), tr = _time(R._u);
  if (tl !== tr) return tl > tr ? L : R;
  const { expanded: _l, ...l } = L;
  const { expanded: _r, ...r } = R;
  return _tieKeeps(l, r, false) ? L : R;
}

// Per-record merge: the copy with the later time stays. Equal times go by the tie rule (_tieKeeps), which looks at the
// two copies only, so merging many documents in any order gives one result (2단계 계획 해석 15). A folder's expand
// state stays this device's (_withLocalExpand). 시각이 같을 때 기기 id 순서에 따라 한쪽을 남기던 때는 비교 상대가
// 마지막으로 올린 기기라, 한 기기는 자기 사본을 남기고 시각이 같아 올리지도 않았다(2026-10-31 리뷰, 사용자 결정).
/**
 * @param {SyncDoc} local
 * @param {SyncDoc} remote
 * @param {string} [_deviceId]  no longer used; kept so the callers need not change
 * @returns {SyncDoc}
 */
function mergeDocs(local, remote, _deviceId) {
  const merged = _emptyDoc();

  // Bookmarks
  const allIds = new Set([
    ...Object.keys(local.bookmarks?.items    ?? {}),
    ...Object.keys(remote.bookmarks?.items   ?? {}),
    ...Object.keys(local.bookmarks?.tombstones  ?? {}),
    ...Object.keys(remote.bookmarks?.tombstones ?? {}),
  ]);

  for (const id of allIds) {
    // A parsed doc can carry "__proto__" as an own key; assigning it would
    // rewrite the merged object's prototype instead of adding an entry.
    if (id === "__proto__") continue;
    // Own entries only: an id one side lacks read an inherited function there, the death time became NaN, and
    // the item was dropped as dead on both sides (known-issues §15.2).
    const L  = _own(local.bookmarks?.items, id);
    const R  = _own(remote.bookmarks?.items, id);
    const LT = _own(local.bookmarks?.tombstones, id)  ?? -Infinity;
    const RT = _own(remote.bookmarks?.tombstones, id) ?? -Infinity;
    const death = Math.max(LT, RT);
    const aliveL = L && L._u > death;
    const aliveR = R && R._u > death;

    if (!aliveL && !aliveR) {
      if (isFinite(death)) merged.bookmarks.tombstones[id] = death;
    } else {
      const kept = aliveL && aliveR ? _laterItem(L, R) : /** @type {SyncFlatItem} */ (aliveL ? L : R);
      merged.bookmarks.items[id] = _withLocalExpand(kept, L);
    }
  }

  // Settings: per-key LWW over the **union** of both docs' keys. Iterating only
  // the keys this build knows (_emptyDoc) would silently drop a setting written
  // by a newer client: this device would upload a doc without it, and the other
  // device would see its own setting deleted on the next sync.
  const settingKeys = new Set([
    ...Object.keys(merged.settings),
    ...Object.keys(local.settings  ?? {}),
    ...Object.keys(remote.settings ?? {}),
  ]);
  for (const key of settingKeys) {
    if (key === "__proto__") continue; // same prototype-rewrite guard as above
    const lv = local.settings?.[key]  ?? { v: null, _u: 0 };
    const rv = remote.settings?.[key] ?? { v: null, _u: 0 };
    merged.settings[key] = _laterRecord(lv, rv);
  }

  // lastRead: LWW
  merged.lastRead = _laterRecord(local.lastRead ?? { v: null, _u: 0 }, remote.lastRead ?? { v: null, _u: 0 });

  // Reading record (ADR-069)
  const reading = mergeReading(local.reading, remote.reading);
  if (reading) merged.reading = reading;

  // Top-level fields this build does not know are kept, not dropped with the rebuilt doc.
  _copyUnknown(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (merged)), local, remote, _DOC_KNOWN);

  return merged;
}

// This device's doc merged with every source (other devices' files, sync.json), one after another. The result does not
// depend on the order of `sources`. A folder's expand state is `local`'s alone: set again from `local` at the end, as an
// item a source's tombstone hid in between loses it on the way (2단계 계획).
/** @param {SyncDoc} local @param {SyncDoc[]} sources @returns {SyncDoc} */
function mergeAll(local, sources) {
  if (!sources.length) return local;
  const merged = sources.reduce((acc, src) => mergeDocs(acc, src), local);
  const items = merged.bookmarks.items;
  for (const id of Object.keys(items)) items[id] = _withLocalExpand(items[id], _own(local.bookmarks?.items, id));
  return merged;
}

// Whether a merge brought in something to tell the user about (「다른 기기에서 변경된 데이터를 불러왔습니다.」).
// Local bookmark entries are read as own entries only: an id like `toString` read an inherited function there, and a
// tombstone received for it counted as no change (known-issues §15.2).
// 읽기 기록은 판단에 넣지 않는다(ADR-069 §6): 읽은 기록이 다른 기기에서 들어와도 사용자에게 알릴 변경이 아니다.
/** @param {SyncDoc} local @param {SyncDoc} merged @returns {boolean} */
function remoteChanges(local, merged) {
  const localItems      = local.bookmarks?.items      ?? {};
  const localTombstones = local.bookmarks?.tombstones ?? {};
  return (
    Object.keys(merged.settings).some((k) =>
      (merged.settings[k]?._u ?? 0) > (local.settings?.[k]?._u ?? 0)) ||
    (merged.lastRead?._u ?? 0) > (local.lastRead?._u ?? 0) ||
    // An item this device lacks came from another copy whatever its time: one moved from an old build's list has time 0
    // (_LEGACY_U), and read against 0 it went unseen — a refused save then said nothing (PR #451 review). A copy
    // kept at an equal time (the tie rule) does not count: the list is redrawn after every merge anyway, and an old
    // verse range meeting its moved form at the same time is no change to tell about.
    Object.keys(merged.bookmarks?.items ?? {}).some((id) =>
      !Object.hasOwn(localItems, id) || (merged.bookmarks.items[id]?._u ?? 0) > (localItems[id]._u ?? 0)) ||
    // A tombstone counts only when it removes an item this device shows. Counting every tombstone newer than this
    // device's showed 「다른 기기에서 변경된 데이터를 불러왔습니다.」 at every start: the 30-day cleanup of builds
    // before 2026-10-31 dropped old tombstones here and the merge brought them back from Drive (2026-10-31 리뷰).
    Object.keys(localItems).some((id) =>
      !Object.hasOwn(merged.bookmarks?.items ?? {}, id)
      && !((Object.hasOwn(localTombstones, id) ? localTombstones[id] : -Infinity) > (localItems[id]?._u ?? 0)))
  );
}

// ── Sync payload (for upload) ─────────────────────────────────────────────────

/**
 * @param {string} deviceId
 * @returns {import("../types.js").SyncPayload}
 */
function buildSyncPayload(deviceId) {
  const doc = loadLocal();
  return { ...doc, schemaVersion: /** @type {2} */ (2), deviceId };
}

// Validate a remote doc is v2.
/**
 * @param {unknown} data
 * @returns {boolean}
 */
function validateRemote(data) {
  if (typeof data !== "object" || data === null) return false;
  const d = /** @type {{ schemaVersion?: unknown; bookmarks?: { items?: unknown } }} */ (data);
  return d.schemaVersion === 2 && typeof d.bookmarks?.items === "object";
}

// ── Retired settings GC ───────────────────────────────────────────────────────
// Remove retired settings entries older than ageDays (default 30). Retiring a
// setting key = writing { v: null, _u: now }; once the null has had time to
// propagate to every device, the entry is dropped so renamed/removed keys
// don't ride the sync doc forever. Entries with _u === 0 are the _emptyDoc
// defaults — every merge regenerates them, so sweeping them would only churn
// saveLocal. Safe to call anytime; only persists on removal.
// 북마크 삭제 기록은 지우지 않는다(사용자 결정 2026-10-31, known-issues §39). Swept on this device only, a tombstone
// came back from Drive at the next merge, so the sweep freed nothing while sync was on; a bookmark deleted with sync
// off lost its tombstone once 30 days had passed since the delete, and turning sync on after that brought it back
// from Drive. Their cleanup waits for stage 2 of the base list.
/** @param {number} [ageDays] */
function sweepRetiredSettings(ageDays = 30) {
  const cutoff = Date.now() - ageDays * _DAY_MS;
  const doc = loadLocal();
  let removed = 0;
  for (const [key, s] of Object.entries(doc.settings ?? {})) {
    if (s?.v === null && s._u > 0 && s._u < cutoff) { delete doc.settings[key]; removed++; }
  }
  if (removed > 0) saveLocal(doc);
}

// ── Apply remote doc to localStorage legacy keys ──────────────────────────────
// Keeps existing app.js helpers (loadFontSize, loadTheme, etc.) working — the settings and reading-position keys are
// what they read at startup; the bookmark key is a second copy (the list is read from this store, ADR-015 D7). Each
// key is written on its own, so one the browser refuses does not keep the others from being written.

/** @param {SyncDoc} doc @returns {string[]} the keys the browser refused */
function applyToLegacyKeys(doc) {
  /** @type {string[]} */
  const refused = [];
  // Every key counts as refused on a page that may not write the account's data.
  const blocked = !_accountWritable();
  /** @param {string} lsKey @param {string} value */
  const write = (lsKey, value) => {
    if (blocked) { refused.push(lsKey); return; }
    try { localStorage.setItem(lsKey, value); } catch { refused.push(lsKey); }
  };
  for (const [key, lsKey] of Object.entries(_SETTING_LS_KEYS)) {
    const s = doc.settings?.[/** @type {SettingKey} */ (key)];
    if (s?.v != null) write(lsKey, typeof s.v === "string" ? s.v : JSON.stringify(s.v));
  }
  if (doc.lastRead?.v != null) write(_LR_KEY, JSON.stringify(doc.lastRead.v));
  const { items, tombstones } = doc.bookmarks ?? { items: {}, tombstones: {} };
  /** @type {{ [id: string]: SyncFlatItem }} */
  const alive = {};
  for (const [id, node] of Object.entries(items)) {
    if (!((_own(tombstones, id) ?? -Infinity) > node._u)) alive[id] = node;
  }
  const tree = bookmarkTreeFromFlat(alive);
  write(_LEGACY_BM_KEY, JSON.stringify(tree));
  return refused;
}

window.syncStoreV2 = {
  getDeviceId,
  loadLocal, saveLocal,
  sweepRetiredSettings,
  saveBaseIds, clearBaseIds, goneFromDrive,
  fitsStorage,
  loadBookmarks, saveBookmarks, projectedBookmarksEntry,
  saveSetting, saveLastRead,
  mergeReading, sameReading, loadReading, saveReading,
  migrateLegacyIfNeeded,
  mergeDocs, mergeAll, remoteChanges, maxU, fingerprint, dataHash, docHashMatches, renewDeviceId,
  buildSyncPayload, validateRemote,
  bookmarkTreeFromFlat, applyToLegacyKeys,
};

// Marker so TypeScript treats this file as an ES module (function/typedef
// scope = module scope). Required because js/app/storage.js (ADR-018 Phase 2)
// also defines top-level `saveBookmarks`/`loadBookmarks`, which would
// otherwise collide at the global script scope. Other sync files reach
// these functions only through the `window.syncStoreV2` facade above, so
// no caller change is needed. See ADR-018 §"채택 방식 — module-vs-script 예외".
export {};
