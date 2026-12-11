// ── Unit tests for js/app/bookmark-import.js ─────────────────────────────────
// Run with: node --test tests/unit/bookmark-import.test.js
//
// The import's checks and sums without the screen (2026-12-05 — moved out of bookmark-modals.js with these tests,
// which bookmark.test.js held). Same vm + BEGIN/END marker slice approach as bookmark.test.js: the IMPORT_CALC block
// runs in a vm context beside the blocks that stand in for its imports — VERSE_SPEC (isWellFormedSpec, and the
// wholeVerseSpec the move of the pre-#205 ranges calls), bookmark-core.js's BOOKMARK_QUERY (_walkBookmarks),
// BOOKMARK_LABEL and BOOKMARK_LEGACY (migrateLegacyBookmark, with helpers.js's naming) — and the real sync store
// (js/sync/store-v2.js), whose fitsStorage is the size check's rule.
//
// Coverage: reading the file (_readImportFile · _validateImportData), the item check (_sanitizeImportItems — ADR-040,
// with the sync store's save-and-read round trips), notes and folder names past 64 (_clampNote · _clampFolderName),
// the merge (_mergeBookmarkStores), the count (_countBookmarks), the size check over the app's two storage layers as
// WebKit counts them (_fitsStorage · _makeRoomForImport, ADR-015 D7), a press (_importRefusal · _importWays ·
// _pressImport), a file read (_importOpens · _prepareImport), and import files by their shape end to end.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripEsmMarker, makeLocalStorage } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const source = (rel) => fs.readFileSync(path.resolve(__dirname, "../../js", rel), "utf8");
const IMPORT_SOURCE = source("app/bookmark-import.js");
const VERSE_SPEC_SOURCE = source("app/verse-spec.js");
const BOOKMARK_CORE_SOURCE = source("app/bookmark-core.js");
const HELPERS_SOURCE = stripEsmMarker(source("app/helpers.js"));
// The sync store (js/sync/store-v2.js): the import's size check asks it (fitsStorage), and the round-trip and storage
// tests save through it.
const STORE_V2_SOURCE = stripEsmMarker(source("sync/store-v2.js"));

function extractBlock(name, src) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = src.indexOf(begin);
  const endIdx = src.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return src.slice(startIdx, endIdx + end.length);
}

// The sync store in its own realm, as the page loads it before the app modules: its window.syncStoreV2, and its
// top-level constants read as expressions.
function loadSyncStoreRealm(localStorage = makeLocalStorage({})) {
  const win = {};
  const ctx = {
    localStorage, window: win,
    JSON, Object, Array, Set, Map, String, Number, Boolean, Math, Date, console, Error, isNaN, parseInt,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(STORE_V2_SOURCE, ctx, { filename: "store-v2.js" });
  return { syncStoreV2: win.syncStoreV2, constant: (name) => vm.runInContext(name, ctx) };
}

// chUnit, chapterTitle and verseRefLabel — helpers.js's, which bookmark-core.js reads from window.appHelpers — for the
// default names the move of the pre-#205 ranges makes again.
function realNaming() {
  const ctx = { window: {}, Object, Array, String, Math, Number, JSON, console, Error };
  vm.createContext(ctx);
  vm.runInContext(HELPERS_SOURCE, ctx, { filename: "helpers.js" });
  const { chUnit, chapterTitle, verseRefLabel } = ctx.window.appHelpers;
  return { chUnit, chapterTitle, verseRefLabel };
}

// ── IMPORT_CALC loader ──────────────────────────────────────────────────────
// `syncStore: false` leaves window.syncStoreV2 out, as a page whose store-v2.js failed to load.
function loadImportCalc({ syncStore = true } = {}) {
  // The size check (_fitsStorage) asks the sync store's rule (store-v2.js fitsStorage), which the page loads first.
  const sync = loadSyncStoreRealm();
  const ctx = {
    Object, Array, Set, Map, String, Number, Math, JSON, console, Error, parseInt, ...realNaming(),
    window: syncStore ? { syncStoreV2: sync.syncStoreV2 } : {},
  };
  vm.createContext(ctx);
  // The imports of bookmark-import.js: isWellFormedSpec (verse-spec.js), _walkBookmarks and migrateLegacyBookmark
  // (bookmark-core.js — migrateLegacyBookmark names with changeBookmarkRange, the BOOKMARK_LABEL block).
  vm.runInContext(extractBlock("VERSE_SPEC", VERSE_SPEC_SOURCE), ctx, { filename: "verse-spec.js" });
  vm.runInContext(
    ["BOOKMARK_QUERY", "BOOKMARK_LABEL", "BOOKMARK_LEGACY"].map((b) => extractBlock(b, BOOKMARK_CORE_SOURCE)).join("\n"),
    ctx,
    { filename: "bookmark-core.js" },
  );
  vm.runInContext(extractBlock("IMPORT_CALC", IMPORT_SOURCE), ctx, { filename: "bookmark-import.js" });
  // A top-level const is not a property of the context's global — read it as an expression.
  const constant = (name) => vm.runInContext(name, ctx);
  return {
    _validateImportData: ctx._validateImportData,
    _mergeBookmarkStores: ctx._mergeBookmarkStores,
    _countBookmarks: ctx._countBookmarks,
    _sanitizeImportItems: ctx._sanitizeImportItems,
    _fitsStorage: ctx._fitsStorage,
    _makeRoomForImport: ctx._makeRoomForImport,
    _importRefusal: ctx._importRefusal,
    _importWays: ctx._importWays,
    _importOpens: ctx._importOpens,
    _readImportFile: ctx._readImportFile,
    _prepareImport: ctx._prepareImport,
    _pressImport: ctx._pressImport,
    _clampNote: ctx._clampNote,
    _importShortenedNotice: ctx._importShortenedNotice,
    _clampFolderName: ctx._clampFolderName,
    _importShortenedFolderNotice: ctx._importShortenedFolderNotice,
    BOOKMARK_NOTE_MAX: constant("BOOKMARK_NOTE_MAX"),
    FOLDER_NAME_MAX: constant("FOLDER_NAME_MAX"),
    IMPORT_NO_ROOM_REFUSAL: constant("IMPORT_NO_ROOM_REFUSAL"),
    IMPORT_MERGE_REFUSAL: constant("IMPORT_MERGE_REFUSAL"),
    IMPORT_OVERWRITE_REFUSAL: constant("IMPORT_OVERWRITE_REFUSAL"),
    IMPORT_NO_SYNC_STORE: constant("IMPORT_NO_SYNC_STORE"),
    IMPORT_NOT_JSON: constant("IMPORT_NOT_JSON"),
    IMPORT_NOT_BOOKMARKS: constant("IMPORT_NOT_BOOKMARKS"),
    IMPORT_TOO_LARGE: constant("IMPORT_TOO_LARGE"),
    IMPORT_MAX_FOLDER_DEPTH: constant("IMPORT_MAX_FOLDER_DEPTH"),
    IMPORT_MAX_FIELD_DEPTH: constant("IMPORT_MAX_FIELD_DEPTH"),
    STORAGE_QUOTA_BYTES: sync.constant("_STORAGE_QUOTA_BYTES"),
    STORAGE_HEADROOM_BYTES: sync.constant("_STORAGE_HEADROOM_BYTES"),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// IMPORT_CALC tests
// ─────────────────────────────────────────────────────────────────────────────

// ── _validateImportData ─────────────────────────────────────────────────────

test("_validateImportData: null/undefined → false", () => {
  const h = loadImportCalc();
  assert.equal(h._validateImportData(null), false);
  assert.equal(h._validateImportData(undefined), false);
});

test("_validateImportData: non-object primitives → false", () => {
  const h = loadImportCalc();
  assert.equal(h._validateImportData("string"), false);
  assert.equal(h._validateImportData(123), false);
  assert.equal(h._validateImportData(true), false);
});

test("_validateImportData: object without bookmarks array → false", () => {
  const h = loadImportCalc();
  assert.equal(h._validateImportData({}), false);
  assert.equal(h._validateImportData({ bookmarks: "not array" }), false);
  assert.equal(h._validateImportData({ bookmarks: { items: [] } }), false);
  assert.equal(h._validateImportData({ bookmarks: null }), false);
});

test("_validateImportData: object with bookmarks array → true (even if empty)", () => {
  const h = loadImportCalc();
  assert.equal(h._validateImportData({ bookmarks: [] }), true);
  assert.equal(h._validateImportData({ bookmarks: [{}] }), true);
  assert.equal(h._validateImportData({ _version: 1, exportedAt: 0, bookmarks: [] }), true);
});

// ── _mergeBookmarkStores ────────────────────────────────────────────────────

test("_mergeBookmarkStores: empty existing + non-empty incoming → all incoming", () => {
  const h = loadImportCalc();
  const incoming = [
    { type: "bookmark", id: "a", bookId: "gen", chapter: 1 },
    { type: "bookmark", id: "b", bookId: "exo", chapter: 2 },
  ];
  const merged = h._mergeBookmarkStores([], incoming);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, "a");
  assert.equal(merged[1].id, "b");
});

test("_mergeBookmarkStores: non-empty existing + empty incoming → existing unchanged", () => {
  const h = loadImportCalc();
  const existing = [{ type: "bookmark", id: "a" }];
  const merged = h._mergeBookmarkStores(existing, []);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "a");
});

test("_mergeBookmarkStores: duplicate id → existing wins (incoming dropped)", () => {
  const h = loadImportCalc();
  const existing = [{ type: "bookmark", id: "a", label: "from-existing" }];
  const incoming = [{ type: "bookmark", id: "a", label: "from-incoming" }];
  const merged = h._mergeBookmarkStores(existing, incoming);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].label, "from-existing");
});

test("_mergeBookmarkStores: distinct ids merge as union", () => {
  const h = loadImportCalc();
  const existing = [{ type: "bookmark", id: "a" }];
  const incoming = [{ type: "bookmark", id: "b" }];
  const merged = h._mergeBookmarkStores(existing, incoming);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((m) => m.id), ["a", "b"]);
});

