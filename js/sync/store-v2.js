// @ts-check
// ── Sync Store v2 ─────────────────────────────────────────────────────────────
// Per-record mtime (_u) + tombstones + flat-map bookmark storage.
// Provides: loadLocal, saveLocal, loadBookmarks, saveBookmarks, save*/lastRead,
//           migrateLegacyIfNeeded, mergeDocs, mergeAll, applyToLegacyKeys,
//           dataHash/docHashMatches (the doc hash), renewDeviceId, fitsStorage (the storage budget).
//
// v2 layout in localStorage:
//   "bible-sync-meta"       { schemaVersion: 2, deviceId }
//   "bible-sync-doc-hash"   "s5:" + cyrb53 of the doc text saveLocal last wrote
//   "bible-bookmarks-v2"    { bookmarks: {items, tombstones}, settings, lastRead, reading, profile }

/** @typedef {import("../types.js").SyncDoc}            SyncDoc */
/** @typedef {import("../types.js").SyncFlatItem}       SyncFlatItem */
/** @typedef {import("../types.js").BookmarkTreeNode}   BookmarkTreeNode */
/** @typedef {import("../types.js").SettingKey}         SettingKey */
/** @typedef {import("../types.js").LastReadValue}      LastReadValue */
/** @typedef {import("../types.js").SaveOutcome}        SaveOutcome */
/** @typedef {import("../types.js").ReadingRecord}      ReadingRecord */
/** @typedef {import("../types.js").ReadingRound}       ReadingRound */
/** @typedef {import("../types.js").ReadingPartial}     ReadingPartial */
/** @typedef {import("../types.js").ReadingLogEntry}    ReadingLogEntry */
/** @typedef {import("../types.js").SyncProfile}        SyncProfile */
/** @template T @typedef {import("../types.js").MTimed<T>} MTimed */

const _META_KEY  = "bible-sync-meta";
const _STORE_KEY = "bible-bookmarks-v2";
const _LEGACY_BM_KEY = "bible-bookmarks";

/** @type {Record<SettingKey, string>} */
const _SETTING_LS_KEYS = {
  fontSize:        "bible-font-size",
  theme:           "bible-theme",
  seasonBg:        "bible-season-bg",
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
  autoUpdate:      "bible-auto-update",
  bookmarkSort:    "bible-bookmark-sort",
  bookmarkSortDir: "bible-bookmark-sort-dir",
  sunsetPlace:     "bible-sunset-place",
  reminderGroup:   "bible-reminder-group",   // 전례독서 알림의 「모든 기기」(reminders.js, ADR-109)
};
// 2026-12-26까지 기기에만 두던 설정(ADR-112 §2). 앱을 열 때 문서에 값이 없으면 옮긴다(`adoptDeviceSettings`). `sunsetPlace`는 넣지 않는다:
// 그때까지의 위치는 Drive로 보내지 않는다고 안내하고 받은 것이라, 사용자가 다시 켜거나 다시 확인할 때부터 보낸다(ADR-112 §3).
/** @type {readonly SettingKey[]} */
const _ADOPTED_SETTINGS = ["autoUpdate", "bookmarkSort", "bookmarkSortDir"];
/** @type {readonly SettingKey[]} */
const _ADDED_SETTINGS = [..._ADOPTED_SETTINGS, "sunsetPlace"];
// 위 네 설정의 기기 키를 이 버전이 마지막으로 본 글자 `{[설정]: string | null}`(ADR-112 §2). 앱을 열 때 키가 이것과 다르면 2.4.x로 되돌린
// 동안 이 기기에서 고른 값이다. 동기화하지 않는다.
const _ADDED_SEEN_KEY = "bible-added-settings-seen";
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
// A version-4 UUID from crypto (randomUUID where the browser has it, iOS 15.4 and later): the device id names this
// device's Drive files, so two devices must not draw the same one.
function _uuid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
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
      theme:           { v: null, _u: 0 },
      seasonBg:        { v: null, _u: 0 },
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
      autoUpdate:      { v: null, _u: 0 },
      bookmarkSort:    { v: null, _u: 0 },
      bookmarkSortDir: { v: null, _u: 0 },
      sunsetPlace:     { v: null, _u: 0 },
      reminderGroup:   { v: null, _u: 0 },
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
/** @param {SyncDoc} doc @returns {SaveOutcome} */
function saveLocal(doc) {
  if (!_accountWritable()) return "failed";
  let text;
  try { text = JSON.stringify(doc); } catch { return "failed"; }
  try {
    localStorage.setItem(_STORE_KEY, text);
  } catch (err) {
    return _isQuotaError(err) ? "full" : "failed";
  }
  _writeDocHash(text);
  return "saved";
}

