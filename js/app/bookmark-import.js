"use strict";

// Bookmark import without the screen — moved out of bookmark-modals.js (2026-12-05, roadmap 「다음」: the dialog file
// changed 13 times since 2026-10-20, 10 of them fixes, and its import logic could be checked only through the dialog).
// What a file read, the item check, the size check and a press of 병합 or 덮어쓰기 work out is here, as pure functions
// with the current list and the measure passed in; bookmark-modals.js keeps the file picker, the FileReader, the
// book-list fetch, the dialog and the save. The note and folder-name limits live here too: the import shortens to them
// and the dialogs' fields read them. No DOM, and nothing runs at load: window.syncStoreV2 is read when the size is
// checked. Loaded by import only (bookmark-modals.js, bookmark.js), no <script> tag. Deps: verse-spec, bookmark-core.

/** @typedef {import("../types.js").BookmarkTreeBookmark} BookmarkTreeBookmark */
/** @typedef {import("../types.js").BookmarkTreeFolder} BookmarkTreeFolder */
/** @typedef {import("../types.js").BookmarkTreeNode} BookmarkTreeNode */

import { isWellFormedSpec } from "./verse-spec.js";
import { _walkBookmarks, migrateLegacyBookmark } from "./bookmark-core.js";

// ── BEGIN IMPORT_CALC ──
// Exercised by tests/unit/bookmark-import.test.js, with the VERSE_SPEC block (isWellFormedSpec) and bookmark-core.js's
// BOOKMARK_QUERY · BOOKMARK_LABEL · BOOKMARK_LEGACY blocks (_walkBookmarks, migrateLegacyBookmark) standing in for the
// imports. Pure helpers for the import pipeline: reading the file (_readImportFile), the item check
// (_sanitizeImportItems), the merge (id-deduped union with existing taking precedence), recursive count, what a file
// read opens (_prepareImport) and what a press of 병합 or 덮어쓰기 saves or says (_pressImport). The size check asks the
// sync store (window.syncStoreV2.fitsStorage), which the test loads beside this block.
// _validateImportData is structural only — the envelope, not the items (the test pins `{ bookmarks: [{}] }` → true),
// so the predicate promises `unknown[]`; _sanitizeImportItems is where the items are taken as nodes.
// 북마크 메모는 64자까지다(사용자 결정 2026-12-02, known-issues §40). The unit is the one the browser's `maxlength` counts
// — UTF-16 code units, JS `.length` — so an emoji outside the BMP counts 2. The 메모 field takes no more than this
// (bookmark-modals.js _showSaveModal), and an import shortens a longer note to it (_sanitizeImportItems). A note already
// on the device or arriving by sync is left as it is (사용자 결정 2026-12-02).
const BOOKMARK_NOTE_MAX = 64;

// 폴더 이름은 메모와 같이 64자까지다(사용자 결정 2026-12-03, known-issues §95. 같은 날 새 폴더 칸의 50자에서 올렸다 —
// 메모와 폴더 이름에 한도 하나). Its own constant all the same, counted as the note is. Every field
// that names a folder takes no more than this — 새 폴더 (the dialog and the drawer's field) and 폴더 수정
// (openRenameFolderModal) — and an import shortens a longer name to it (_sanitizeImportItems). A name already on the
// device or arriving by sync is left as it is, as notes are.
const FOLDER_NAME_MAX = 64;

/**
 * Text cut to `max` code units, never splitting a surrogate pair: when the last unit kept would be the high half of a
 * pair, the cut falls one unit earlier.
 * @param {string} text @param {number} max @returns {string}
 */