test("_mergeBookmarkStores: folder with new id keeps its children (filtered by id)", () => {
  const h = loadImportCalc();
  const existing = [{ type: "bookmark", id: "child-1" }];  // id duplicates incoming child
  const incoming = [
    {
      type: "folder",
      id: "new-folder",
      children: [
        { type: "bookmark", id: "child-1" },  // duplicate
        { type: "bookmark", id: "child-2" },  // unique
      ],
    },
  ];
  const merged = h._mergeBookmarkStores(existing, incoming);
  // existing 1 + new folder appended
  assert.equal(merged.length, 2);
  const folder = merged[1];
  assert.equal(folder.type, "folder");
  assert.equal(folder.id, "new-folder");
  // child-1 (duplicate of existing) filtered out
  assert.equal(folder.children.length, 1);
  assert.equal(folder.children[0].id, "child-2");
});

// 같은 id의 폴더는 그 안으로 들어가 새 항목만 더한다. 폴더의 자리와 이름은 지금 목록을 따른다(ADR-011 Phase 2a
// 「폴더 children 재귀 처리」, known-issues §15.1). 전에는 폴더를 안의 것까지 건너뛰어 백업의 새 북마크가 빠졌다.

test("_mergeBookmarkStores: duplicate folder id → its new children join the existing folder, name kept", () => {
  const h = loadImportCalc();
  const existing = [{ type: "folder", id: "fld-1", name: "지금", children: [{ type: "bookmark", id: "old" }] }];
  const incoming = [
    {
      type: "folder",
      id: "fld-1",  // duplicate
      name: "백업",
      children: [{ type: "bookmark", id: "old" }, { type: "bookmark", id: "new" }],
    },
  ];
  const merged = h._mergeBookmarkStores(existing, incoming);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, "fld-1");
  assert.equal(merged[0].name, "지금");
  assert.deepEqual(merged[0].children.map((c) => c.id), ["old", "new"]);
});

test("_mergeBookmarkStores: a duplicate folder elsewhere in the file fills the existing one where it stands", () => {
  const h = loadImportCalc();
  const existing = [
    { type: "bookmark", id: "a" },
    { type: "folder", id: "fld-1", name: "지금", children: [] },
  ];
  const incoming = [
    { type: "folder", id: "outer", name: "새 폴더", children: [
      { type: "folder", id: "fld-1", name: "백업", children: [{ type: "bookmark", id: "new" }] },
    ] },
  ];
  const merged = h._mergeBookmarkStores(existing, incoming);
  assert.deepEqual(merged.map((n) => n.id), ["a", "fld-1", "outer"]);
  assert.deepEqual(merged[1].children.map((c) => c.id), ["new"]);
  assert.deepEqual(merged[2].children, []);   // the new folder comes in; the folder it held stays where it is
});

test("_mergeBookmarkStores: duplicate folders nest — new items reach the inner existing folder", () => {
  const h = loadImportCalc();
  const existing = [
    { type: "folder", id: "f", children: [{ type: "folder", id: "g", children: [{ type: "bookmark", id: "x" }] }] },
  ];
  const incoming = [
    { type: "folder", id: "f", children: [
      { type: "folder", id: "g", children: [{ type: "bookmark", id: "x" }, { type: "bookmark", id: "y" }] },
      { type: "bookmark", id: "z" },
    ] },
  ];
  const merged = h._mergeBookmarkStores(existing, incoming);
  assert.equal(merged.length, 1);
  const f = merged[0];
  assert.deepEqual(f.children.map((c) => c.id), ["g", "z"]);
  assert.deepEqual(f.children[0].children.map((c) => c.id), ["x", "y"]);
});

test("_mergeBookmarkStores: a folder whose id is an existing bookmark is skipped with its children", () => {
  // The import check leaves these out first (ADR-040 — an id of the other kind); merge does not fold them in either.
  const h = loadImportCalc();
  const existing = [{ type: "bookmark", id: "dup" }];
  const incoming = [{ type: "folder", id: "dup", children: [{ type: "bookmark", id: "inner" }] }];
  const merged = h._mergeBookmarkStores(existing, incoming);
  assert.deepEqual(JSON.parse(JSON.stringify(merged)), [{ type: "bookmark", id: "dup" }]);
});

test("_mergeBookmarkStores: the merged list stays within 64 levels — a folder that would go deeper is left out with its contents", () => {
  // A folder the list has is filled where it stands, so the file's depth adds to the list's (PR #438 review): the
  // import check's 64-level limit (ADR-040) holds for the merged list too.
  const h = loadImportCalc();
  /** @param {string} prefix @param {number} n */
  const chain = (prefix, n) => {
    let node = null;
    for (let i = n; i >= 1; i--) node = { type: "folder", id: `${prefix}${i}`, name: "", children: node ? [node] : [] };
    return node;
  };
  const depthOf = (nodes) => Math.max(0, ...nodes.map((n) => (n.type === "folder" ? 1 + depthOf(n.children) : 0)));
  const existing = [chain("a", 64)];
  const incoming = [
    { type: "folder", id: "a64", name: "", children: [chain("b", 3), { type: "bookmark", id: "x" }] },
    { type: "folder", id: "a10", name: "", children: [chain("c", 3)] },
  ];
  const merged = h._mergeBookmarkStores(existing, incoming);
  assert.equal(depthOf(merged), 64);
  const at = (level) => { let f = merged[0]; for (let i = 1; i < level; i++) f = f.children[0]; return f; };
  assert.deepEqual(at(64).children.map((c) => c.id), ["x"]);          // the bookmark joins; the folder would be 65th
  assert.deepEqual(at(10).children.map((c) => c.id), ["a11", "c1"]);  // 13 levels fit
});

test("_mergeBookmarkStores: a folder the list has, inside a new folder left out for depth, still gets its new items", () => {
  // The new folder would sit 65th and is left out with what it holds — but a folder the list already has is filled
  // where it stands wherever it shows up in the file, so its new bookmark has no depth problem (2nd review of PR #438).
  const h = loadImportCalc();
  let deep = null;
  for (let i = 64; i >= 1; i--) deep = { type: "folder", id: `a${i}`, name: "", children: deep ? [deep] : [] };
  const existing = [deep, { type: "folder", id: "e", name: "얕은 폴더", children: [] }];
  const incoming = [
    { type: "folder", id: "a64", name: "", children: [
      { type: "folder", id: "n", name: "", children: [
        { type: "folder", id: "e", name: "", children: [{ type: "bookmark", id: "z" }] },
        { type: "bookmark", id: "w" },
      ] },
    ] },
  ];
  const merged = h._mergeBookmarkStores(existing, incoming);
  let f = merged[0];
  for (let i = 1; i < 64; i++) f = f.children[0];
  assert.deepEqual(f.children, []);                                   // n would be the 65th level: left out, w with it
  assert.equal(merged.length, 2);                                      // …and not put anywhere else
  assert.deepEqual(merged[1].children.map((c) => c.id), ["z"]);
});

test("_mergeBookmarkStores: inside a folder left out for depth, a folder whose id is a bookmark is skipped with its contents", () => {
  // As addNew does at any depth — the import check leaves these out first (ADR-040), so this only keeps the two
  // paths alike (3rd review of PR #438).
  const h = loadImportCalc();
  let deep = null;
  for (let i = 64; i >= 1; i--) deep = { type: "folder", id: `a${i}`, name: "", children: deep ? [deep] : [] };
  const existing = [deep, { type: "bookmark", id: "e" }, { type: "folder", id: "g", name: "", children: [] }];
  const incoming = [
    { type: "folder", id: "a64", name: "", children: [
      { type: "folder", id: "n", name: "", children: [
        { type: "folder", id: "e", name: "", children: [
          { type: "folder", id: "g", name: "", children: [{ type: "bookmark", id: "z" }] },
        ] },
      ] },
    ] },
  ];
  const merged = h._mergeBookmarkStores(existing, incoming);
  assert.deepEqual(merged[2].children, []);
});

test("_mergeBookmarkStores: the existing tree passed in is left as it was", () => {
  const h = loadImportCalc();
  const existing = [{ type: "folder", id: "f", children: [{ type: "bookmark", id: "x" }] }];
  const before = JSON.stringify(existing);
  h._mergeBookmarkStores(existing, [{ type: "folder", id: "f", children: [{ type: "bookmark", id: "y" }] }]);
  assert.equal(JSON.stringify(existing), before);
});

test("_mergeBookmarkStores: deeply nested folder filters at each level", () => {
  const h = loadImportCalc();
  const existing = [
    { type: "bookmark", id: "deep-child" },
  ];
  const incoming = [
    {
      type: "folder",
      id: "outer",
      children: [
        {
          type: "folder",
          id: "inner",
          children: [
            { type: "bookmark", id: "deep-child" },  // dup
            { type: "bookmark", id: "kept" },         // unique
          ],
        },
      ],
    },
  ];
  const merged = h._mergeBookmarkStores(existing, incoming);
  const inner = merged[1].children[0];
  assert.equal(inner.children.length, 1);
  assert.equal(inner.children[0].id, "kept");
});

test("_mergeBookmarkStores: folder without children property handles gracefully", () => {
  const h = loadImportCalc();
  const incoming = [{ type: "folder", id: "f1" }];  // no children
  const merged = h._mergeBookmarkStores([], incoming);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].children, []);
});

// ── _countBookmarks ─────────────────────────────────────────────────────────

test("_countBookmarks: empty array → 0", () => {
  const h = loadImportCalc();
  assert.equal(h._countBookmarks([]), 0);
});

test("_countBookmarks: flat list of bookmarks → length", () => {
  const h = loadImportCalc();
  const items = [
    { type: "bookmark", id: "a" },
    { type: "bookmark", id: "b" },
    { type: "bookmark", id: "c" },
  ];
  assert.equal(h._countBookmarks(items), 3);
});

test("_countBookmarks: folders themselves do NOT contribute", () => {
  const h = loadImportCalc();
  const items = [{ type: "folder", id: "f", children: [] }];
  assert.equal(h._countBookmarks(items), 0);
});

test("_countBookmarks: folder with bookmark children sums their count", () => {
  const h = loadImportCalc();
  const items = [
    { type: "bookmark", id: "a" },
    {
      type: "folder",
      id: "f",
      children: [
        { type: "bookmark", id: "f-1" },
        { type: "bookmark", id: "f-2" },
      ],
    },
  ];
  assert.equal(h._countBookmarks(items), 3);
});