// ── Doc hash ──────────────────────────────────────────────────────────────────
// The hash of the text saveLocal last wrote, so a start can tell whether the doc changed under another build — an older
// one saves without it, or one rolled back to (2단계 계획 해석 2). A refused write removes the key: the next start then
// reads the doc as changed, the safe side.
const _DOC_HASH_KEY = "bible-sync-doc-hash";
// "s5:" is written from the 5단계 on, so an earlier build, which compares against "s2:", reads the doc as changed on
// start and drops its file book (5단계 계획 해석 9). "s2:" is still taken: those builds wrote files that match the doc.
const _DOC_HASH_PREFIX = "s5:";
const _DOC_HASH_PREFIXES = ["s2:", "s5:"];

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
    const sum = _cyrb53(text);
    return _DOC_HASH_PREFIXES.some((prefix) => hash === prefix + sum);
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

// Whether localStorage holding `chars` characters, keys and values, stays within the budget. The bookmark import asks
// here (bookmark-import.js _fitsStorage, ADR-040).
/** @param {number} chars @returns {boolean} */
function fitsStorage(chars) {
  return 2 * chars <= _STORAGE_QUOTA_BYTES - _STORAGE_HEADROOM_BYTES;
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
  // `at` (the verse the ribbon saved a chapter at, ADR-096 §2) is content too: two copies that differ only there are two
  // versions. Older builds leave it out of this key but keep the field (_flattenTree, bookmarkTreeFromFlat).
  const { id, type, name, bookId, chapter, vref, verseSpec, color, label, note, at, createdAt, updatedAt } = node;
  return JSON.stringify({ id, type, name, bookId, chapter, vref, verseSpec, color, label, note, at, createdAt, updatedAt });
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
// leaves are counted as they will be stored. `givesUp` names the keys the save removes when storage is full: none since
// the base list went (2단계 계획 해석 13), so every key is counted.
/** @param {BookmarkTreeNode[]} tree @returns {{ key: string, chars: number, givesUp: string[] }} */
function projectedBookmarksEntry(tree) {
  return {
    key: _STORE_KEY,
    chars: _STORE_KEY.length + JSON.stringify(_docWithBookmarks(tree)).length,
    givesUp: [],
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
 * @returns {SaveOutcome}
 */
function saveSetting(key, value) {
  const doc = _load(false);
  // Settings store wraps every value in MTimed<T>; the per-key value type
  // is intentionally permissive (number for fontSize, string for the rest).
  doc.settings[key] = /** @type {SyncDoc["settings"][SettingKey]} */ ({ v: value, _u: _after(Date.now(), doc.settings?.[key]?._u) });
  const outcome = saveLocal(doc);
  // The caller has written the key. Not noted when the document refused the value: the next start then saves it again
  // (takeKeyChoices) instead of writing the document's older value over it.
  if (outcome === "saved" && _ADDED_SETTINGS.includes(key)) _noteAddedSettings([key]);
  else if (outcome === "full" && key === "sunsetPlace") _noteUnsavedPlace();
  return outcome;
}

/** @param {LastReadValue} value */
function saveLastRead(value) {
  const doc = _load(false);
  doc.lastRead = { v: value, _u: _after(Date.now(), doc.lastRead?._u) };
  saveLocal(doc);
}

// ── Profile (ADR-094 §3) ──────────────────────────────────────────────────────
// 앱 안의 이름(`name`)과 사진(`photo`, JPEG data URL). 값이 null이면 Google 계정의 것을 따른다. 시각은 설정처럼 기기 시각과 앞의
// 시각보다 1밀리초 늦은 시각 가운데 늦은 쪽이다(_after).

/** @returns {SyncProfile} the stored profile entries, {} when none */
function loadProfile() {
  const p = _load(false).profile;
  return _isRecord(p) ? /** @type {SyncProfile} */ (p) : /** @type {SyncProfile} */ ({});
}

/**
 * Saves one profile entry and says what the write came to: a photo may not fit (ADR-094 §4).
 * @param {"name" | "photo"} key @param {string | null} value
 * @returns {SaveOutcome}
 */
function saveProfileEntry(key, value) {
  const doc = _load(false);
  /** @type {Record<string, unknown>} */
  const profile = _isRecord(doc.profile) ? { ...doc.profile } : {};
  const prev = _own(profile, key);
  profile[key] = { v: value, _u: _after(Date.now(), _isRecord(prev) ? prev._u : undefined) };
  doc.profile = /** @type {SyncProfile} */ (profile);
  return saveLocal(doc);
}

// ── Reading record ────────────────────────────────────────────────────────────
// reading = { counts[device][bookId][i] (times chapter i+1 was read), partial[bookId][chapter] = { r, n, v, d?, u? }
// (a stopped read: round r, n verses seen, verse v, d seconds spent so far, u units read from the start), verses (units
// read beyond the chapter count, below), cheered (times the whole-Bible read was
// celebrated), log (one entry per read: [t, bookId, chapter, d, place, units, n] since ADR-078 stage 2 — place 0 the chapter
// screen, 1 audio, units the unit numbers newly read, n the chapter's units — and before it [t, bookId, chapter, d] or
// [t, bookId, chapter, d, 1] for a chapter counted by audio; t is the UTC time in seconds, d the seconds it took),
// offices (per date "YYYY-MM-DD" the letters of the lectionary offices read that day on that day, ADR-103) }
// (설계 §2, ADR-069 §2, ADR-078 §4).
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
function isLogEntry(x) {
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
function mergeLog(a, b) {
  /** @type {Map<string, ReadingLogEntry>} */
  const seen = new Map();
  for (const side of [a, b]) {
    if (!Array.isArray(side)) continue;
    for (const entry of side) {
      if (!isLogEntry(entry)) continue;
      const key = JSON.stringify(entry);
      if (!seen.has(key)) seen.set(key, /** @type {ReadingLogEntry} */ ([...entry]));
    }
  }
  return [...seen.entries()]
    .sort(([ka, ea], [kb, eb]) => ea[0] - eb[0] || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .map(([, entry]) => entry);
}

// Units read beyond the chapter count, per device (ADR-078 §3, 설계 verse-reading-progress §6):
// verses[device][bookId][chapter] = [n, c, start, end, k, …] — the device read units start..end c + k times (n the chapter's
// units, c the device's chapter count when written). The app reads the same form (reading-progress.js parseUnitEntry);
// keep the two in step. A value is kept as is or dropped whole: malformed, it counts as none.
const _UNIT_MAX_N = 4096;
const _UNIT_MAX_COUNT = 1 << 20;

/** @param {unknown} x @returns {{ n: number, c: number, sum: number } | null} n, c and the sum of k over every unit */
function _unitEntry(x) {
  if (!Array.isArray(x) || x.length < 5 || (x.length - 2) % 3 !== 0) return null;
  const n = x[0], c = x[1];
  if (!Number.isSafeInteger(n) || n < 1 || n > _UNIT_MAX_N || !_isCount(c) || c > _UNIT_MAX_COUNT) return null;
  let sum = 0, prevEnd = -1;
  for (let i = 2; i < x.length; i += 3) {
    const s = x[i], e = x[i + 1], k = x[i + 2];
    if (!_isCount(s) || !_isCount(e) || !Number.isSafeInteger(k) || k < 1 || k > _UNIT_MAX_COUNT) return null;
    if (s <= prevEnd || e < s || e >= n) return null;
    sum += (e - s + 1) * k;
    prevEnd = e;
  }
  return { n, c, sum };
}

// Of two well-formed values, whether `a` stays over `b`: the larger (c × n + sum) / n, then the JSON text later in order.
// Each device writes only its own value and every write leaves each unit's count (c + k) the same or larger — moving
// extra reads into the chapter count (올림) leaves it the same — so the larger is the later. A total order: picking the
// largest of all copies gives the same value whatever order the copies are merged in.
/** @param {unknown[]} ra @param {{ n: number, c: number, sum: number }} a @param {unknown[]} rb @param {{ n: number, c: number, sum: number }} b */
function _unitKeeps(ra, a, rb, b) {
  const la = (a.c * a.n + a.sum) * b.n, lb = (b.c * b.n + b.sum) * a.n;
  if (la !== lb) return la > lb;
  return JSON.stringify(ra) >= JSON.stringify(rb);
}

// Merged `verses`: per device, book and chapter the largest value of both sides (_unitKeeps), kept only while it reads
// more than the merged chapter count of that device (c × n + sum > count × n); otherwise the counts already hold it and
// it goes. A value dropped is no larger than a count that only grows, so no later merge would pick it again. Old builds
// copy one side's `verses` whole (_copyUnknown) while merging the counts: a value they carried keeps its own c, so it reads
// as the state it was written in and never adds a read the counts took over (설계 §6).
/** @param {unknown} a @param {unknown} b @param {Record<string, Record<string, number[]>>} counts @returns {Record<string, Record<string, Record<string, number[]>>>} */
function _mergeVerses(a, b, counts) {
  /** @type {Record<string, Record<string, Record<string, number[]>>>} */
  const out = {};
  const sides = [a, b].filter(_isRecord);
  for (const dev of new Set(sides.flatMap((v) => Object.keys(v)))) {
    if (dev === "__proto__") continue;
    const devs = sides.map((v) => _own(v, dev)).filter(_isRecord);
    for (const id of new Set(devs.flatMap((d) => Object.keys(d)))) {
      if (id === "__proto__") continue;
      const books = devs.map((d) => _own(d, id)).filter(_isRecord);
      for (const key of new Set(books.flatMap((bk) => Object.keys(bk)))) {
        if (!/^[1-9]\d*$/.test(key)) continue;
        /** @type {unknown[] | undefined} */
        let best;
        /** @type {{ n: number, c: number, sum: number } | undefined} */
        let bestEntry;
        for (const bk of books) {
          const raw = _own(bk, key);
          const entry = _unitEntry(raw);
          if (!entry || !Array.isArray(raw)) continue;
          if (!best || !bestEntry || _unitKeeps(raw, entry, best, bestEntry)) { best = raw; bestEntry = entry; }
        }
        if (!best || !bestEntry) continue;
        const arr = _own(_own(counts, dev), id);
        const count = Array.isArray(arr) && _isCount(arr[Number(key) - 1]) ? arr[Number(key) - 1] : 0;
        if (bestEntry.c * bestEntry.n + bestEntry.sum <= count * bestEntry.n) continue;
        const devOut = Object.hasOwn(out, dev) ? out[dev] : (out[dev] = {});
        (Object.hasOwn(devOut, id) ? devOut[id] : (devOut[id] = {}))[key] = /** @type {number[]} */ ([...best]);
      }
    }
  }
  return out;
}

// Merged `offices` (ADR-103, 설계 office-days-week-line §6): per date the union of both sides' letters, each once, in
// code point order. A key or value out of form (§4) is dropped; a date left with no letter, and a field left with no
// date, are not kept. A union is commutative, associative and idempotent, so the device's state, every device's file and
// sync.json give the same result in any order (ADR-081 §3). Letters this build does not know stay, as a later build's
// offices. js/app/office-log.js holds the same two patterns (this file cannot import it) — keep them in step.
const _OFFICE_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const _OFFICE_VALUE_RE = /^[a-z]{1,26}$/;

/** @param {unknown} a @param {unknown} b @returns {Record<string, string>} */
function _mergeOffices(a, b) {
  /** @type {Map<string, Set<string>>} */
  const days = new Map();
  for (const side of [a, b]) {
    if (!_isRecord(side)) continue;
    for (const date of Object.keys(side)) {
      if (!_OFFICE_DATE_RE.test(date)) continue;
      const value = side[date];
      if (typeof value !== "string" || !_OFFICE_VALUE_RE.test(value)) continue;
      const letters = days.get(date) ?? new Set();
      for (const ch of value) letters.add(ch);
      days.set(date, letters);
    }
  }
  /** @type {Record<string, string>} */
  const out = {};
  for (const date of [...days.keys()].sort()) out[date] = [.../** @type {Set<string>} */ (days.get(date))].sort().join("");
  return out;
}

// Merged `rounds` (ADR-102 §4-§5, 설계 reading-grid §5, §7): per read-through round ("1", "2", …) one picture record —
// one whose p (16 lowercase hex digits) and t (a count, the device's seconds) are both in form — chosen in this order:
// c === 1 (picked while signed in), then the smaller t, then the tie rule (_tieKeeps) on the records without done.
// done is the smallest well-formed done of every copy of the round, added to the record kept; a round with no picture
// record keeps done alone. Choosing by a fixed total order and taking a minimum are commutative, associative and
// idempotent, so any order of merging gives the same result (ADR-081 §3). Comparing with done left in would let it
// sway _tieKeeps' key count and text and keep different pictures in different orders (설계 §7). The kept record's other
// fields stay, as a later build's; a record with no picture keeps none. Keys go in in a fixed order — p, t, c, the
// others sorted, done (JS still lists integer-like names first) — so two devices write the same top-level JSON (dataHash);
// a later build's nested values keep their own key order, which at most costs one more upload. js/app/reading-rounds.js holds the same patterns
// (this file cannot import it) — keep them in step.
const _ROUND_KEY_RE = /^[1-9]\d*$/;
const _ROUND_PICTURE_RE = /^[0-9a-f]{16}$/;

/** @param {unknown} rec @returns {Record<string, unknown> | null} the picture record without done, keys in output order */
function _roundPicture(rec) {
  if (!_isRecord(rec) || typeof rec.p !== "string" || !_ROUND_PICTURE_RE.test(rec.p) || !_isCount(rec.t)) return null;
  /** @type {Record<string, unknown>} */
  const out = { p: rec.p, t: rec.t };
  if (rec.c === 1) out.c = 1;
  for (const key of Object.keys(rec).sort()) {
    if (key === "p" || key === "t" || key === "c" || key === "done" || key === "__proto__") continue;
    out[key] = rec[key];
  }
  return out;
}

/** @param {Record<string, unknown>} a @param {Record<string, unknown>} b @returns {boolean} whether `a` stays over `b` */
function _roundKeeps(a, b) {
  const ca = a.c === 1, cb = b.c === 1;
  if (ca !== cb) return ca;
  if (a.t !== b.t) return /** @type {number} */ (a.t) < /** @type {number} */ (b.t);
  return _tieKeeps(a, b, false);
}

/** @param {unknown} a @param {unknown} b @returns {Record<string, Record<string, unknown>>} */
function _mergeRounds(a, b) {
  const sides = [a, b].filter(_isRecord);
  const keys = [...new Set(sides.flatMap((side) => Object.keys(side)))].filter((key) => _ROUND_KEY_RE.test(key));
  // Numeric order: keys hold no leading zero, so the shorter is the smaller and equal lengths compare as text.
  keys.sort((x, y) => x.length - y.length || (x < y ? -1 : x > y ? 1 : 0));
  /** @type {Record<string, Record<string, unknown>>} */
  const out = {};
  for (const key of keys) {
    const recs = sides.map((side) => _own(side, key));
    /** @type {Record<string, unknown> | null} */
    let kept = null;
    /** @type {number | undefined} */
    let done;
    for (const rec of recs) {
      const picture = _roundPicture(rec);
      if (picture && (!kept || !_roundKeeps(kept, picture))) kept = picture;
      const d = _isRecord(rec) ? rec.done : undefined;
      if (_isCount(d) && (done === undefined || d < done)) done = d;
    }
    if (!kept && done === undefined) continue;
    out[key] = { ...(kept ?? {}), ...(done !== undefined ? { done } : {}) };
  }
  return out;
}

const _DOC_KNOWN = ["bookmarks", "settings", "lastRead", "reading", "profile", "schemaVersion", "deviceId"];
const _READING_KNOWN = ["counts", "partial", "verses", "cheered", "log", "offices", "rounds"];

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

// The fields of a progress file's data this build does not know, in the data's order. The merge keeps one of two copies
// of such a field by the tie rule alone (_copyUnknown), where a build that knows it would have merged them: a device
// whose progress file holds one is not cleaned up (4단계 계획 해석 6). Data that is no object has none.
/**
 * "__proto__" is left out: _copyUnknown never copies it, so no merge keeps it, and listing it would hold its device back
 * from cleanup for good.
 * @param {unknown} data @returns {string[]}
 */
function unknownReadingFields(data) {
  if (!_isRecord(data)) return [];
  return Object.keys(data).filter((key) => key !== "__proto__" && !_READING_KNOWN.includes(key));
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
  const verses = _mergeVerses(_own(L, "verses"), _own(R, "verses"), counts);
  if (Object.keys(verses).length) out.verses = verses;
  const cheers = [_own(L, "cheered"), _own(R, "cheered")].filter(_isCount);
  if (cheers.length) out.cheered = Math.max(...cheers);
  const log = mergeLog(_own(L, "log"), _own(R, "log"));
  if (log.length) out.log = log;
  const offices = _mergeOffices(_own(L, "offices"), _own(R, "offices"));
  if (Object.keys(offices).length) out.offices = offices;
  const rounds = _mergeRounds(_own(L, "rounds"), _own(R, "rounds"));
  if (Object.keys(rounds).length) out.rounds = rounds;
  _copyUnknown(out, L, R, _READING_KNOWN);
  return out;
}

/** @param {{ reading?: unknown }} a @param {{ reading?: unknown }} b @returns {boolean} */
function sameReading(a, b) {
  // A record nested deeply enough (an import keeps unknown fields) overflows the walk. Unserializable counts as
  // different, so the caller redraws.
  try {
    return _stableJson(a?.reading ?? null) === _stableJson(b?.reading ?? null);
  } catch { return false; }
}

/** @returns {ReadingRecord} */
function loadReading() {
  const r = _load(false).reading;
  return _isRecord(r) ? r : {};
}

// The doc without the old field's read log, and that field's well-formed entries (5단계 계획 해석 4). The doc given is
// not changed. A log that is no array gives none.
/** @param {SyncDoc} doc @returns {{ doc: SyncDoc, log: ReadingLogEntry[] }} */
function splitLog(doc) {
  const reading = _isRecord(doc?.reading) ? doc.reading : undefined;
  if (!reading || !Object.hasOwn(reading, "log")) return { doc: { ...doc }, log: [] };
  const { log, ...rest } = reading;
  return { doc: { ...doc, reading: rest }, log: Array.isArray(log) ? log.filter(isLogEntry).map((e) => /** @type {ReadingLogEntry} */ ([...e])) : [] };
}

// Takes one entry out of the old field (the one whose JSON is the same) and saves; null when it is not there, so
// nothing is written (5단계 계획 해석 2). The new entry went in with the chapter count in one save, and the database
// has it by now.
/** @param {ReadingLogEntry} entry @returns {SaveOutcome | null} */
function dropLogEntry(entry) {
  const doc = _load(false);
  const reading = doc.reading;
  if (!_isRecord(reading) || !Array.isArray(reading.log)) return null;
  const key = JSON.stringify(entry);
  const rest = reading.log.filter((e) => JSON.stringify(e) !== key);
  if (rest.length === reading.log.length) return null;
  if (rest.length) reading.log = rest;
  else delete reading.log;
  return saveLocal(doc);
}

/** @param {ReadingRecord} reading @returns {SaveOutcome} */
function saveReading(reading) {
  const doc = _load(false);
  doc.reading = reading;
  return saveLocal(doc);
}

// ── 올리지 않은 고르기 표시(ADR-102 §4, 설계 reading-grid §6의 7, 10, 11) ──
// 연결한 기기가 통계 화면에서 그림을 정해 `rounds[R]`에 저장하기 전에 이 기기에만 남기는 표시 `{ R, p, t, at }`이다(`at`은 남긴 때의
// 기기 시각, 밀리초). 동기화로 올린 것을 확인하면 지운다(js/app/reading-rounds.js `choosePicture`). 확인하지 못하면 그 기록을 거두어
// (`withdrawPick`), 올리지 못한 기록이 며칠 뒤 올라가 다른 기기가 그사이 정한 그림을 바꾸지 않게 한다(설계 §7 경우 2-2). 기기 밖으로
// 나가지 않는다. 같은 한도를 js/app/reading-rounds.js `PICK_WAIT_MS`가 쓴다. 둘을 함께 고친다.
const _PICK_KEY = "bible-round-pick-pending";
const _PICK_WAIT_MS = 30_000;

/** @returns {{ R: number, p: string, t: number, at: number } | null} the marker, if one is stored in form */
function loadPickMarker() {
  try {
    const m = JSON.parse(localStorage.getItem(_PICK_KEY) ?? "null");
    if (!_isRecord(m) || !Number.isSafeInteger(m.R) || /** @type {number} */ (m.R) < 1) return null;
    if (typeof m.p !== "string" || !_ROUND_PICTURE_RE.test(m.p) || !_isCount(m.t)) return null;
    if (typeof m.at !== "number" || !Number.isFinite(m.at)) return null;
    return { R: /** @type {number} */ (m.R), p: m.p, t: /** @type {number} */ (m.t), at: m.at };
  } catch { return null; }
}

/** @param {{ R: number, p: string, t: number, at: number }} marker @returns {boolean} whether it was stored */
function savePickMarker(marker) {
  try {
    localStorage.setItem(_PICK_KEY, JSON.stringify({ R: marker.R, p: marker.p, t: marker.t, at: marker.at }));
    return true;
  } catch { return false; }
}

function clearPickMarker() {
  try { localStorage.removeItem(_PICK_KEY); } catch { /* private mode: nothing was stored */ }
}

/**
 * Takes back the pick the marker names (설계 §6의 10): `rounds[R]` loses `p`, `t` and `c` only while they are still the
 * marker's (`c` 1, as a marker is left only when connected); its `done` and other fields stay, and a round left empty
 * goes. The doc is saved only when something changed. null when there was nothing to take back.
 * @param {unknown} marker @returns {SaveOutcome | null}
 */
function withdrawPick(marker) {
  if (!_isRecord(marker) || !Number.isSafeInteger(marker.R)) return null;
  const key = String(marker.R);
  const doc = _load(false);
  const reading = doc.reading;
  if (!_isRecord(reading) || !_isRecord(reading.rounds) || !Object.hasOwn(reading.rounds, key)) return null;
  const rec = reading.rounds[key];
  if (!_isRecord(rec) || rec.p !== marker.p || rec.t !== marker.t || rec.c !== 1) return null;
  const { p: _p, t: _t, c: _c, ...rest } = rec;
  /** @type {Record<string, unknown>} */
  const rounds = { ...reading.rounds };
  if (Object.keys(rest).length) rounds[key] = rest;
  else delete rounds[key];
  if (Object.keys(rounds).length) reading.rounds = /** @type {Record<string, ReadingRound>} */ (rounds);
  else delete reading.rounds;
  return saveLocal(doc);
}

/**
 * At the page's first sync cycle (state-machine.js, before it starts): a marker left more than `_PICK_WAIT_MS` ago, or
 * dated after now (the clock was set back), belongs to a tab that closed while it waited for the upload. Its pick is taken
 * back and the marker goes (설계 §6의 11). A younger marker may be another tab's still waiting, and stays. A marker not in
 * form goes too.
 * @param {number} nowMs
 */
function dropStalePick(nowMs) {
  let raw = null;
  try { raw = localStorage.getItem(_PICK_KEY); } catch { return; }
  if (raw === null) return;
  const marker = loadPickMarker();
  if (marker && marker.at <= nowMs && nowMs - marker.at <= _PICK_WAIT_MS) return;
  if (marker) withdrawPick(marker);
  clearPickMarker();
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
    if (key === "sunsetPlace") continue;   // 전에 저장한 위치는 옮기지 않는다(ADR-112 §3)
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

// The text a setting's device key holds for a synced value. 「자동 업데이트」 off is "0", as the switch writes it: 2.4.x reads
// only "0" as off, so an app rolled back to it keeps the choice (ADR-112 §1).
/** @param {string} key @param {unknown} v @returns {string} */
function _settingText(key, v) {
  if (key === "autoUpdate" && !v) return "0";
  return typeof v === "string" ? v : JSON.stringify(v);
}

/** @returns {Record<string, unknown> | null} what _ADDED_SEEN_KEY holds, null when nothing is noted */
function _notedSettings() {
  try {
    const seen = JSON.parse(localStorage.getItem(_ADDED_SEEN_KEY) ?? "null");
    return _isRecord(seen) ? seen : null;
  } catch { return null; }
}

// Notes the device keys of `keys`, settings ADR-112 added, as they are now (_ADDED_SEEN_KEY). The others keep their note.
/** @param {readonly SettingKey[]} [keys] */
function _noteAddedSettings(keys = _ADDED_SETTINGS) {
  try {
    const seen = _notedSettings() ?? {};
    const next = Object.fromEntries(_ADDED_SETTINGS
      .filter((key) => keys.includes(key) || Object.hasOwn(seen, key))
      .map((key) => [key, keys.includes(key) ? localStorage.getItem(_SETTING_LS_KEYS[key]) : seen[key]]));
    const now = JSON.stringify(next);
    if (localStorage.getItem(_ADDED_SEEN_KEY) !== now) localStorage.setItem(_ADDED_SEEN_KEY, now);
  } catch {}
}

// What _ADDED_SEEN_KEY holds for a place this version kept in its key and a full storage refused to the document: it was
// turned on under 「동기화를 켜면 Google Drive에도」, so the next start may save it. One 2.4.x wrote does not match (ADR-112 §3).
/** @param {string} raw @returns {string} */
function _unsavedPlaceNote(raw) { return `unsaved:${_cyrb53(raw)}`; }

function _noteUnsavedPlace() {
  try {
    const raw = localStorage.getItem(_SETTING_LS_KEYS.sunsetPlace);
    if (raw === null) return;   // turned off: the missing key says it (takeKeyChoices)
    localStorage.setItem(_ADDED_SEEN_KEY, JSON.stringify({ ..._notedSettings(), sunsetPlace: _unsavedPlaceNote(raw) }));
  } catch {}
}

// A key that is not as this version last noted it holds a choice the document lacks: 2.4.x, which the app was rolled
// back to, writes only the key, and a full storage may have refused the document (saveSetting). That choice is this
// device's latest, so it is saved as one made now. Else the document's older value would come back over it, a location
// turned off included. A location turned on there is not taken: 2.4.x says it stays on the device (ADR-112 §3). A key
// with nothing noted (the first start of this version) has nothing to compare. Returns the keys the document refused
// again: they stay as they are, not noted, for the next start. A sync cycle calls it too, before it reads the document:
// the merge writes the document's values to the keys (applyToLegacyKeys), and would undo such a choice.
/** @returns {Set<SettingKey>} */
function takeKeyChoices() {
  /** @type {Set<SettingKey>} */
  const refused = new Set();
  const seen = _notedSettings();
  if (!seen) return refused;
  /** @param {SettingKey} key @param {unknown} v */
  const take = (key, v) => { if (saveSetting(key, v) !== "saved") refused.add(key); };
  const differing = _ADDED_SETTINGS.filter((key) => Object.hasOwn(seen, key) && localStorage.getItem(_SETTING_LS_KEYS[key]) !== seen[key]);
  if (!differing.length) return refused;
  const settings = _load(false).settings;
  for (const key of differing) {
    const raw = localStorage.getItem(_SETTING_LS_KEYS[key]);
    const held = settings?.[key]?.v;
    if (key === "sunsetPlace") {
      if (raw === null) { if (held) take(key, false); }
      else if (seen[key] === _unsavedPlaceNote(raw)) take(key, _legacySettingValue(raw));
    } else if (key === "autoUpdate") {
      const on = raw !== "0" && raw !== "false";
      if (held == null || !!held !== on) take(key, on);
    } else if (raw !== null && raw !== _settingText(key, held)) {
      take(key, _legacySettingValue(raw));
    }
  }
  return refused;
}

// The settings ADR-112 added, written from the document to the device keys. 2.4.x merges them into its document without
// writing the keys, and a cycle writes them only when it merges something: after the update the device went on using its
// old values. A key already saying the same is left alone: none is 「자동 업데이트」 on, or no place. Each key is written on its
// own, as in applyToLegacyKeys: one the browser refuses keeps its old value for the next start.
/** @param {SyncDoc} doc @param {readonly SettingKey[]} keys */
function _writeAddedSettings(doc, keys) {
  for (const key of keys) {
    const s = doc.settings?.[key];
    if (!_hasValue(s)) continue;
    const raw = localStorage.getItem(_SETTING_LS_KEYS[key]);
    if (raw === null && ((key === "autoUpdate" && s.v) || (key === "sunsetPlace" && !s.v))) continue;
    const text = _settingText(key, s.v);
    if (raw !== text) try { localStorage.setItem(_SETTING_LS_KEYS[key], text); } catch {}
  }
}

// Settings an earlier version kept on the device only (_ADOPTED_SETTINGS) move into the document at time 0, once: a
// value chosen on any device since then wins, and a document that holds one is left alone and gives the device its value
// (_writeAddedSettings). Runs at every start, after migrateLegacyIfNeeded; may not throw, for the same reason.
function adoptDeviceSettings() {
  try {
    if (!_accountWritable()) return;
    const refused = takeKeyChoices();
    const settled = _ADDED_SETTINGS.filter((key) => !refused.has(key));
    const doc = _load(false);
    _writeAddedSettings(doc, settled);
    let moved = false;
    for (const key of _ADOPTED_SETTINGS) {
      const raw = localStorage.getItem(_SETTING_LS_KEYS[key]);
      if (raw === null || _hasValue(doc.settings[key])) continue;
      doc.settings[key] = { v: _legacySettingValue(raw), _u: 0 };
      moved = true;
    }
    if (moved) saveLocal(doc);
    _noteAddedSettings(settled);
  } catch {}
}

// ── Merge ─────────────────────────────────────────────────────────────────────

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

// The copy that stays with this device's expand state: its value, or no value when this device holds none. Another
// copy's expand state never comes in (규칙 26): expanding is no content (_contentKey leaves it out, so opening a folder
// keeps its time), and taken from another copy it closed the folder the user had just opened, or opened one never
// touched here (2026-10-31 리뷰, 사용자 결정). Leaving the key out (rather than setting it to undefined) keeps the
// merge equal to the doc as stored and read back.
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

  // Profile (ADR-094 §6): per-entry LWW over the union of both sides' entries, as the settings. A doc with no profile on
  // either side gets none, so a merge of docs that never had one does not change their data hash.
  const profile = _mergeProfile(local.profile, remote.profile);
  if (profile) merged.profile = profile;

  // Top-level fields this build does not know are kept, not dropped with the rebuilt doc.
  _copyUnknown(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (merged)), local, remote, _DOC_KNOWN);

  return merged;
}

// The profile's entries (ADR-094 §6): each kept by the later time, then the tie rule (_laterRecord), as the settings. An
// entry this build does not know is kept. A side that is no object counts as none; an entry that is no object counts as
// the empty default. Undefined when neither side holds a profile.
/** @param {unknown} local @param {unknown} remote @returns {SyncProfile | undefined} */
function _mergeProfile(local, remote) {
  const L = _isRecord(local) ? local : undefined;
  const R = _isRecord(remote) ? remote : undefined;
  if (!L && !R) return undefined;
  /** @type {Record<string, MTimed<string | null>>} */
  const out = {};
  for (const key of new Set([...Object.keys(L ?? {}), ...Object.keys(R ?? {})])) {
    if (key === "__proto__") continue;
    const l = _own(L, key), r = _own(R, key);
    const lv = _isRecord(l) ? l : { v: null, _u: 0 };
    const rv = _isRecord(r) ? r : { v: null, _u: 0 };
    out[key] = /** @type {MTimed<string | null>} */ (_laterRecord(lv, rv));
  }
  return /** @type {SyncProfile} */ (out);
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
// from Drive. Their cleanup waits for a later stage of the Drive sync redesign.
/** @param {number} [ageDays] */
function sweepRetiredSettings(ageDays = 30) {
  const cutoff = Date.now() - ageDays * 864e5;
  const doc = loadLocal();
  let removed = 0;
  for (const [key, s] of Object.entries(doc.settings ?? {})) {
    if (s?.v === null && s._u > 0 && s._u < cutoff) { delete doc.settings[key]; removed++; }
  }
  if (removed > 0) saveLocal(doc);
}

// 전례독서 알림의 그룹 비밀값은 만든 계정의 것이다(ADR-109 §2). 다른 계정으로 로그인하면 합치기 전에 뺀다. 남겨 두면 새 계정의 Drive로 가고,
// 시각이 늦으면 그 계정의 것을 이긴다. 처음 값으로 되돌릴 뿐 지운 기록은 남기지 않아, 새 계정의 것이 그대로 온다.
function dropReminderGroup() {
  try { localStorage.removeItem(_SETTING_LS_KEYS.reminderGroup); } catch {}
  const doc = _load(false);
  if (doc.settings?.reminderGroup?.v == null) return;
  doc.settings.reminderGroup = { v: null, _u: 0 };
  saveLocal(doc);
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
    if (s?.v != null) write(lsKey, _settingText(key, s.v));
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
  if (!blocked) _noteAddedSettings();
  return refused;
}

window.syncStoreV2 = {
  getDeviceId,
  loadLocal, saveLocal,
  sweepRetiredSettings, dropReminderGroup,
  fitsStorage,
  loadBookmarks, saveBookmarks, projectedBookmarksEntry,
  saveSetting, saveLastRead,
  loadProfile, saveProfileEntry,
  mergeReading, sameReading, loadReading, saveReading, unknownReadingFields,
  PICK_KEY: _PICK_KEY, loadPickMarker, savePickMarker, clearPickMarker, withdrawPick, dropStalePick,
  isLogEntry, mergeLog, splitLog, dropLogEntry,
  migrateLegacyIfNeeded, adoptDeviceSettings, takeKeyChoices,
  mergeDocs, mergeAll, remoteChanges, dataHash, docHashMatches, renewDeviceId,
  validateRemote,
  bookmarkTreeFromFlat, applyToLegacyKeys,
};

// Marker so TypeScript treats this file as an ES module (function/typedef
// scope = module scope). Required because js/app/storage.js (ADR-018 Phase 2)
// also defines top-level `saveBookmarks`/`loadBookmarks`, which would
// otherwise collide at the global script scope. Other sync files reach
// these functions only through the `window.syncStoreV2` facade above, so
// no caller change is needed. See ADR-018 §"채택 방식 — module-vs-script 예외".
export {};