function _clampText(text, max) {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** A note cut to BOOKMARK_NOTE_MAX (_clampText). @param {string} note @returns {string} */
function _clampNote(note) { return _clampText(note, BOOKMARK_NOTE_MAX); }

/** A folder name cut to FOLDER_NAME_MAX (_clampText). @param {string} name @returns {string} */
function _clampFolderName(name) { return _clampText(name, FOLDER_NAME_MAX); }

// What the import dialog says when notes were shortened, beside the count of items left out (ADR-040). It shows before
// 병합 or 덮어쓰기 is picked, and 병합 keeps this device's copy of an id it already has — nothing of that note is taken
// in, so the sentence counts the file's notes and says what happens to the ones that come in (PR #765 review).
/** @param {number} count @returns {string} */
function _importShortenedNotice(count) {
  return `파일에 ${BOOKMARK_NOTE_MAX}자가 넘는 메모가 ${count}개 있어, 가져오는 메모는 앞의 ${BOOKMARK_NOTE_MAX}자만 씁니다.`;
}

// The same for folder names, on its own line after the notes' (known-issues §95). 병합 keeps the name of a folder the
// list already has, so this too counts the file's names and says what happens to the ones that come in.
/** @param {number} count @returns {string} */
function _importShortenedFolderNotice(count) {
  return `${FOLDER_NAME_MAX}자가 넘는 폴더 이름 ${count}개는 가져올 때 앞의 ${FOLDER_NAME_MAX}자만 씁니다.`;
}

/** @param {unknown} data @returns {data is { bookmarks: unknown[] }} */
function _validateImportData(data) {
  if (!data || typeof data !== "object") return false;
  if (!Array.isArray(/** @type {{ bookmarks?: unknown }} */ (data).bookmarks)) return false;
  return true;
}

// 병합 adds, by id, what the file has and the list lacks; an item the list has stays as it is. A folder the list
// already has is entered, not skipped: the file's new items join it there, and it keeps its own name and place
// (ADR-011 Phase 2a, known-issues §15.1 — skipping it left the backup's new bookmarks in that folder behind). Filled
// where it stands, such a folder adds the list's depth to the file's, so a new folder that would sit deeper than
// IMPORT_MAX_FOLDER_DEPTH is left out with what it holds, as the import check does (PR #438 review).
/** @param {BookmarkTreeNode[]} existing @param {BookmarkTreeNode[]} incoming @returns {BookmarkTreeNode[]} */
function _mergeBookmarkStores(existing, incoming) {
  /** @type {Set<string>} */
  const ids = new Set();
  /** @type {Map<string, { folder: BookmarkTreeFolder, depth: number }>} */
  const folders = new Map();
  // Every folder is copied, so new items can join one without touching the tree the caller passed in. A top-level
  // folder is at depth 1, as in _sanitizeImportItems.
  /** @param {BookmarkTreeNode[]} items @param {number} depth @returns {BookmarkTreeNode[]} */
  function copyExisting(items, depth) {
    return items.map((item) => {
      ids.add(item.id);
      if (item.type !== "folder") return item;
      const folder = { ...item, children: copyExisting(Array.isArray(item.children) ? item.children : [], depth + 1) };
      folders.set(item.id, { folder, depth });
      return folder;
    });
  }
  const result = copyExisting(existing, 1);

  /** @param {BookmarkTreeNode[]} items @param {BookmarkTreeNode[]} into @param {number} depth  of a folder put into `into` */
  function addNew(items, into, depth) {
    for (const item of items) {
      if (item.type === "folder") {
        const same = folders.get(item.id);
        if (same) { addNew(item.children || [], same.folder.children, same.depth + 1); continue; }
        if (ids.has(item.id)) continue;   // a bookmark has this id — the import check leaves these out first (ADR-040)
        if (depth > IMPORT_MAX_FOLDER_DEPTH) { fillListFolders(item.children || []); continue; }
        const folder = { ...item, children: [] };
        ids.add(item.id);
        folders.set(item.id, { folder, depth });
        into.push(folder);
        addNew(item.children || [], folder.children, depth + 1);
      } else if (!ids.has(item.id)) {
        ids.add(item.id);
        into.push(item);
      }
    }
  }
  // What a folder left out for depth holds is left out too, except the folders the list has: those are filled where
  // they stand, as anywhere else in the file (2nd review of PR #438).
  /** @param {BookmarkTreeNode[]} items */
  function fillListFolders(items) {
    for (const item of items) {
      if (item.type !== "folder") continue;
      const same = folders.get(item.id);
      if (same) addNew(item.children || [], same.folder.children, same.depth + 1);
      else if (!ids.has(item.id)) fillListFolders(item.children || []);   // skipped with its contents, as in addNew
    }
  }
  addNew(incoming, result, 1);
  return result;
}

/** @param {BookmarkTreeNode[]} items @returns {number} */
function _countBookmarks(items) {
  let count = 0;
  for (const item of items) {
    if (item.type === "bookmark") {
      count += 1;
    } else if (item.type === "folder" && Array.isArray(item.children)) {
      count += _countBookmarks(item.children);
    }
  }
  return count;
}

// ── Import item check ──
// 가져오기는 어긋난 항목만 빼고 들인다 — 뺀 개수는 확인 대화상자가 병합 · 덮어쓰기 전에 알린다(사용자 결정
// 2026-10-18 — 파일 전체 거절과 견준 뒤. 북마크는 서로를 가리키지 않는 기록이라 일부만 들어와도 목록이 어긋나지
// 않고, 깨진 항목 하나 때문에 백업 전체를 못 쓰는 쪽이 더 큰 손실이다). 「올바르다」는 앱이 북마크를 처음
// 저장한 날(2026-04-25)부터 써 온 모양 그대로다(ADR-010) — 이 앱이 내보낸 파일은 모두 통과한다.

/** @param {unknown} x @returns {x is Record<string, unknown>} */
function _isRecord(x) {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

// How many nodes an item stands for: itself plus whatever it holds, read as loosely as possible — a skipped folder's
// count includes everything inside it. A loop, not recursion: a skipped subtree can be thousands of levels deep.
/** @param {unknown} x @returns {number} */
function _nodeCount(x) {
  let count = 0;
  /** @type {unknown[]} */
  const stack = [x];
  while (stack.length) {
    const cur = stack.pop();
    count += 1;
    const kids = _isRecord(cur) ? cur.children : undefined;
    if (Array.isArray(kids)) for (const k of kids) stack.push(k);
  }
  return count;
}

/** @param {unknown} v @param {string} type  optional fields are checked only when present */
function _optionalOf(v, type) {
  return v === undefined || typeof v === type;
}

// A time stamp, checked only when present: a finite number. JSON reads 1e400 as Infinity, which saving stored as
// null — and the app's own export then failed this check, losing the item on restore (PR #359 review).
/** @param {unknown} v */
function _optionalTime(v) {
  return v === undefined || (typeof v === "number" && Number.isFinite(v));
}

// Unknown fields come in (a newer app's extras survive), but no deeper than this. A value nested 20,000 levels deep was
// stored and then broke 내보내기: JSON.stringify overflowed the stack — the export's and the size measure's alike — and
// at 3,000 levels the indented export (bookmark-menu.js exportBookmarks) made an 18,000-character item an
// 18-million-character file (known-issues §15.6, measured in Node 2026-12-05). An item holding a deeper value is left
// out like any ill-formed one (ADR-040 「빼는 단위」) rather than brought in without it: the app does not guess at a
// shape it never wrote. The app's own fields hold no objects; 16 levels leave a newer app's field room, far below the
// thousands where the recursion breaks. This bounds depth only: the export indents every element by its folder depth
// plus its value depth, so a wide value still grows — 5.5 times at the top, about 130 times inside 63 folders
// (known-issues §109).
const IMPORT_MAX_FIELD_DEPTH = 16;

/**
 * Whether no field of an item holds a value nested deeper than IMPORT_MAX_FIELD_DEPTH — `children` aside, which is
 * structure and checked item by item. A value's own container is level 1. A loop, not recursion: the value can be
 * thousands of levels deep, and the walk stops at the first container past the limit.
 * @param {Record<string, unknown>} x
 * @returns {boolean}
 */
function _fieldsWithinDepth(x) {
  /** @type {Array<[unknown, number]>} */
  const stack = [];
  for (const [key, v] of Object.entries(x)) if (key !== "children") stack.push([v, 1]);
  while (stack.length) {
    const [v, depth] = /** @type {[unknown, number]} */ (stack.pop());
    if (v === null || typeof v !== "object") continue;
    if (depth > IMPORT_MAX_FIELD_DEPTH) return false;
    for (const inner of Object.values(v)) stack.push([inner, depth + 1]);
  }
  return true;
}

// An id the app can key, link and sync by. The app's own ids (`generateId` — base-36 time + random) are lower-case
// letters and digits. The sync store keys records by id in plain objects (store-v2.js `_flattenTree` ·
// `bookmarkTreeFromFlat`), so an id naming an Object.prototype member broke it — `toString` · `constructor` made the
// next read call `.sort()` on the inherited function and the whole list failed to load, `__proto__` vanished. A folder
// id also goes into the 모아 읽기 URL unencoded (`/read/<id>` — bookmark-tree.js), so `?` · `#` · `/` · `%` ·
// whitespace · `..` broke that route (PR #359 review).
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
/** @param {unknown} id @returns {id is string} */
function _isUsableId(id) {
  return typeof id === "string" && ID_PATTERN.test(id) && !Object.hasOwn(Object.prototype, id);
}

/**
 * A bookmark the app can draw and open: a known book, a chapter inside it, a readable verse spec and a label
 * (the tree link reads `/<book>/<chapter>/<spec>` — a missing spec made it `/gen/1/undefined`). It has no
 * `children`: that field is structure, not an unknown extra — the sync store walks any node's children while
 * flattening, so `[null]` threw inside `saveBookmarks` (which swallowed it then — 「덮어썼습니다」 over an unchanged
 * list) and a child reusing an existing id overwrote that item on 병합 (PR #359 review). In the app's own data a
 * bookmark never has children, so it never carries the field (`bookmarkTreeFromFlat` adds `children` to folders
 * and to any node that has children).
 * @param {unknown} x
 * @param {(bookId: string) => number | null} chapterCountOf  chapters in that book, null for an unknown book
 * @returns {x is BookmarkTreeBookmark}
 */
function _isWellFormedBookmark(x, chapterCountOf) {
  if (!_isRecord(x) || x.type !== "bookmark" || x.children !== undefined) return false;
  const { id, bookId, chapter, verseSpec, label } = x;
  const count = typeof bookId === "string" ? chapterCountOf(bookId) : null;
  return typeof id === "string" && count != null
    && typeof chapter === "number" && Number.isInteger(chapter) && chapter >= 1 && chapter <= count
    && typeof verseSpec === "string" && isWellFormedSpec(verseSpec)
    && typeof label === "string"
    && _optionalOf(x.note, "string") && _optionalTime(x.createdAt) && _optionalTime(x.updatedAt)
    && _fieldsWithinDepth(x);
}

/**
 * @param {unknown} x
 * @returns {x is { type: "folder", id: string, name: string, children: unknown[], expanded?: boolean }}
 */
function _isWellFormedFolder(x) {
  if (!_isRecord(x) || x.type !== "folder") return false;
  const { id, name, children } = x;
  return typeof id === "string" && typeof name === "string" && Array.isArray(children)
    && _optionalOf(x.expanded, "boolean") && _optionalTime(x.createdAt) && _optionalTime(x.updatedAt)
    && _fieldsWithinDepth(x);
}

// Folders nested deeper than this are left out with everything inside them. The app sets no limit, but nobody builds
// 64 levels one 새 폴더 at a time — and every level recurses somewhere: a few hundred levels stalled the list for
// seconds, a few thousand broke the sync store's read (neither the chapter view nor the list drew again, and the chain
// synced to other devices) or overflowed this very check (PR #359 review).
const IMPORT_MAX_FOLDER_DEPTH = 64;

/**
 * Keep the well-formed items of an import file. A skipped folder takes its subtree with it — nothing inside is moved
 * elsewhere. A repeated id keeps its first well-formed item (two rows answering to one id would break move · delete ·
 * sync). Unknown fields ride along, so a newer app's extra fields survive on this device (the sync store's content key
 * lists the known fields only) — up to IMPORT_MAX_FIELD_DEPTH levels deep.
 * @param {unknown[]} items  the file's `bookmarks`
 * @param {(bookId: string) => number | null} chapterCountOf
 * @param {(id: string) => string | null} [existingTypeOf]  the kind the current list already uses an id for. An id
 *   reused for the other kind (bookmark ↔ folder) is left out: the sync store merges record by record, last write
 *   wins, so a later edit of the old kind on another device brought it back with this item's children hidden under
 *   a bookmark on every device (PR #359 review).
 * @returns {{ nodes: BookmarkTreeNode[], skipped: number, shortened: number, shortenedFolders: number }}  `skipped`
 *   counts every node left out, `shortened` the kept bookmarks whose note was cut to BOOKMARK_NOTE_MAX (the bookmark
 *   itself comes in — 사용자 결정 2026-12-02), `shortenedFolders` the kept folders whose name was cut to FOLDER_NAME_MAX
 *   (the folder comes in with what it holds — 사용자 결정 2026-12-03). A shortened item is a copy: the file's object is
 *   left as it was.
 */
function _sanitizeImportItems(items, chapterCountOf, existingTypeOf = () => null) {
  /** @type {Set<string>} */
  const seen = new Set();
  let skipped = 0;
  let shortened = 0;
  let shortenedFolders = 0;
  /** @param {unknown[]} list @param {number} depth @returns {BookmarkTreeNode[]} */
  function walk(list, depth) {
    /** @type {BookmarkTreeNode[]} */
    const out = [];
    for (const x of list) {
      const id = _isRecord(x) ? x.id : undefined;
      const prior = _isUsableId(id) ? existingTypeOf(id) : null;
      if (!_isUsableId(id) || seen.has(id) || (prior !== null && _isRecord(x) && prior !== x.type)) {
        skipped += _nodeCount(x);
      } else if (_isWellFormedFolder(x) && depth <= IMPORT_MAX_FOLDER_DEPTH) {
        seen.add(id);
        const name = _clampFolderName(x.name);
        if (name !== x.name) shortenedFolders += 1;
        out.push({ ...x, name, children: walk(x.children, depth + 1) });
      } else if (_isWellFormedBookmark(x, chapterCountOf)) {
        seen.add(id);
        if (typeof x.note === "string" && x.note.length > BOOKMARK_NOTE_MAX) {
          shortened += 1;
          out.push({ ...x, note: _clampNote(x.note) });
        } else {
          out.push(x);
        }
      } else {
        skipped += _nodeCount(x);
      }
    }
    return out;
  }
  const nodes = walk(items, 1);
  return { nodes, skipped, shortened, shortenedFolders };
}

/**
 * Whether the device takes a save, counted the strictest way: Safari's 5 MiB, 2 bytes a character, 64 KiB left free.
 * The rule is the sync store's (store-v2.js fitsStorage, loaded before this module), which keeps its base list within
 * it too — one rule, so the import and the list cannot drift apart (사용자 결정 2026-11-01). The measure is what will
 * actually be stored, not the list: a fixed budget on the list's JSON (600,000 characters) let a 1,000-character folder
 * id through — the sync store repeats it under every child, 21 times the list — yet turned away the app's own backup of
 * notes, about twice the list (PR #359 review).
 * @param {number} chars  every character localStorage would hold after the save (storage.js projectedStorageChars)
 * @returns {boolean}
 */
function _fitsStorage(chars) {
  // The import stops before measuring when the sync store is missing (IMPORT_NO_SYNC_STORE); this only keeps a missing
  // store from throwing — asking it threw, and the import stopped without a word (PR #460 4회차 리뷰).
  const store = window.syncStoreV2;
  return store ? store.fitsStorage(chars) : true;
}

// An import let in only with the base list left out (projectedStorageChars) gives the list up before it is saved. The
// save gives it up only when storage is full, so the list would otherwise sit in the headroom kept for what the app
// saves next (기준 목록을 먼저 지운다, 사용자 결정 2026-11-01). The next sync writes the list again once it fits the same
// budget (store-v2.js saveBaseIds); this keeps the headroom while sync is off or offline.
/**
 * @param {BookmarkTreeNode[]} store  the list about to be saved
 * @param {(store: BookmarkTreeNode[], withGivenUp: boolean) => number} measure  storage.js projectedStorageChars
 * @param {() => unknown} giveUp  removes the base list (store-v2.js clearBaseIds)
 */
function _makeRoomForImport(store, measure, giveUp) {
  if (!_fitsStorage(measure(store, true))) giveUp();
}

// What the dialog says when the pressed way does not fit — one for each case, kept here together. The buttons are
// 「더하기」 (merge) and 「모두 바꾸기」 (overwrite); the two refusals share one form naming the pressed button and the
// other one (ADR-040 「대화상자의 단추와 글」, 사용자 결정 2026-12-11, known-issues §44).
const IMPORT_NO_ROOM_REFUSAL = "저장 공간이 부족해 북마크를 가져올 수 없습니다. ‘취소’를 눌러 주세요.";
const IMPORT_MERGE_REFUSAL = "저장 공간이 부족해 ‘더하기’로는 가져올 수 없습니다. ‘모두 바꾸기’나 ‘취소’를 눌러 주세요.";
const IMPORT_OVERWRITE_REFUSAL = "저장 공간이 부족해 ‘모두 바꾸기’로는 가져올 수 없습니다. ‘더하기’나 ‘취소’를 눌러 주세요.";
// Said when the sync store did not load (store-v2.js alone failed): the import would be saved to the legacy key alone,
// and the next start, reading the sync store's list, would show the list from before it (PR #460 5회차 리뷰, 사용자
// 결정 2026-11-02).
const IMPORT_NO_SYNC_STORE = "북마크를 가져올 수 없습니다. 앱을 다시 열어 주세요.";

/**
 * Whether a press of 병합 or 덮어쓰기 saves, and what the dialog says when it does not. Neither way is always the
 * larger: 덮어쓰기 stores the file's list, 병합 the current list with the file's new ids. So a file holding this device's
 * ids with longer notes passes the budget on 덮어쓰기 and fits on 병합, and a device holding ids the file lacks goes the
 * other way (PR #460 4회차 리뷰). The pressed way is measured first and saved when it fits; the other is measured only
 * to say which button is left (사용자 결정 2026-11-02).
 * @param {"merge" | "overwrite"} pressed
 * @param {(way: "merge" | "overwrite") => boolean} fits  whether that way's save fits the budget (_fitsStorage)
 * @returns {string | null}  null when the pressed way is saved, else what the dialog says
 */
function _importRefusal(pressed, fits) {
  if (fits(pressed)) return null;
  if (!fits(pressed === "merge" ? "overwrite" : "merge")) return IMPORT_NO_ROOM_REFUSAL;
  return pressed === "merge" ? IMPORT_MERGE_REFUSAL : IMPORT_OVERWRITE_REFUSAL;
}

/**
 * The list each way saves and whether it fits the budget, both worked out when first asked for: 덮어쓰기 the file's
 * list, 병합 the current list with the file's new ids. A current list that cannot be read (a broken entry in the stored
 * document) cannot be merged, so 병합 does not fit — 덮어쓰기 is how such a list gets fixed. Made again on each press:
 * a current list read when the dialog opened would leave out what a sync added since, and saving it would delete that.
 * @param {BookmarkTreeNode[]} items  the import's items
 * @param {() => BookmarkTreeNode[]} loadList  the current list (storage.js loadBookmarks)
 * @param {(store: BookmarkTreeNode[]) => number} measure  storage.js projectedStorageChars
 */
function _importWays(items, loadList, measure) {
  /** @type {BookmarkTreeNode[] | null | undefined} */
  let merged;
  /** @param {"merge" | "overwrite"} way @returns {BookmarkTreeNode[] | null} */
  const listOf = (way) => {
    if (way === "overwrite") return items;
    if (merged === undefined) {
      try { merged = _mergeBookmarkStores(loadList(), items); } catch (_) { merged = null; }
    }
    return merged;
  };
  /** @param {"merge" | "overwrite"} way @returns {boolean} */
  const fits = (way) => {
    const list = listOf(way);
    return list !== null && _fitsStorage(measure(list));
  };
  return { listOf, fits };
}

// Whether a file read opens the dialog: when either way fits. A file holding this device's ids with longer notes
// passes the budget on 덮어쓰기 yet fits on 병합 (PR #460 4회차 리뷰, 사용자 결정 2026-11-02).
/** @param {(way: "merge" | "overwrite") => boolean} fits @returns {boolean} */
function _importOpens(fits) {
  return fits("overwrite") || fits("merge");
}

// What an import that stops before the dialog says — a snackbar (ADR-040 「보이는 안내」). The book list's failure is
// said by the dialog code, which fetches it.
const IMPORT_NOT_JSON = "파일을 읽을 수 없습니다. 올바른 JSON 파일인지 확인해 주세요.";
const IMPORT_NOT_BOOKMARKS = "북마크 파일 형식이 올바르지 않습니다.";
const IMPORT_TOO_LARGE = "북마크를 가져오지 않았습니다. 목록이 너무 커서 저장할 수 없습니다.";
/** @param {number} skipped @returns {string} */
function _importNothingUsable(skipped) {
  return `가져올 수 있는 항목이 없습니다. 파일에는 올바르지 않은 항목 ${skipped}개만 들어 있습니다.`;
}

/**
 * The picked file's text, read as an import file: JSON with a `bookmarks` array. The items are not checked here.
 * @param {unknown} text  FileReader's result
 * @returns {{ stop: string } | { items: unknown[] }}  `stop` — what the snackbar says, and nothing is imported
 */
function _readImportFile(text) {
  let data;
  try {
    data = JSON.parse(typeof text === "string" ? text : "");
  } catch (_) {
    return { stop: IMPORT_NOT_JSON };
  }
  if (!_validateImportData(data)) return { stop: IMPORT_NOT_BOOKMARKS };
  return { items: data.bookmarks };
}

/**
 * The file's items, made ready for the dialog — or why the import stops before it. The item check leaves out what the
 * app never wrote (_sanitizeImportItems); the pre-#205 verse ranges then move to today's form (ADR-040 「절 범위」,
 * coding-pitfalls §38) before the size check, which measures what gets stored. It stops when nothing is left to bring
 * in, or when neither way fits (_importOpens).
 * @param {unknown[]} items  the file's `bookmarks` (_readImportFile)
 * @param {import("../types.js").BooksData} books  each book's chapter count for the check, its name for the move
 * @param {() => BookmarkTreeNode[]} loadList  the current list (storage.js loadBookmarks)
 * @param {(store: BookmarkTreeNode[]) => number} measure  storage.js projectedStorageChars
 * @returns {{ stop: string } | { nodes: BookmarkTreeNode[], skipped: number, shortened: number, shortenedFolders: number }}
 */
function _prepareImport(items, books, loadList, measure) {
  // The kind each id has in the current list. A list the sync store cannot read (a broken entry in the stored
  // document — a `toString` id did this until known-issues §15.2) has nothing to compare against — and 덮어쓰기 is
  // how it gets fixed, so the import goes on.
  /** @type {Map<string, string>} */
  const existingTypes = new Map();
  try {
    _walkBookmarks(loadList(), (item) => { existingTypes.set(item.id, item.type); });
  } catch (_) { /* nothing to compare */ }
  const chapterCounts = new Map(books.map((b) => [b.id, b.chapter_count]));
  const checked = _sanitizeImportItems(
    items,
    (id) => chapterCounts.get(id) ?? null,
    (id) => existingTypes.get(id) ?? null,
  );
  _walkBookmarks(checked.nodes, (item) => { if (item.type === "bookmark") migrateLegacyBookmark(item, books); });
  if (!checked.nodes.length && checked.skipped > 0) return { stop: _importNothingUsable(checked.skipped) };
  if (!_importOpens(_importWays(checked.nodes, loadList, measure).fits)) return { stop: IMPORT_TOO_LARGE };
  return checked;
}

/**
 * A press of 병합 or 덮어쓰기: the list to save, or what the dialog says instead. Both ways are measured again on the
 * press — the file was measured when it was read, and what else is stored can grow while the dialog is open: a sync
 * saving a larger list let an overwrite past the budget be stored (PR #460 3회차 리뷰, 사용자 결정 2026-11-01). A list
 * let in only with the base list left out gives the base list up first (_makeRoomForImport).
 * @param {"merge" | "overwrite"} pressed
 * @param {BookmarkTreeNode[]} items  the import's items (_prepareImport)
 * @param {() => BookmarkTreeNode[]} loadList  the current list (storage.js loadBookmarks)
 * @param {(store: BookmarkTreeNode[], withGivenUp?: boolean) => number} measure  storage.js projectedStorageChars
 * @param {() => unknown} giveUp  removes the base list (store-v2.js clearBaseIds)
 * @returns {{ refusal: string } | { store: BookmarkTreeNode[] }}
 */
function _pressImport(pressed, items, loadList, measure, giveUp) {
  const { listOf, fits } = _importWays(items, loadList, measure);
  const refusal = _importRefusal(pressed, fits);
  if (refusal !== null) return { refusal };
  const store = /** @type {BookmarkTreeNode[]} */ (listOf(pressed));   // it fits, so it was made
  _makeRoomForImport(store, measure, giveUp);
  return { store };
}
// ── END IMPORT_CALC ──

export {
  BOOKMARK_NOTE_MAX, FOLDER_NAME_MAX,
  IMPORT_NO_SYNC_STORE,
  _countBookmarks, _importShortenedNotice, _importShortenedFolderNotice,
  _readImportFile, _prepareImport, _pressImport,
};