test("_countBookmarks: deeply nested counts at every level", () => {
  const h = loadImportCalc();
  const items = [
    {
      type: "folder",
      children: [
        { type: "bookmark", id: "b1" },
        {
          type: "folder",
          children: [
            { type: "bookmark", id: "b2" },
            { type: "bookmark", id: "b3" },
            {
              type: "folder",
              children: [{ type: "bookmark", id: "b4" }],
            },
          ],
        },
      ],
    },
  ];
  assert.equal(h._countBookmarks(items), 4);
});

test("_countBookmarks: folder with non-array children is skipped (no throw)", () => {
  const h = loadImportCalc();
  const items = [
    { type: "folder", id: "f" /* no children property */ },
    { type: "folder", id: "f2", children: null },
    { type: "bookmark", id: "b" },
  ];
  assert.equal(h._countBookmarks(items), 1);
});

// ── _sanitizeImportItems ────────────────────────────────────────────────────
// 가져오기는 어긋난 항목만 빼고 들인다(사용자 결정 2026-10-18). 「올바르다」 = 앱이 써 온 모양(ADR-010).

/** Chapter counts for the books these cases use — gen 50 · john 21 · ps 150; anything else is unknown. */
const IMPORT_CHAPTERS = { gen: 50, john: 21, ps: 150 };
const importChapterCountOf = (id) => IMPORT_CHAPTERS[id] ?? null;

/** A bookmark exactly as the app saves it (bookmark-modals.js commitSaveBookmark). */
function appBookmark(over = {}) {
  return { type: "bookmark", id: "b1", bookId: "john", chapter: 3, verseSpec: "16", label: "요한 3:16", note: "", createdAt: 1_700_000_000_000, ...over };
}

test("_sanitizeImportItems: a tree in the app's own shape comes through unchanged", () => {
  const h = loadImportCalc();
  const items = [
    { type: "folder", id: "f1", name: "대림1주일", expanded: false, createdAt: 1, children: [
      appBookmark({ id: "b1" }),
      { type: "folder", id: "f2", name: "", expanded: true, children: [appBookmark({ id: "b2", verseSpec: "1-5,10-15" })] },
    ] },
    appBookmark({ id: "b3", bookId: "gen", chapter: 1, verseSpec: "all", label: "창세 1장" }),
    appBookmark({ id: "b4", bookId: "ps", chapter: 150, verseSpec: "3a,3b,5-7", updatedAt: 2 }),
  ];
  const { nodes, skipped } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.equal(skipped, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(nodes)), items);
});

test("_sanitizeImportItems: empty file → nothing kept, nothing skipped", () => {
  const h = loadImportCalc();
  assert.deepEqual(JSON.parse(JSON.stringify(h._sanitizeImportItems([], importChapterCountOf))), { nodes: [], skipped: 0, shortened: 0, shortenedFolders: 0 });
});

test("_sanitizeImportItems: each ill-formed bookmark is left out and counted", () => {
  const h = loadImportCalc();
  const bad = [
    null, 1, "x", [],                                   // not an object
    appBookmark({ id: "" }), appBookmark({ id: 7 }),       // id
    appBookmark({ type: "note" }),                         // unknown type
    appBookmark({ bookId: undefined }), appBookmark({ bookId: "xyz" }),   // book
    appBookmark({ chapter: 0 }), appBookmark({ chapter: 1.5 }), appBookmark({ chapter: "3" }), appBookmark({ chapter: 22 }),   // chapter (john has 21)
    appBookmark({ verseSpec: undefined }), appBookmark({ verseSpec: "" }), appBookmark({ verseSpec: "1-x" }),
    appBookmark({ verseSpec: "0" }), appBookmark({ verseSpec: "3,abc" }),  // spec — not the form the app writes
    appBookmark({ verseSpec: " 16" }), appBookmark({ verseSpec: "1-20000000" }),
    appBookmark({ label: undefined }), appBookmark({ label: 3 }),          // label
    appBookmark({ note: 5 }), appBookmark({ createdAt: "today" }), appBookmark({ updatedAt: null }),   // optional fields
  ].map((x, i) => (x && typeof x === "object" && !Array.isArray(x) && typeof x.id === "string" && x.id !== "" ? { ...x, id: `bad${i}` } : x));
  const good = appBookmark({ id: "good" });
  const { nodes, skipped } = h._sanitizeImportItems([...bad, good], importChapterCountOf);
  assert.deepEqual(nodes.map((n) => n.id), ["good"]);
  assert.equal(skipped, bad.length);
});

test("_sanitizeImportItems: an ill-formed folder takes its whole subtree, counted node by node", () => {
  const h = loadImportCalc();
  const items = [
    { type: "folder", id: "f1", name: 3, children: [appBookmark({ id: "a" }), { type: "folder", id: "f2", name: "x", children: [appBookmark({ id: "b" })] }] },
    { type: "folder", id: "f3", name: "x", children: "not an array" },
    appBookmark({ id: "c" }),
  ];
  const { nodes, skipped } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.deepEqual(nodes.map((n) => n.id), ["c"]);
  assert.equal(skipped, 4 + 1);   // f1 · a · f2 · b, then f3
});

test("_sanitizeImportItems: a well-formed folder keeps its well-formed children only", () => {
  const h = loadImportCalc();
  const items = [{ type: "folder", id: "f1", name: "x", children: [appBookmark({ id: "a" }), appBookmark({ id: "b", chapter: 99 })] }];
  const { nodes, skipped } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.equal(skipped, 1);
  assert.deepEqual(nodes[0].children.map((n) => n.id), ["a"]);
});

test("_sanitizeImportItems: a repeated id keeps the first well-formed item, anywhere in the tree", () => {
  const h = loadImportCalc();
  const items = [
    appBookmark({ id: "dup", label: "first" }),
    { type: "folder", id: "f1", name: "x", children: [appBookmark({ id: "dup", label: "second" })] },
    appBookmark({ id: "late", chapter: 0 }),      // ill-formed, so the later "late" is the first well-formed one
    appBookmark({ id: "late", label: "kept" }),
  ];
  const { nodes, skipped } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.equal(skipped, 2);
  assert.deepEqual(nodes.map((n) => n.label ?? n.id), ["first", "f1", "kept"]);
  assert.equal(nodes[1].children.length, 0);
});

test("_sanitizeImportItems: unknown fields ride along (a newer app's extras survive)", () => {
  const h = loadImportCalc();
  const items = [appBookmark({ id: "a", color: "red", futureField: { x: 1 } })];
  const { nodes } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.equal(nodes[0].color, "red");
  assert.deepEqual(JSON.parse(JSON.stringify(nodes[0].futureField)), { x: 1 });
});

test("_sanitizeImportItems: an id naming an Object.prototype member is left out (PR #359 review)", () => {
  const h = loadImportCalc();
  const items = [
    appBookmark({ id: "constructor" }), appBookmark({ id: "toString" }), appBookmark({ id: "__proto__" }),
    { type: "folder", id: "hasOwnProperty", name: "x", children: [appBookmark({ id: "inner" })] },
    appBookmark({ id: "ok" }),
  ];
  const { nodes, skipped } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.deepEqual(nodes.map((n) => n.id), ["ok"]);
  assert.equal(skipped, 3 + 2);   // three bookmarks, then the folder with its child
});

test("_sanitizeImportItems: a bookmark carrying children is left out with them — children is structure (PR #359 review)", () => {
  const h = loadImportCalc();
  const items = [
    appBookmark({ id: "b-empty", children: [] }),
    appBookmark({ id: "b-null", children: [null] }),
    appBookmark({ id: "b-kid", children: [appBookmark({ id: "kid" })] }),
    appBookmark({ id: "ok" }),
  ];
  const { nodes, skipped } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.deepEqual(nodes.map((n) => n.id), ["ok"]);
  assert.equal(skipped, 1 + 2 + 2);
});

// Round trip through the real sync store (js/sync/store-v2.js — saveBookmarks · loadBookmarks go through it once
// sync is loaded): what the import check keeps must survive a save and a read. The raw file broke the store in
// three ways, so these tests do exercise the hazards the check guards against (PR #359 review). The store reads a
// toString id since known-issues §15.2, but a device on an older build still fails on one that sync brings it.
function loadSyncStore(localStorage = makeLocalStorage({})) {
  return loadSyncStoreRealm(localStorage).syncStoreV2;
}

test("_sanitizeImportItems: the raw file trips the sync store — a null child, a __proto__ id (a toString id until §15.2)", () => {
  // Throws while flattening — storage.js saveBookmarks swallows it, so 「덮어썼습니다」 stood over an unchanged list.
  assert.throws(() => loadSyncStore().saveBookmarks([appBookmark({ id: "b-kid", children: [null] })]), { name: "TypeError" });
  // The next read called .sort() on the inherited toString and the whole list failed to load — read since
  // known-issues §15.2.
  const s1 = loadSyncStore();
  s1.saveBookmarks([appBookmark({ id: "toString" }), appBookmark({ id: "b" })]);
  assert.deepEqual(s1.loadBookmarks().map((n) => n.id), ["toString", "b"]);
  // Vanishes without a sound.
  const s2 = loadSyncStore();
  s2.saveBookmarks([appBookmark({ id: "__proto__" }), appBookmark({ id: "b" })]);
  assert.deepEqual(s2.loadBookmarks().map((n) => n.id), ["b"]);
});

test("_sanitizeImportItems: what it keeps survives the sync store's save and read unchanged", () => {
  const h = loadImportCalc();
  const raw = [
    { type: "folder", id: "f1", name: "대림", expanded: false, createdAt: 1, children: [appBookmark({ id: "a" }), { type: "folder", id: "f2", name: "", children: [] }] },
    appBookmark({ id: "toString" }),
    appBookmark({ id: "__proto__" }),
    appBookmark({ id: "b-kid", children: [null] }),
    appBookmark({ id: "b", verseSpec: "all" }),
  ];
  const { nodes, skipped } = h._sanitizeImportItems(raw, importChapterCountOf);
  assert.equal(skipped, 1 + 1 + 2);
  const store = loadSyncStore();
  store.saveBookmarks(nodes);
  assert.deepEqual(JSON.parse(JSON.stringify(store.loadBookmarks())), JSON.parse(JSON.stringify(nodes)));
});

// ── 메모 64자(사용자 결정 2026-12-02, known-issues §40) ──
// 가져오는 메모가 64자를 넘으면 64자로 줄여 북마크째 들이고, 줄인 개수를 대화상자가 알린다. 글자는 브라우저의 maxlength가
// 세는 단위(UTF-16 코드 단위, JS `.length`)로 센다. 기기에 이미 있는 메모와 동기화로 받은 메모는 그대로 둔다.

test("BOOKMARK_NOTE_MAX: 64 — the unit the browser's maxlength counts (UTF-16 code units)", () => {
  const h = loadImportCalc();
  assert.equal(h.BOOKMARK_NOTE_MAX, 64);
});

test("_clampNote: up to 64 units as it is, past it the first 64 — a pair is never cut in half", () => {
  const h = loadImportCalc();
  const ko64 = "가".repeat(64);
  assert.equal(h._clampNote(""), "");
  assert.equal(h._clampNote(ko64), ko64);
  assert.equal(h._clampNote(ko64 + "나"), ko64);
  assert.equal(h._clampNote("가".repeat(5000)), ko64);
  // An emoji is a surrogate pair — 2 units. 62 + 🙏 ends on unit 64: kept whole.
  assert.equal(h._clampNote("가".repeat(62) + "🙏" + "나"), "가".repeat(62) + "🙏");
  // 63 + 🙏: the 64th unit is the pair's high half — the cut falls at 63, not leaving a lone half behind.
  const cut = h._clampNote("가".repeat(63) + "🙏");
  assert.equal(cut, "가".repeat(63));
  assert.equal(cut.length, 63);
  // All emoji: 40 of them are 80 units; 32 are kept, 64 units.
  assert.equal(h._clampNote("🙏".repeat(40)), "🙏".repeat(32));
  // Nothing left unpaired anywhere around the cut.
  for (let pre = 0; pre < 6; pre++) {
    const out = h._clampNote("a".repeat(pre) + "😀".repeat(60));
    assert.ok(out.length <= 64 && out.length >= 63, `${pre}: ${out.length}`);
    assert.ok(out.isWellFormed(), `${pre}: a lone surrogate`);
  }
});

test("_sanitizeImportItems: a note past 64 is shortened, the bookmark comes in, and the count says how many", () => {
  const h = loadImportCalc();
  const long = "말씀".repeat(60);   // 120
  const items = [
    appBookmark({ id: "a", note: long }),
    { type: "folder", id: "f", name: "폴더", children: [
      appBookmark({ id: "b", note: "가".repeat(65) }),
      appBookmark({ id: "c", note: "가".repeat(64) }),   // at the limit — untouched, not counted
    ] },
    appBookmark({ id: "d" }),                               // note ""
    appBookmark({ id: "e", note: undefined }),              // no note
    appBookmark({ id: "x", bookId: "nope", note: long }),  // left out — skipped, not shortened
  ];
  const before = JSON.stringify(items);
  const { nodes, skipped, shortened } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.equal(skipped, 1);
  assert.equal(shortened, 2);
  assert.equal(nodes[0].note, long.slice(0, 64));
  assert.equal(nodes[1].children[0].note, "가".repeat(64));
  assert.equal(nodes[1].children[1].note, "가".repeat(64));
  assert.deepEqual(nodes.map((n) => n.id), ["a", "f", "d", "e"]);
  // Everything else on the bookmark rides along; the file's own object is left as it was.
  assert.deepEqual({ ...nodes[0], note: long }, items[0]);
  assert.equal(JSON.stringify(items), before);
});

test("_sanitizeImportItems: a shortened note never ends on half a surrogate pair", () => {
  const h = loadImportCalc();
  const { nodes, shortened } = h._sanitizeImportItems([appBookmark({ note: "가".repeat(63) + "🙏🙏" })], importChapterCountOf);
  assert.equal(shortened, 1);
  assert.equal(nodes[0].note, "가".repeat(63));
});

test("_importShortenedNotice: the dialog's sentence, beside the count of items left out", () => {
  const h = loadImportCalc();
  assert.equal(h._importShortenedNotice(3), "파일에 64자가 넘는 메모가 3개 있어, 가져오는 메모는 앞의 64자만 씁니다.");
});

test("메모 64자: a long note already on the device, or arriving by sync, is left as it is", () => {
  const long = "은혜".repeat(50);   // 100
  // On the device: the sync store saves and reads it whole (app start reads it the same way).
  const here = loadSyncStore();
  here.saveBookmarks([appBookmark({ id: "a", note: long })]);
  assert.equal(here.loadBookmarks()[0].note, long);
  // By sync: another device's payload merged into this one keeps it whole, through the tree the list draws.
  const other = loadSyncStore();
  other.saveBookmarks([appBookmark({ id: "b", note: long + "!" })]);
  const remote = other.buildSyncPayload("other-device");
  assert.ok(here.validateRemote(remote));
  const merged = here.mergeDocs(here.loadLocal(), remote, "this-device");
  here.saveLocal(merged);
  const notes = Object.fromEntries(here.loadBookmarks().map((n) => [n.id, n.note]));
  assert.deepEqual(notes, { a: long, b: long + "!" });
});

// ── 폴더 이름 64자(사용자 결정 2026-12-03, known-issues §95) ──
// 메모와 같은 64자를 새 폴더, 이름 바꾸기, 가져오기에 쓴다(같은 날 50자에서 바꿨다). 가져오는 이름이 64자를 넘으면 메모처럼 앞의
// 64자로 줄여 폴더째 들이고, 줄인 개수를 대화상자가 알린다. 기기에 이미 있는 이름과 동기화로 받은 이름은 그대로 둔다.

test("FOLDER_NAME_MAX: 64 — the same limit as a note, in the unit the browser's maxlength counts", () => {
  const h = loadImportCalc();
  assert.equal(h.FOLDER_NAME_MAX, 64);
  assert.equal(h.FOLDER_NAME_MAX, h.BOOKMARK_NOTE_MAX);
});

test("_clampFolderName: up to 64 units as it is, past it the first 64 — a pair is never cut in half", () => {
  const h = loadImportCalc();
  const ko64 = "가".repeat(64);
  assert.equal(h._clampFolderName(ko64), ko64);
  assert.equal(h._clampFolderName(ko64 + "나"), ko64);
  assert.equal(h._clampFolderName("가".repeat(5000)), ko64);
  // 62 + 🙏 ends on unit 64: kept whole. 63 + 🙏: the 64th unit is the pair's high half — the cut falls at 63.
  assert.equal(h._clampFolderName("가".repeat(62) + "🙏" + "나"), "가".repeat(62) + "🙏");
  assert.equal(h._clampFolderName("가".repeat(63) + "🙏"), "가".repeat(63));
  for (let pre = 0; pre < 4; pre++) {
    const out = h._clampFolderName("a".repeat(pre) + "😀".repeat(40));
    assert.ok(out.length <= 64 && out.length >= 63, `${pre}: ${out.length}`);
    assert.ok(out.isWellFormed(), `${pre}: a lone surrogate`);
  }
});

test("_sanitizeImportItems: a folder name past 64 is shortened, the folder comes in with its children, and the count says how many", () => {
  const h = loadImportCalc();
  const long = "대림시기".repeat(18);   // 72
  const items = [
    { type: "folder", id: "f1", name: long, children: [
      appBookmark({ id: "a" }),
      { type: "folder", id: "f2", name: "가".repeat(65), children: [] },
      { type: "folder", id: "f3", name: "가".repeat(64), children: [] },   // at the limit — untouched, not counted
    ] },
    { type: "folder", id: "f4", name: long, children: "nope" },              // left out — skipped, not shortened
  ];
  const before = JSON.stringify(items);
  const { nodes, skipped, shortened, shortenedFolders } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.equal(skipped, 1);
  assert.equal(shortened, 0);
  assert.equal(shortenedFolders, 2);
  assert.equal(nodes[0].name, long.slice(0, 64));
  assert.deepEqual(nodes[0].children.map((n) => n.id), ["a", "f2", "f3"]);
  assert.equal(nodes[0].children[1].name, "가".repeat(64));
  assert.equal(nodes[0].children[2].name, "가".repeat(64));
  assert.equal(JSON.stringify(items), before);
});

test("_sanitizeImportItems: notes and folder names are counted apart", () => {
  const h = loadImportCalc();
  const items = [{ type: "folder", id: "f", name: "가".repeat(63) + "🙏", children: [appBookmark({ id: "a", note: "가".repeat(65) })] }];
  const { nodes, shortened, shortenedFolders } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.equal(shortened, 1);
  assert.equal(shortenedFolders, 1);
  assert.equal(nodes[0].name, "가".repeat(63));
});

test("_importShortenedFolderNotice: the dialog's sentence for folder names", () => {
  const h = loadImportCalc();
  assert.equal(h._importShortenedFolderNotice(2), "64자가 넘는 폴더 이름 2개는 가져올 때 앞의 64자만 씁니다.");
});

// ── PR #359 리뷰 2회차 — 검사가 타입만 보고, 그 값을 받는 코드가 다룰 수 있는 형식인지 보지 않아 샌 것들(절 범위는
// bookmark.test.js의 isWellFormedSpec) ──

/** `depth` folders, each inside the one before, with a bookmark at the bottom. */
function folderChain(depth) {
  let node = appBookmark({ id: "leaf" });
  for (let d = depth; d >= 1; d--) node = { type: "folder", id: `f${d}`, name: "", children: [node] };
  return node;
}
/** How many levels of folders a kept tree has. */
function folderDepth(nodes) {
  const foldersIn = (list) => list.filter((n) => n.type === "folder");
  let depth = 0;
  for (let level = foldersIn(nodes); level.length; level = level.flatMap((f) => foldersIn(f.children))) depth += 1;
  return depth;
}

test("_sanitizeImportItems: folders 64 deep are kept, the 65th level goes with what it holds (PR #359 review)", () => {
  const h = loadImportCalc();
  assert.equal(h.IMPORT_MAX_FOLDER_DEPTH, 64);
  const at64 = h._sanitizeImportItems([folderChain(64)], importChapterCountOf);
  assert.equal(at64.skipped, 0);
  assert.equal(folderDepth(at64.nodes), 64);
  const at65 = h._sanitizeImportItems([folderChain(65)], importChapterCountOf);
  assert.equal(at65.skipped, 2);   // f65 and the bookmark in it
  assert.equal(folderDepth(at65.nodes), 64);
});

test("_sanitizeImportItems: 20,000 levels neither overflow the check nor reach the list", () => {
  const h = loadImportCalc();
  const { nodes, skipped } = h._sanitizeImportItems([folderChain(20_000)], importChapterCountOf);
  assert.equal(folderDepth(nodes), 64);
  assert.equal(skipped, 20_000 - 64 + 1);
});

test("_sanitizeImportItems: 64 levels of folders survive the sync store's save and read", () => {
  const h = loadImportCalc();
  const { nodes } = h._sanitizeImportItems([folderChain(64)], importChapterCountOf);
  const store = loadSyncStore();
  store.saveBookmarks(nodes);
  assert.deepEqual(JSON.parse(JSON.stringify(store.loadBookmarks())), JSON.parse(JSON.stringify(nodes)));
});

// ── 모르는 필드의 깊이(known-issues §15.6) ──
// 모르는 필드는 그대로 들이지만(다음 버전의 필드가 살아남는다), 깊게 겹친 값은 저장된 뒤 「내보내기」를 깨뜨렸다. 내보내기는
// 들여 써서 저장하므로(`JSON.stringify(payload, null, 2)`) 3천 단이면 1만 8천 자 항목이 1,800만 자 파일이 되고, 2만 단은
// 스택이 넘친다(2026-12-05 Node 실측). 16단을 넘는 값이 있는 항목은 어긋난 항목처럼 빼고 센다(ADR-040 「빼는 단위」).

/** A value `levels` containers deep — objects and arrays in turn — with a number at the bottom. */
function nested(levels) {
  let v = 1;
  for (let i = 0; i < levels; i++) v = i % 2 ? [v] : { v };
  return v;
}

test("_sanitizeImportItems: an unknown field 16 levels deep comes in, 17 levels and the item is left out — a folder with what it holds (known-issues §15.6)", () => {
  const h = loadImportCalc();
  assert.equal(h.IMPORT_MAX_FIELD_DEPTH, 16);
  const items = [
    appBookmark({ id: "b16", extra: nested(16) }),
    appBookmark({ id: "b17", extra: nested(17) }),
    { type: "folder", id: "f17", name: "x", extra: { a: 1, b: nested(16) }, children: [appBookmark({ id: "in-f17" })] },
    { type: "folder", id: "f16", name: "x", extra: nested(16), children: [appBookmark({ id: "kid", extra: nested(20_000) })] },
    appBookmark({ id: "wide", extra: Array.from({ length: 50_000 }, (_, i) => ({ i })) }),   // wide is not deep
  ];
  const { nodes, skipped } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.deepEqual(nodes.map((n) => n.id), ["b16", "f16", "wide"]);
  assert.deepEqual(nodes[1].children, []);
  assert.equal(skipped, 1 + 2 + 1);   // b17, f17 with its bookmark, kid
});

test("_prepareImport: a file with a value 20,000 levels deep — the item is counted as left out, and what comes in exports (known-issues §15.6)", () => {
  const h = loadImportCalc();
  // Written as text: JSON.stringify overflows on this value too. JSON.parse reads it.
  const deep = '{"v":'.repeat(20_000) + "1" + "}".repeat(20_000);
  const bm = (id, extra) => JSON.stringify(appBookmark({ id })).replace(/}$/, `,"extra":${extra}}`);
  const file = `{"_version":1,"bookmarks":[${bm("deep", deep)},${bm("ok", JSON.stringify(nested(16)))}]}`;
  const read = h._readImportFile(file);
  const ready = h._prepareImport(read.items, [{ id: "john", name_ko: "요한복음", short_name_ko: "요한", chapter_count: 21 }], () => [], () => 0);
  assert.equal(ready.skipped, 1);
  assert.deepEqual(ready.nodes.map((n) => n.id), ["ok"]);
  // 내보내기가 쓰는 들여 쓴 JSON(bookmark-menu.js exportBookmarks)이 만들어지고, 작다
  const exported = JSON.stringify({ _version: 1, exportedAt: 0, bookmarks: ready.nodes }, null, 2);
  assert.ok(exported.length < 2_000, `${exported.length} characters`);
});

test("_sanitizeImportItems: a time stamp has to be a finite number — JSON reads 1e400 as Infinity (PR #359 review)", () => {
  const h = loadImportCalc();
  const items = [
    ...JSON.parse('[{"type":"bookmark","id":"e400","bookId":"john","chapter":3,"verseSpec":"16","label":"x","createdAt":1e400}]'),
    appBookmark({ id: "inf", updatedAt: Infinity }), appBookmark({ id: "ninf", createdAt: -Infinity }), appBookmark({ id: "nan", createdAt: NaN }),
    { type: "folder", id: "f", name: "x", createdAt: Infinity, children: [appBookmark({ id: "in-f" })] },
    { type: "folder", id: "g", name: "x", updatedAt: 1_760_000_000_000, children: [] },
    appBookmark({ id: "ok", createdAt: 0, updatedAt: 1_760_000_000_000 }),
  ];
  const { nodes, skipped } = h._sanitizeImportItems(items, importChapterCountOf);
  assert.deepEqual(nodes.map((n) => n.id), ["g", "ok"]);
  assert.equal(skipped, 4 + 2);
});

test("_sanitizeImportItems: an id is letters, digits, _ and - — a folder id goes into the 모아 읽기 link as is (PR #359 review)", () => {
  const h = loadImportCalc();
  const bad = ["a b", "a/b", "a?b", "a#b", "%41", "..", ".", "a.b", "é", "가", "a\nb", "a​b"];
  const good = ["lq8x2k9z3abcdef", "ABC_def-123"];
  const { nodes, skipped } = h._sanitizeImportItems([...bad, ...good].map((id) => appBookmark({ id })), importChapterCountOf);
  assert.deepEqual(nodes.map((n) => n.id), good);
  assert.equal(skipped, bad.length);
});

test("_sanitizeImportItems: an id the current list uses for the other kind is left out (PR #359 review)", () => {
  const h = loadImportCalc();
  const current = { bm: "bookmark", fd: "folder" };
  const items = [
    { type: "folder", id: "bm", name: "x", children: [appBookmark({ id: "kid" })] },   // a bookmark in the list
    appBookmark({ id: "fd" }),                                                        // a folder in the list
    appBookmark({ id: "bm", label: "same kind" }),   // the same kind — 병합 keeps the list's, 덮어쓰기 takes this one
    appBookmark({ id: "new" }),
  ];
  const { nodes, skipped } = h._sanitizeImportItems(items, importChapterCountOf, (id) => current[id] ?? null);
  assert.deepEqual(nodes.map((n) => n.id), ["bm", "new"]);
  assert.equal(nodes[0].label, "same kind");
  assert.equal(skipped, 2 + 1);
});

test("_fitsStorage: the sync store's rule (store-v2.js fitsStorage) — the save's characters at 2 bytes each must leave 64 KiB of Safari's 5 MiB", () => {
  const h = loadImportCalc();
  assert.equal(h.STORAGE_QUOTA_BYTES, 5 * 1024 * 1024);
  assert.equal(h.STORAGE_HEADROOM_BYTES, 64 * 1024);
  const limit = (h.STORAGE_QUOTA_BYTES - h.STORAGE_HEADROOM_BYTES) / 2;   // 2,588,672 characters
  assert.equal(h._fitsStorage(limit), true);
  assert.equal(h._fitsStorage(limit + 1), false);
});

// localStorage as WebKit counts it (LocalStorageManager.cpp `localStorageQuotaInBytes` · SQLiteStorageArea::requestSpace
// · WTFString.h `sizeInBytes`): key and value in bytes — 1 a character for a Latin-1-only string, 2 once anything else is
// in it — against 5 MiB per origin. A write past it throws, as the browser's does.
function makeWebKitLocalStorage() {
  const map = new Map();
  const bytes = (str) => str.length * (/[^\u0000-ÿ]/.test(str) ? 2 : 1);
  let used = 0;
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      const value = String(v);
      const next = used + bytes(value) - (map.has(k) ? bytes(map.get(k)) : -bytes(k));
      if (next > 5 * 1024 * 1024) throw Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" });
      map.set(k, value);
      used = next;
    },
    removeItem(k) { if (map.has(k)) { used -= bytes(k) + bytes(map.get(k)); map.delete(k); } },
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
    get used() { return used; },
  };
}

// The app's two storage layers in one realm — storage.js over the real sync store — on the given localStorage, so a
// save takes the app's own path (storage.js saveBookmarks: store-v2.js, then the legacy key). `syncStore: false` loads
// storage.js alone, as a page whose store-v2.js failed to load.
const STORAGE_SOURCE = stripEsmMarker(fs.readFileSync(path.resolve(__dirname, "../../js/app/storage.js"), "utf8"));
function loadAppStorage(localStorage, { syncStore = true } = {}) {
  const ctx = {
    localStorage, navigator: {},
    JSON, Object, Array, Set, Map, String, Number, Boolean, Math, Date, console, Error, isNaN, parseInt,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  if (syncStore) vm.runInContext(STORE_V2_SOURCE, ctx, { filename: "store-v2.js" });
  vm.runInContext(STORAGE_SOURCE, ctx, { filename: "storage.js" });
  return { appStorage: ctx.appStorage, syncStore: ctx.syncStoreV2 };
}

// The check measures what will be stored. The fixed budget it replaced — the list's JSON at most 600,000 characters —
// got both of these wrong (PR #359 review): the sync store repeats a parent's id under every child, and a list of
// notes is stored at about twice its JSON.
test("_fitsStorage over projectedStorageChars: a backup of notes comes in, a 1,000-character folder id stays out", () => {
  const h = loadImportCalc();
  const bm = (i, over = {}) => appBookmark({ id: `b${i.toString(36)}`, ...over });
  const notes = Array.from({ length: 300 }, (_, i) => bm(i, { note: "메".repeat(2000) }));
  assert.ok(JSON.stringify(notes).length > 600_000);
  const a = loadAppStorage(makeWebKitLocalStorage());
  assert.equal(h._fitsStorage(a.appStorage.projectedStorageChars(notes)), true);
  a.appStorage.saveBookmarks(notes);
  assert.equal(a.syncStore.loadBookmarks().length, 300);

  const longId = "f".repeat(1000);
  const tree = [{ type: "folder", id: longId, name: "x", children: Array.from({ length: 3000 }, (_, i) => bm(i)) }];
  assert.ok(JSON.stringify(tree).length < 600_000);
  const webKit = makeWebKitLocalStorage();
  const b = loadAppStorage(webKit);
  assert.equal(h._fitsStorage(b.appStorage.projectedStorageChars(tree)), false);
  // Saved anyway, this list does not fit: the sync store refuses it, and the legacy key is left alone — until
  // known-issues §15.4 the legacy key took it and the two copies parted.
  assert.equal(b.appStorage.saveBookmarks(tree), "full");
  assert.equal(b.syncStore.loadBookmarks().length, 0);
  assert.equal(webKit.getItem("bible-bookmarks"), null);
});

test("_fitsStorage over projectedStorageChars: the largest overwrite it lets in over a large legacy copy, WebKit stores in full (ADR-015 D7)", () => {
  // The sync store is written before the legacy key, so while it is written the legacy key still holds the old list.
  // A list of long notes keeps its legacy copy large; counting that copy as already replaced let in an overwrite the
  // sync store then refused (PR review, 2026-10-26).
  const h = loadImportCalc();
  const notes = Array.from({ length: 800 }, (_, i) => appBookmark({ id: `n${i.toString(36)}`, note: "메".repeat(1200) }));
  // One Korean name, as in a real list: WebKit then counts the whole value at 2 bytes a character.
  const folders = (n) => Array.from({ length: n }, (_, i) => ({ type: "folder", id: `f${i.toString(36)}`, name: i ? "" : "가", children: [] }));
  const { appStorage, syncStore } = loadAppStorage(makeWebKitLocalStorage());
  assert.equal(appStorage.saveBookmarks(notes), "saved");
  const fits = (n) => h._fitsStorage(appStorage.projectedStorageChars(folders(n)));
  let lo = 0, hi = 40000;
  assert.ok(fits(lo) && !fits(hi));
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid)) lo = mid; else hi = mid;
  }
  assert.equal(appStorage.saveBookmarks(folders(lo)), "saved");
  assert.equal(syncStore.loadBookmarks().length, lo);
});

test("storage full: a save that does not fit is refused as full and both copies keep the list — a delete still saves (known-issues §15.4)", () => {
  const webKit = makeWebKitLocalStorage();
  const { appStorage, syncStore } = loadAppStorage(webKit);
  const list = Array.from({ length: 20 }, (_, i) => appBookmark({ id: `b${i}`, chapter: i + 1, label: `요한 ${i + 1}장` }));
  assert.equal(appStorage.saveBookmarks(list), "saved");
  webKit.setItem("bible-filler", "x".repeat(5 * 1024 * 1024 - webKit.used - "bible-filler".length - 100));   // 100 bytes left
  const legacy = webKit.getItem("bible-bookmarks");
  assert.equal(appStorage.saveBookmarks([...list, appBookmark({ id: "new", label: "요한 21장" })]), "full");
  assert.equal(webKit.getItem("bible-bookmarks"), legacy);
  assert.deepEqual(syncStore.loadBookmarks().map((n) => n.id), list.map((n) => n.id));
  // 「불필요한 북마크를 지운 뒤 다시 시도해 주세요」 — a delete shrinks both copies, so it fits.
  assert.equal(appStorage.saveBookmarks(list.slice(1)), "saved");
  assert.deepEqual(appStorage.loadBookmarks().map((n) => n.id), list.slice(1).map((n) => n.id));
  assert.deepEqual(JSON.parse(webKit.getItem("bible-bookmarks")).map((n) => n.id), list.slice(1).map((n) => n.id));
});

test("_fitsStorage over projectedStorageChars: the largest overwrite it lets in, WebKit stores in full", () => {
  // The smallest items (empty folders — the sync store's per-record fields weigh most against them), one Korean name,
  // over another list whose ids then stay as tombstones (kept for good since 2026-10-31).
  const h = loadImportCalc();
  const folders = (prefix, n) => Array.from({ length: n }, (_, i) => ({ type: "folder", id: `${prefix}${i.toString(36)}`, name: i ? "" : "가", children: [] }));
  const { appStorage, syncStore } = loadAppStorage(makeWebKitLocalStorage());
  appStorage.saveBookmarks(folders("a", 6000));
  assert.equal(syncStore.loadBookmarks().length, 6000);
  const fits = (n) => h._fitsStorage(appStorage.projectedStorageChars(folders("b", n)));
  let lo = 6000, hi = 20000;                           // fits(lo), !fits(hi) — the edge is 16,415 today
  assert.ok(fits(lo) && !fits(hi));
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid)) lo = mid; else hi = mid;
  }
  const largest = folders("b", lo);
  appStorage.saveBookmarks(largest);
  assert.equal(syncStore.loadBookmarks().length, lo);
  assert.equal(appStorage.loadBookmarks().length, lo);
});

/** Every character the storage holds, keys and values — what the import's check counts. */
function storedChars(storage) {
  let chars = 0;
  for (let i = 0; i < storage.length; i++) chars += storage.key(i).length + storage.getItem(storage.key(i)).length;
  return chars;
}

// The check leaves the base list (bible-drive-base-ids) out — counted, it refused overwrites the save takes (PR #460
// review, 사용자 결정 2026-10-31). An import let in only that way gives the list up before it is saved: the save gives it
// up only when storage is full, so the list would otherwise sit in the headroom (사용자 결정 2026-11-01).
test("_makeRoomForImport: over a base list, the largest overwrite the check lets in gives the list up first, is stored in full and leaves the headroom", () => {
  const h = loadImportCalc();
  const folders = (prefix, n) => Array.from({ length: n }, (_, i) => ({ type: "folder", id: `${prefix}${i.toString(36).padStart(30, "0")}`, name: i ? "" : "가", children: [] }));
  const webKit = makeWebKitLocalStorage();
  const { appStorage, syncStore } = loadAppStorage(webKit);
  assert.equal(appStorage.saveBookmarks(folders("a", 6000)), "saved");
  assert.equal(syncStore.saveBaseIds("F1", syncStore.buildSyncPayload("device-a")), "saved");
  const baseChars = "bible-drive-base-ids".length + webKit.getItem("bible-drive-base-ids").length;
  assert.ok(baseChars > 64 * 1024, "more than the 64 KiB the check leaves");
  const fits = (n) => h._fitsStorage(appStorage.projectedStorageChars(folders("b", n)));
  let lo = 0, hi = 20000;
  assert.ok(fits(lo) && !fits(hi));
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid)) lo = mid; else hi = mid;
  }
  const store = folders("b", lo);
  assert.equal(h._fitsStorage(appStorage.projectedStorageChars(store, true)), false, "counting the list would have refused it");
  h._makeRoomForImport(store, appStorage.projectedStorageChars, () => syncStore.clearBaseIds());
  assert.equal(webKit.getItem("bible-drive-base-ids"), null);
  assert.equal(appStorage.saveBookmarks(store), "saved");
  assert.equal(syncStore.loadBookmarks().length, lo);
  assert.equal(JSON.parse(webKit.getItem("bible-bookmarks")).length, lo, "the legacy copy too");
  assert.ok(2 * storedChars(webKit) <= h.STORAGE_QUOTA_BYTES - h.STORAGE_HEADROOM_BYTES, "the headroom is left after the save");
  // The sync the import asks for writes the list again from the file it merges — it is left out, as the import left it
  // out, and the headroom stays free (기준 목록도 64 KiB 여유를 지킨다, 사용자 결정 2026-11-01).
  assert.equal(syncStore.saveBaseIds("F1", syncStore.buildSyncPayload("device-a")), "headroom");
  assert.equal(webKit.getItem("bible-drive-base-ids"), null);
  assert.ok(2 * storedChars(webKit) <= h.STORAGE_QUOTA_BYTES - h.STORAGE_HEADROOM_BYTES, "the headroom is still left");
});

test("_makeRoomForImport: an import that fits with the base list counted keeps the list", () => {
  const h = loadImportCalc();
  const folders = (prefix, n) => Array.from({ length: n }, (_, i) => ({ type: "folder", id: `${prefix}${i.toString(36)}`, name: "", children: [] }));
  const webKit = makeWebKitLocalStorage();
  const { appStorage, syncStore } = loadAppStorage(webKit);
  assert.equal(appStorage.saveBookmarks(folders("a", 100)), "saved");
  assert.equal(syncStore.saveBaseIds("F1", syncStore.buildSyncPayload("device-a")), "saved");
  const list = webKit.getItem("bible-drive-base-ids");
  let calls = 0;
  h._makeRoomForImport(folders("b", 100), appStorage.projectedStorageChars, () => { calls++; return syncStore.clearBaseIds(); });
  assert.equal(calls, 0);
  assert.equal(webKit.getItem("bible-drive-base-ids"), list);
});

// A list well under the edge keeps the base list whatever the measure; at the edge, only a check that counts the list
// keeps it there and gives it up one folder later (PR #460 3회차 리뷰).
test("_makeRoomForImport: the largest import that fits with the base list counted keeps the list and the headroom — one folder more gives it up", () => {
  const h = loadImportCalc();
  const folders = (prefix, n) => Array.from({ length: n }, (_, i) => ({ type: "folder", id: `${prefix}${i.toString(36).padStart(30, "0")}`, name: i ? "" : "가", children: [] }));
  const webKit = makeWebKitLocalStorage();
  const { appStorage, syncStore } = loadAppStorage(webKit);
  assert.equal(appStorage.saveBookmarks(folders("a", 6000)), "saved");
  assert.equal(syncStore.saveBaseIds("F1", syncStore.buildSyncPayload("device-a")), "saved");
  const list = webKit.getItem("bible-drive-base-ids");
  const fitsWithList = (n) => h._fitsStorage(appStorage.projectedStorageChars(folders("b", n), true));
  let lo = 0, hi = 20000;
  assert.ok(fitsWithList(lo) && !fitsWithList(hi));
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fitsWithList(mid)) lo = mid; else hi = mid;
  }
  let calls = 0;
  const count = () => { calls++; };
  h._makeRoomForImport(folders("b", lo + 1), appStorage.projectedStorageChars, count);
  assert.equal(calls, 1, "one folder more fits only without the list");
  h._makeRoomForImport(folders("b", lo), appStorage.projectedStorageChars, () => { calls++; return syncStore.clearBaseIds(); });
  assert.equal(calls, 1, "the list is kept at the edge");
  assert.equal(appStorage.saveBookmarks(folders("b", lo)), "saved");
  assert.equal(webKit.getItem("bible-drive-base-ids"), list);
  assert.equal(syncStore.loadBookmarks().length, lo);
  assert.ok(2 * storedChars(webKit) <= h.STORAGE_QUOTA_BYTES - h.STORAGE_HEADROOM_BYTES, "the headroom is left with the list kept");
});

// A save at full storage over a large legacy copy (notes): the sync store is written while the legacy key still holds
// the old list, so it is the sync store's write that gives up the base list (store-v2.js saveLocal), and the legacy
// key is written after it (PR #460 재리뷰).
test("saveBookmarks at full storage over a large legacy copy: the sync store gives up the base list and both copies are stored", () => {
  const h = loadImportCalc();
  const folders = (prefix, n) => Array.from({ length: n }, (_, i) => ({ type: "folder", id: `${prefix}${i.toString(36).padStart(30, "0")}`, name: i ? "" : "가", children: [] }));
  const notes = Array.from({ length: 800 }, (_, i) => ({ type: "bookmark", id: `n${i.toString(36).padStart(18, "0")}`, bookId: "john", chapter: 3, verseSpec: "16", label: "요한 3:16", note: "메".repeat(1200), createdAt: 1, updatedAt: 1 }));
  const webKit = makeWebKitLocalStorage();
  const { appStorage, syncStore } = loadAppStorage(webKit);
  assert.equal(appStorage.saveBookmarks(notes), "saved");
  const remote = syncStore.buildSyncPayload("device-a");
  for (let i = 0; i < 6000; i++) remote.bookmarks.items[`r${i.toString(36).padStart(29, "0")}`] = { type: "folder", _u: 1 };
  assert.equal(syncStore.saveBaseIds("F1", remote), "saved");
  // A list near the edge: the largest the import's check lets in with the base list left out.
  const fits = (n) => h._fitsStorage(appStorage.projectedStorageChars(folders("b", n)));
  let lo = 0, hi = 40000;
  assert.ok(fits(lo) && !fits(hi));
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid)) lo = mid; else hi = mid;
  }
  assert.equal(appStorage.saveBookmarks(folders("b", lo)), "saved");
  assert.equal(syncStore.loadBookmarks().length, lo);
  assert.equal(JSON.parse(webKit.getItem("bible-bookmarks")).length, lo, "the legacy copy too");
  assert.equal(webKit.getItem("bible-drive-base-ids"), null);
});

// What a press of 병합 or 덮어쓰기 says when it does not fit (사용자 결정 2026-11-02). Neither way is always the larger, so a
// refused press measures the other way to say which button is left; the words are a stand-in for now.
test("_importRefusal: the pressed way that fits is saved, and the other way is not measured", () => {
  const h = loadImportCalc();
  for (const pressed of ["merge", "overwrite"]) {
    for (const otherFits of [true, false]) {
      const asked = [];
      const fits = (way) => { asked.push(way); return way === pressed || otherFits; };
      assert.equal(h._importRefusal(pressed, fits), null, `${pressed}, the other ${otherFits ? "fits" : "does not"}`);
      assert.deepEqual(asked, [pressed]);
    }
  }
});

test("_importRefusal: a refused press names the way that fits, or only 「취소」 when neither does", () => {
  const h = loadImportCalc();
  const cases = [
    // pressed, 병합 fits, 덮어쓰기 fits, what the dialog says
    ["merge", false, true, h.IMPORT_MERGE_REFUSAL],
    ["merge", false, false, h.IMPORT_NO_ROOM_REFUSAL],
    ["overwrite", true, false, h.IMPORT_OVERWRITE_REFUSAL],
    ["overwrite", false, false, h.IMPORT_NO_ROOM_REFUSAL],
  ];
  for (const [pressed, mergeFits, overwriteFits, said] of cases) {
    const asked = [];
    const fits = (way) => { asked.push(way); return way === "merge" ? mergeFits : overwriteFits; };
    assert.equal(h._importRefusal(pressed, fits), said, `${pressed}, 병합 ${mergeFits}, 덮어쓰기 ${overwriteFits}`);
    assert.deepEqual(asked, [pressed, pressed === "merge" ? "overwrite" : "merge"], "the pressed way first");
  }
  // Three refusals. The two for one way share a form: they name the pressed button (더하기 is merge, 모두 바꾸기 is
  // overwrite) and ask for the one left; when neither fits, only 취소 (ADR-040 「대화상자의 단추와 글」, 2026-12-11).
  assert.equal(new Set([h.IMPORT_NO_ROOM_REFUSAL, h.IMPORT_MERGE_REFUSAL, h.IMPORT_OVERWRITE_REFUSAL]).size, 3);
  assert.match(h.IMPORT_MERGE_REFUSAL, /‘더하기’로는 .*‘모두 바꾸기’나 ‘취소’를 눌러 주세요\.$/);
  assert.match(h.IMPORT_OVERWRITE_REFUSAL, /‘모두 바꾸기’로는 .*‘더하기’나 ‘취소’를 눌러 주세요\.$/);
  assert.equal(h.IMPORT_MERGE_REFUSAL.replace("‘더하기’로는", "‘모두 바꾸기’로는").replace("‘모두 바꾸기’나", "‘더하기’나"),
    h.IMPORT_OVERWRITE_REFUSAL, "the same form for both ways");
  assert.doesNotMatch(h.IMPORT_NO_ROOM_REFUSAL, /‘더하기’|‘모두 바꾸기’/);
  for (const said of [h.IMPORT_NO_ROOM_REFUSAL, h.IMPORT_MERGE_REFUSAL, h.IMPORT_OVERWRITE_REFUSAL]) {
    assert.match(said, /‘취소’/);
    assert.doesNotMatch(said, /병합|덮어쓰/, "the old button names are gone");
  }
});

// The case the review found (PR #460 4회차 리뷰): a file holding this device's ids with longer notes passes the budget on
// 덮어쓰기, while 병합 keeps this device's copies of those ids and fits. The import's check used to measure 덮어쓰기 alone.
test("_importRefusal over the real stores: a file with this device's ids and longer notes — 덮어쓰기 is refused naming 병합, and 병합 is saved", () => {
  const h = loadImportCalc();
  const bm = (i, over = {}) => appBookmark({ id: `b${i.toString(36)}`, ...over });
  const existing = Array.from({ length: 300 }, (_, i) => bm(i));
  const items = [
    ...Array.from({ length: 300 }, (_, i) => bm(i, { note: "메".repeat(2000) })),
    ...Array.from({ length: 5 }, (_, i) => bm(1000 + i)),
  ];
  const webKit = makeWebKitLocalStorage();
  const { appStorage } = loadAppStorage(webKit);
  assert.equal(appStorage.saveBookmarks(existing), "saved");
  // What else is stored grows (a sync, the app's other keys — a filler stands in) until 덮어쓰기 passes the budget by
  // 100 characters.
  const budget = (h.STORAGE_QUOTA_BYTES - h.STORAGE_HEADROOM_BYTES) / 2;
  webKit.setItem("filler", "");
  webKit.setItem("filler", "x".repeat(budget + 100 - appStorage.projectedStorageChars(items)));
  // The dialog's own measure (_importWays over the real stores), not one made up here: a 병합 measured on the file's list,
  // or a check of 덮어쓰기 alone, fails this.
  const { listOf, fits } = h._importWays(items, appStorage.loadBookmarks, appStorage.projectedStorageChars);
  const merged = listOf("merge");
  assert.equal(appStorage.projectedStorageChars(items), budget + 100);
  assert.equal(fits("overwrite"), false);
  assert.equal(fits("merge"), true);
  assert.equal(h._importRefusal("overwrite", fits), h.IMPORT_OVERWRITE_REFUSAL);
  assert.equal(h._importRefusal("merge", fits), null);
  assert.equal(h._importOpens(fits), true, "the file read opens the dialog");
  assert.equal(appStorage.saveBookmarks(merged), "saved");
  const saved = appStorage.loadBookmarks();
  assert.equal(saved.length, 305);
  assert.ok(saved.slice(0, 300).every((n) => n.note === ""), "병합 keeps this device's copies of the same ids");
  assert.ok(2 * storedChars(webKit) <= h.STORAGE_QUOTA_BYTES - h.STORAGE_HEADROOM_BYTES, "the headroom is left");
});

// A page whose store-v2.js alone failed to load: the import stops before measuring (IMPORT_NO_SYNC_STORE, PR #460
// 5회차 리뷰, 사용자 결정 2026-11-02) — saved to the legacy key alone, it was gone at the next start. Asking the missing
// store threw, and the import stopped without a word (4회차 리뷰); the size check still must not throw.
test("_fitsStorage without the sync store: it does not throw", () => {
  const h = loadImportCalc({ syncStore: false });
  assert.equal(h._fitsStorage(0), true);
  assert.equal(h._fitsStorage(10 * 1024 * 1024), true, "past the budget too");
  let gaveUp = 0;
  h._makeRoomForImport([], () => 10 * 1024 * 1024, () => { gaveUp++; });
  assert.equal(gaveUp, 0, "no base list to give up");
  assert.match(h.IMPORT_NO_SYNC_STORE, /가져올 수 없습니다/);
});

// The current list is read when 병합 is first measured, not when the ways are made: the dialog makes them on each press,
// so a bookmark a sync added while it was open is kept — a list read at opening would leave it out, and the save would
// delete it on every device (PR #460 5회차 리뷰). A list that cannot be read cannot be merged (4회차 리뷰).
test("_importWays: 병합 reads the current list when first measured, once, and a list that cannot be read does not fit", () => {
  const h = loadImportCalc();
  const bmA = appBookmark({ id: "bm-a" });
  const bmB = appBookmark({ id: "bm-b" });
  const bmC = appBookmark({ id: "bm-c" });
  let current = [bmA];
  let reads = 0;
  const ways = h._importWays([bmC], () => { reads++; return current; }, () => 0);
  current = [bmA, bmB];   // a sync adds bm-b after the ways are made
  assert.equal(reads, 0, "nothing read until measured");
  assert.deepEqual(ways.listOf("merge").map((n) => n.id), ["bm-a", "bm-b", "bm-c"]);
  assert.equal(ways.fits("merge"), true);
  assert.equal(reads, 1, "read once");
  const items = [bmC];
  assert.equal(h._importWays(items, () => { throw new Error("broken"); }, () => 0).listOf("overwrite"), items);
  const broken = h._importWays(items, () => { throw new Error("broken"); }, () => 0);
  assert.equal(broken.listOf("merge"), null);
  assert.equal(broken.fits("merge"), false);
  assert.equal(broken.fits("overwrite"), true, "덮어쓰기 still mends it");
  const budget = (h.STORAGE_QUOTA_BYTES - h.STORAGE_HEADROOM_BYTES) / 2;
  const sized = h._importWays(items, () => [bmA], (list) => (list === items ? budget + 1 : budget));
  assert.equal(sized.fits("overwrite"), false, "measured with the given measure");
  assert.equal(sized.fits("merge"), true);
});

test("_importOpens: a file read opens the dialog when either way fits", () => {
  const h = loadImportCalc();
  for (const [mergeFits, overwriteFits, opens] of [[true, true, true], [true, false, true], [false, true, true], [false, false, false]]) {
    const fits = (way) => (way === "merge" ? mergeFits : overwriteFits);
    assert.equal(h._importOpens(fits), opens, `병합 ${mergeFits}, 덮어쓰기 ${overwriteFits}`);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 파일 하나가 대화상자까지, 단추 하나가 저장까지(_readImportFile · _prepareImport · _pressImport). 대화상자 코드에 있던
// 흐름을 떼어 낸 것이라(2026-12-05) 화면 없이 가져오기 파일의 형식별로 끝까지 본다
// ─────────────────────────────────────────────────────────────────────────────

const FILE_BOOKS = [
  { id: "gen", name_ko: "창세기", short_name_ko: "창세", chapter_count: 50 },
  { id: "isa", name_ko: "이사야", short_name_ko: "이사", chapter_count: 66 },
  { id: "john", name_ko: "요한복음", short_name_ko: "요한", chapter_count: 21 },
];
/** The file the app's 내보내기 writes for a list (bookmark-menu.js exportBookmarks). */
const exportFile = (list) => JSON.stringify({ _version: 1, exportedAt: 1_760_000_000_000, bookmarks: list }, null, 2);
/** Host-realm copy, so the vm's objects compare as plain data. */
const plain = (x) => JSON.parse(JSON.stringify(x));
/** Read a file and make it ready, as the dialog code does once the book list is in (bookmark-modals.js). */
function readAndPrepare(h, text, current = [], measure = () => 0) {
  const read = h._readImportFile(text);
  if ("stop" in read) return read;
  return h._prepareImport(read.items, FILE_BOOKS, () => current, measure);
}

test("_readImportFile: a JSON file with a bookmarks array gives its items — anything else stops with the snackbar's line", () => {
  const h = loadImportCalc();
  for (const text of ["{", "", "북마크", null, undefined]) {
    assert.deepEqual(plain(h._readImportFile(text)), { stop: h.IMPORT_NOT_JSON }, String(text));
  }
  for (const text of ["null", "3", '"x"', "[]", "{}", '{"bookmarks":{}}', '{"items":[]}']) {
    assert.deepEqual(plain(h._readImportFile(text)), { stop: h.IMPORT_NOT_BOOKMARKS }, text);
  }
  assert.deepEqual(plain(h._readImportFile(exportFile([appBookmark()]))), { items: [appBookmark()] });
  // The items are not checked here — the item check does that
  assert.deepEqual(plain(h._readImportFile('{"bookmarks":[null,{}]}')), { items: [null, {}] });
});

test("_prepareImport: an empty list opens the dialog with nothing to bring in — only an all-bad file stops", () => {
  const h = loadImportCalc();
  assert.deepEqual(plain(readAndPrepare(h, exportFile([]))), { nodes: [], skipped: 0, shortened: 0, shortenedFolders: 0 });
  const bad = readAndPrepare(h, exportFile([null, appBookmark({ chapter: 99 })]));
  assert.equal(bad.stop, "가져올 수 있는 항목이 없습니다. 파일에는 올바르지 않은 항목 2개만 들어 있습니다.");
});

test("_prepareImport: an old version's list — the pre-#205 ranges move to today's form, an old default name with them", () => {
  const h = loadImportCalc();
  // 2026-04-25부터 06-06(#205)까지의 앱이 쓴 목록: 줄 글자가 붙은 절 범위, 그 범위로 지은 기본 이름. 메모와 날짜가 없는
  // 항목, 펼침 상태가 없는 폴더도 앱이 써 온 형식이다(ADR-010)
  const old = [
    { type: "folder", id: "f1", name: "옛 북마크", children: [
      { type: "bookmark", id: "a", bookId: "isa", chapter: 10, verseSpec: "16aa", label: "이사 10:16aa" },
      { type: "bookmark", id: "b", bookId: "gen", chapter: 27, verseSpec: "20a,20c", label: "야곱의 속임수", note: "" },
    ] },
    { type: "bookmark", id: "c", bookId: "john", chapter: 3, verseSpec: "16", label: "요한 3:16", createdAt: 1 },
  ];
  const ready = readAndPrepare(h, exportFile(old));
  assert.equal(ready.skipped, 0);
  const [folder, c] = plain(ready.nodes);
  assert.deepEqual(folder.children.map((n) => [n.verseSpec, n.label]), [["16", "이사 10:16"], ["20", "야곱의 속임수"]]);
  assert.deepEqual(c, old[1]);
});

test("_prepareImport: a list with deep folders keeps 64 levels and counts the rest as left out", () => {
  const h = loadImportCalc();
  const ready = readAndPrepare(h, exportFile([folderChain(70), appBookmark({ id: "top" })]));
  assert.equal(folderDepth(ready.nodes), 64);
  assert.equal(ready.skipped, 6 + 1);   // f65-f70 and the bookmark at the bottom
  assert.deepEqual(ready.nodes.map((n) => n.id), ["f1", "top"]);
});

test("_prepareImport: unknown fields come in as they are — a newer app's extras survive", () => {
  const h = loadImportCalc();
  const items = [
    appBookmark({ id: "a", color: "red", highlight: { from: 1, to: [2, { part: "b" }] } }),
    { type: "folder", id: "f", name: "x", icon: "star", children: [] },
  ];
  const ready = readAndPrepare(h, exportFile(items));
  assert.equal(ready.skipped, 0);
  assert.deepEqual(plain(ready.nodes), items);
});

test("_prepareImport · _pressImport: a bookmark on both sides — 병합 keeps this device's copy, 덮어쓰기 takes the file's", () => {
  const h = loadImportCalc();
  const current = [appBookmark({ id: "same", note: "이 기기" }), { type: "folder", id: "kind", name: "폴더", children: [] }];
  const file = [
    appBookmark({ id: "same", note: "파일" }),
    appBookmark({ id: "kind" }),   // a folder in the list — the other kind is left out (ADR-040)
    appBookmark({ id: "new" }),
  ];
  const ready = readAndPrepare(h, exportFile(file), current);
  assert.equal(ready.skipped, 1);
  assert.deepEqual(ready.nodes.map((n) => n.id), ["same", "new"]);
  let gaveUp = 0;
  const press = (way) => h._pressImport(way, ready.nodes, () => current, () => 0, () => { gaveUp++; });
  const merged = plain(press("merge").store);
  assert.deepEqual(merged.map((n) => [n.id, n.note ?? null]), [["same", "이 기기"], ["kind", null], ["new", ""]]);
  const overwritten = plain(press("overwrite").store);
  assert.deepEqual(overwritten.map((n) => [n.id, n.note]), [["same", "파일"], ["new", ""]]);
  assert.equal(gaveUp, 0, "both fit with the base list counted");
  assert.deepEqual(current.map((n) => n.id), ["same", "kind"], "the current list passed in is left as it was");
});

test("_prepareImport · _pressImport: over the budget — the file read stops when neither way fits, a press says which button is left", () => {
  const h = loadImportCalc();
  const budget = (h.STORAGE_QUOTA_BYTES - h.STORAGE_HEADROOM_BYTES) / 2;
  const current = [appBookmark({ id: "mine" })];
  const file = exportFile([appBookmark({ id: "theirs" })]);
  // Neither way fits: the file read stops before the dialog
  assert.deepEqual(plain(readAndPrepare(h, file, current, () => budget + 1)), { stop: h.IMPORT_TOO_LARGE });
  // 병합 is the longer list here: only 덮어쓰기 fits, so the dialog opens and a press of 병합 names 덮어쓰기
  const byLength = (list) => (list.length > 1 ? budget + 1 : budget);
  const ready = readAndPrepare(h, file, current, byLength);
  assert.deepEqual(ready.nodes.map((n) => n.id), ["theirs"]);
  const press = (way, measure) => plain(h._pressImport(way, ready.nodes, () => current, measure, () => {}));
  assert.deepEqual(press("merge", byLength), { refusal: h.IMPORT_MERGE_REFUSAL });
  assert.deepEqual(press("overwrite", byLength).store.map((n) => n.id), ["theirs"]);
  assert.deepEqual(press("merge", () => budget + 1), { refusal: h.IMPORT_NO_ROOM_REFUSAL });
  // Fits only with the base list left out: the press gives the list up before the save (_makeRoomForImport)
  let gaveUp = 0;
  const withoutList = (list, withGivenUp) => (withGivenUp ? budget + 1 : budget);
  const pressed = h._pressImport("overwrite", ready.nodes, () => current, withoutList, () => { gaveUp++; });
  assert.deepEqual(plain(pressed).store.map((n) => n.id), ["theirs"]);
  assert.equal(gaveUp, 1);
});

test("_prepareImport: a current list that cannot be read — nothing to compare kinds with, 병합 does not fit, 덮어쓰기 mends it", () => {
  const h = loadImportCalc();
  const broken = () => { throw new TypeError("unreadable"); };
  const read = h._readImportFile(exportFile([appBookmark({ id: "a" })]));
  const ready = h._prepareImport(read.items, FILE_BOOKS, broken, () => 0);
  assert.deepEqual(ready.nodes.map((n) => n.id), ["a"]);
  assert.deepEqual(plain(h._pressImport("merge", ready.nodes, broken, () => 0, () => {})), { refusal: h.IMPORT_MERGE_REFUSAL });
  assert.deepEqual(plain(h._pressImport("overwrite", ready.nodes, broken, () => 0, () => {})).store.map((n) => n.id), ["a"]);
});
